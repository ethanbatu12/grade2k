-- Grade 2K: friends, online status and game invites.  Safe to run more than once.
-- Everything is tied to Supabase account ids (auth.users), never just usernames.
-- Who can see what (Row Level Security):
--   friend_requests  only the two people in the request
--   friendships      only the two friends
--   user_presence    you + your friends (nobody else can see if you're online)
--   game_invites     only the sender and the person invited
-- Nobody writes these tables directly (except their own online status): everything goes through the
-- functions below, which check the rules (e.g. you can only invite friends).

-- ---------- friend requests ----------
create table if not exists public.friend_requests (
  id uuid primary key default gen_random_uuid(),
  from_user uuid not null default auth.uid() references auth.users(id) on delete cascade,
  to_user uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (from_user <> to_user)
);
create unique index if not exists friend_requests_one_pending
  on public.friend_requests (least(from_user, to_user), greatest(from_user, to_user)) where status = 'pending';
create index if not exists friend_requests_to on public.friend_requests (to_user, status);
alter table public.friend_requests enable row level security;
drop policy if exists "see my friend requests" on public.friend_requests;
create policy "see my friend requests" on public.friend_requests for select using (auth.uid() in (from_user, to_user));

-- ---------- friendships (one row each way) ----------
create table if not exists public.friendships (
  user_id uuid not null references auth.users(id) on delete cascade,
  friend_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, friend_id),
  check (user_id <> friend_id)
);
alter table public.friendships enable row level security;
drop policy if exists "see my friendships" on public.friendships;
create policy "see my friendships" on public.friendships for select using (auth.uid() in (user_id, friend_id));

create or replace function public.are_friends(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.friendships where user_id = a and friend_id = b);
$$;

-- ---------- online status ----------
-- The game updates your row every ~25 s while it's open; a row that hasn't been updated for 90 s counts as offline.
create table if not exists public.user_presence (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  status text not null default 'online' check (status in ('online', 'lobby', 'game', 'offline')),
  room_code text check (room_code is null or room_code ~ '^[A-Z0-9]{4,6}$'),
  mode text check (mode is null or mode in ('1v1', '2v2', '3v3', '5v5', 'shootaround', 'defender')),
  updated_at timestamptz not null default now()
);
alter table public.user_presence enable row level security;
drop policy if exists "see my and my friends' status" on public.user_presence;
create policy "see my and my friends' status" on public.user_presence for select
  using (auth.uid() = user_id or public.are_friends(auth.uid(), user_id));
drop policy if exists "set my status" on public.user_presence;
create policy "set my status" on public.user_presence for insert with check (auth.uid() = user_id);
drop policy if exists "update my status" on public.user_presence;
create policy "update my status" on public.user_presence for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

create or replace function public.presence_before_write() returns trigger
language plpgsql as $$
begin
  new.user_id := auth.uid();
  new.updated_at := now();
  if new.status not in ('lobby', 'game') then new.room_code := null; end if;
  return new;
end $$;
drop trigger if exists presence_before_write on public.user_presence;
create trigger presence_before_write before insert or update on public.user_presence
  for each row execute function public.presence_before_write();

-- ---------- game invites ----------
create table if not exists public.game_invites (
  id uuid primary key default gen_random_uuid(),
  from_user uuid not null default auth.uid() references auth.users(id) on delete cascade,
  to_user uuid not null references auth.users(id) on delete cascade,
  room_code text not null check (room_code ~ '^[A-Z0-9]{4,6}$'),
  mode text not null check (mode in ('1v1', '2v2', '3v3', '5v5')),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'cancelled', 'expired')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (from_user <> to_user)
);
create index if not exists game_invites_to on public.game_invites (to_user, status);
alter table public.game_invites enable row level security;
drop policy if exists "see my game invites" on public.game_invites;
create policy "see my game invites" on public.game_invites for select using (auth.uid() in (from_user, to_user));

-- ---------- what the game calls ----------
-- send a friend request (if they already asked you, this accepts theirs). Returns 'sent' | 'accepted' | 'already sent' | 'already friends'
create or replace function public.send_friend_request(p_to uuid) returns text
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); theirs uuid;
begin
  if me is null then raise exception 'Sign in to add friends'; end if;
  if p_to is null or p_to = me then raise exception 'You can''t add yourself'; end if;
  if not exists (select 1 from public.profiles where id = p_to) then raise exception 'That player doesn''t exist'; end if;
  if public.are_friends(me, p_to) then return 'already friends'; end if;
  select id into theirs from public.friend_requests where from_user = p_to and to_user = me and status = 'pending';
  if theirs is not null then
    update public.friend_requests set status = 'accepted', updated_at = now() where id = theirs;
    insert into public.friendships (user_id, friend_id) values (me, p_to), (p_to, me) on conflict do nothing;
    return 'accepted';
  end if;
  if exists (select 1 from public.friend_requests where from_user = me and to_user = p_to and status = 'pending') then return 'already sent'; end if;
  if (select count(*) from public.friend_requests where from_user = me and status = 'pending') >= 50 then raise exception 'Too many requests waiting — wait for some answers first'; end if;
  insert into public.friend_requests (from_user, to_user) values (me, p_to);
  return 'sent';
end $$;

-- accept or decline a request someone sent you
create or replace function public.respond_friend_request(p_id uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = public as $$
declare r public.friend_requests;
begin
  select * into r from public.friend_requests where id = p_id and to_user = auth.uid() and status = 'pending';
  if r.id is null then raise exception 'That request is no longer waiting'; end if;
  update public.friend_requests set status = case when p_accept then 'accepted' else 'declined' end, updated_at = now() where id = p_id;
  if p_accept then insert into public.friendships (user_id, friend_id) values (r.from_user, r.to_user), (r.to_user, r.from_user) on conflict do nothing; end if;
end $$;

-- take back a request you sent
create or replace function public.cancel_friend_request(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.friend_requests set status = 'cancelled', updated_at = now() where id = p_id and from_user = auth.uid() and status = 'pending';
end $$;

create or replace function public.remove_friend(p_other uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  delete from public.friendships where (user_id = me and friend_id = p_other) or (user_id = p_other and friend_id = me);
  update public.game_invites set status = 'cancelled', updated_at = now()
    where status = 'pending' and ((from_user = me and to_user = p_other) or (from_user = p_other and to_user = me));
end $$;

-- my friends with their name and live status (rows older than 90 s count as offline)
create or replace function public.my_friends() returns table (friend_id uuid, display_name text, status text, room_code text, mode text, last_seen timestamptz, since timestamptz)
language sql stable security definer set search_path = public as $$
  select f.friend_id, p.display_name,
    case when pr.updated_at is null or pr.updated_at < now() - interval '90 seconds' then 'offline' else pr.status end,
    case when pr.updated_at >= now() - interval '90 seconds' then pr.room_code end,
    case when pr.updated_at >= now() - interval '90 seconds' then pr.mode end,
    pr.updated_at, f.created_at
  from public.friendships f
  join public.profiles p on p.id = f.friend_id
  left join public.user_presence pr on pr.user_id = f.friend_id
  where f.user_id = auth.uid()
  order by p.display_name;
$$;

-- requests waiting on me / that I sent, with names
create or replace function public.my_friend_requests() returns table (id uuid, from_user uuid, to_user uuid, other_name text, incoming boolean, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.id, r.from_user, r.to_user, p.display_name, r.to_user = auth.uid(), r.created_at
  from public.friend_requests r
  join public.profiles p on p.id = case when r.to_user = auth.uid() then r.from_user else r.to_user end
  where r.status = 'pending' and auth.uid() in (r.from_user, r.to_user)
  order by r.created_at desc;
$$;

-- one person's online status, if you're allowed to see it (you or a friend)
create or replace function public.status_of(p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when not (p_user = auth.uid() or public.are_friends(auth.uid(), p_user)) then null
    else coalesce((select case when updated_at < now() - interval '90 seconds' then 'offline' else status end
                   from public.user_presence where user_id = p_user), 'offline') end;
$$;

-- invite a friend to your room
create or replace function public.send_game_invite(p_to uuid, p_code text, p_mode text) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); new_id uuid;
begin
  if me is null then raise exception 'Sign in to invite friends'; end if;
  if not public.are_friends(me, p_to) then raise exception 'You can only invite friends'; end if;
  if (select count(*) from public.game_invites where from_user = me and created_at > now() - interval '1 minute') >= 20 then raise exception 'Slow down — too many invites'; end if;
  -- an older invite from me to them is replaced by this one
  update public.game_invites set status = 'cancelled', updated_at = now() where from_user = me and to_user = p_to and status = 'pending';
  insert into public.game_invites (from_user, to_user, room_code, mode) values (me, p_to, upper(p_code), p_mode) returning id into new_id;
  return new_id;
end $$;

-- accept / decline an invite (invites older than 3 minutes have expired). Returns the invite (room code + mode).
create or replace function public.respond_game_invite(p_id uuid, p_accept boolean) returns table (room_code text, mode text, status text)
language plpgsql security definer set search_path = public as $$
declare r public.game_invites; s text;
begin
  select * into r from public.game_invites gi where gi.id = p_id and gi.to_user = auth.uid();
  if r.id is null then raise exception 'Invite not found'; end if;
  if r.status <> 'pending' then raise exception 'That invite is no longer active'; end if;
  if r.created_at < now() - interval '3 minutes' then
    update public.game_invites set status = 'expired', updated_at = now() where id = p_id;
    raise exception 'That invite expired';
  end if;
  s := case when p_accept then 'accepted' else 'declined' end;
  update public.game_invites set status = s, updated_at = now() where id = p_id;
  return query select r.room_code, r.mode, s;
end $$;

-- invites waiting for me (last 3 minutes), with the sender's name
create or replace function public.my_game_invites() returns table (id uuid, from_user uuid, from_name text, room_code text, mode text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select gi.id, gi.from_user, p.display_name, gi.room_code, gi.mode, gi.created_at
  from public.game_invites gi join public.profiles p on p.id = gi.from_user
  where gi.to_user = auth.uid() and gi.status = 'pending' and gi.created_at > now() - interval '3 minutes'
  order by gi.created_at desc;
$$;

-- nobody but signed-in players can call these
do $$
declare f text;
begin
  foreach f in array array['are_friends(uuid, uuid)', 'send_friend_request(uuid)', 'respond_friend_request(uuid, boolean)', 'cancel_friend_request(uuid)',
    'remove_friend(uuid)', 'my_friends()', 'my_friend_requests()', 'status_of(uuid)', 'send_game_invite(uuid, text, text)',
    'respond_game_invite(uuid, boolean)', 'my_game_invites()'] loop
    execute format('revoke all on function public.%s from public', f);
    begin execute format('revoke all on function public.%s from anon', f); exception when undefined_object then null; end;
    begin execute format('grant execute on function public.%s to authenticated', f); exception when undefined_object then null; end;
  end loop;
end $$;

-- live updates (Supabase Realtime only sends each person the rows they're allowed to see)
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['friend_requests', 'friendships', 'user_presence', 'game_invites'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;
