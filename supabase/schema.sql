-- =====================================================================
-- Grade 2K — central database (run once in your Supabase SQL Editor)
-- Safe to run again: everything uses "if not exists" / "or replace".
-- =====================================================================
-- Who can do what:
--   profiles      public read · you edit only your own display name
--   saves         private · only you (settings, forms, packages, photos)
--   players       public read · you create/edit/delete only your own players
--                 (overall rating is recalculated by the server)
--   games         public read · NOBODY can write directly; only record_game()
--   career_stats  public read · NOBODY can write directly; only record_game()
--   admins        only the game owner(s); powers the admin dashboard
-- =====================================================================

-- ---------- 1. Public profile for every account ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Player' check (char_length(display_name) between 1 and 24),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
drop policy if exists "profiles are public" on public.profiles;
create policy "profiles are public" on public.profiles for select using (true);
drop policy if exists "edit own profile" on public.profiles;
create policy "edit own profile" on public.profiles for update using (auth.uid() = id) with check (auth.uid() = id);

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, left(coalesce(nullif(trim(new.raw_user_meta_data->>'display_name'), ''), split_part(new.email, '@', 1), 'Player'), 24))
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();
-- accounts that existed before this script
insert into public.profiles (id, display_name)
  select id, left(coalesce(nullif(split_part(email, '@', 1), ''), 'Player'), 24) from auth.users
  on conflict (id) do nothing;

-- ---------- 2. Private save (only the owner) ----------
create table if not exists public.saves (
  user_id uuid primary key references auth.users(id) on delete cascade default auth.uid(),
  data jsonb not null default '{}'::jsonb check (pg_column_size(data) < 8000000),
  updated_at timestamptz not null default now()
);
alter table public.saves enable row level security;
drop policy if exists "read own save" on public.saves;
create policy "read own save" on public.saves for select using (auth.uid() = user_id);
drop policy if exists "create own save" on public.saves;
create policy "create own save" on public.saves for insert with check (auth.uid() = user_id);
drop policy if exists "update own save" on public.saves;
create policy "update own save" on public.saves for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "delete own save" on public.saves;
create policy "delete own save" on public.saves for delete using (auth.uid() = user_id);

-- bring over saves from the old single-table setup, if this project had it
do $$ begin
  if to_regclass('public.grade2k_saves') is not null then
    insert into public.saves (user_id, data, updated_at)
      select user_id, data, updated_at from public.grade2k_saves on conflict (user_id) do nothing;
  end if;
end $$;

-- ---------- 3. Players (public builds) ----------
create table if not exists public.players (
  id text primary key check (char_length(id) between 4 and 40),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null default '' check (char_length(name) <= 40),
  nickname text not null default '' check (char_length(nickname) <= 24),
  number int not null default 0 check (number between 0 and 99),
  position text not null check (position in ('PG','SG','SF','PF','C')),
  height_in int not null check (height_in between 48 and 96),
  wingspan_in int not null check (wingspan_in between 40 and 110),
  weight_lb int not null check (weight_lb between 80 and 400),
  hand text not null default 'Right' check (hand in ('Right','Left')),
  archetype text not null default '' check (char_length(archetype) <= 40),
  attributes jsonb not null,
  appearance jsonb not null default '{}'::jsonb check (pg_column_size(appearance) < 4000),
  badges jsonb not null default '[]'::jsonb check (pg_column_size(badges) < 8000),
  overall int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.players add column if not exists level int not null default 1;
alter table public.players drop constraint if exists players_level_range;
alter table public.players add constraint players_level_range check (level between 1 and 99);
create index if not exists players_user_idx on public.players (user_id);
alter table public.players enable row level security;
drop policy if exists "players are public" on public.players;
create policy "players are public" on public.players for select using (true);
drop policy if exists "create own players" on public.players;
create policy "create own players" on public.players for insert with check (auth.uid() = user_id);
drop policy if exists "edit own players" on public.players;
create policy "edit own players" on public.players for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "delete own players" on public.players;
create policy "delete own players" on public.players for delete using (auth.uid() = user_id);

-- Overall rating: same position-weighted formula as the game, computed here so it can't be faked.
create or replace function public.compute_overall(attrs jsonb, pos text) returns int
language plpgsql immutable as $$
declare
  keys text[] := array['closeShot','drivingLayup','drivingDunk','standingDunk','midRange','threePoint','freeThrow',
    'ballHandle','speedWithBall','passAccuracy','perimeterDefense','interiorDefense','steal','block',
    'offRebound','defRebound','speed','acceleration','strength','vertical','stamina'];
  w numeric[];
  s numeric := 0; t numeric := 0; v numeric; i int;
begin
  w := case pos
    when 'PG' then array[1.0,1.3,0.4,0.2,1.2,1.5,0.8,2.0,1.6,2.0,1.2,0.3,1.1,0.2,0.2,0.4,1.3,1.3,0.4,0.7,0.8]
    when 'SG' then array[1.0,1.2,0.7,0.3,1.5,2.0,0.9,1.4,1.2,1.0,1.3,0.3,1.0,0.3,0.3,0.5,1.2,1.2,0.5,0.8,0.8]
    when 'PF' then array[1.5,0.9,1.0,1.3,1.0,0.8,0.6,0.6,0.6,0.7,0.8,1.5,0.6,1.2,1.3,1.5,0.7,0.7,1.3,1.0,0.8]
    when 'C'  then array[1.8,0.6,0.8,1.6,0.6,0.4,0.5,0.3,0.4,0.6,0.4,2.0,0.4,1.8,1.6,1.8,0.5,0.5,1.6,0.9,0.8]
    else           array[1.2,1.2,1.0,0.6,1.3,1.4,0.7,1.0,1.0,0.9,1.3,0.8,0.9,0.7,0.6,0.9,1.0,1.0,0.8,1.0,0.8] end;
  for i in 1..array_length(keys, 1) loop
    v := least(99, greatest(1, coalesce((attrs->>keys[i])::numeric, 50)));
    s := s + v * w[i]; t := t + w[i];
  end loop;
  return least(99, greatest(25, round(50 + (s / t - 50) * 1.12)));
end $$;

create or replace function public.players_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
declare k text; admin boolean := public.is_admin();
begin
  if tg_op = 'INSERT' then
    new.user_id := auth.uid();
    if (select count(*) from public.players where user_id = new.user_id) >= 60 then
      raise exception 'You can save up to 60 players';
    end if;
    -- only the admin can create new players: anyone else's new player is quietly not saved
    -- (an upsert of a player that already exists still goes through as an update)
    if not admin and not exists (select 1 from public.players where id = new.id) then
      return null;
    end if;
    if not admin then
      -- everyone else's new players start with every rating at 60
      new.attributes := (select coalesce(jsonb_object_agg(key, 60), '{}'::jsonb) from jsonb_object_keys(new.attributes) key);
    end if;
  else
    new.user_id := old.user_id;      -- can't hand a player to someone else
    new.created_at := old.created_at;
    if not admin then
      new.attributes := old.attributes;   -- ratings and position (which set the overall) are admin-only
      new.position := old.position;
    end if;
  end if;
  for k in select jsonb_object_keys(new.attributes) loop
    if jsonb_typeof(new.attributes->k) <> 'number' or (new.attributes->>k)::numeric not between 1 and 99 then
      raise exception 'Attribute % must be 1-99', k;
    end if;
  end loop;
  new.overall := public.compute_overall(new.attributes, new.position);
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists players_before_write on public.players;
create trigger players_before_write before insert or update on public.players
  for each row execute function public.players_before_write();

-- ---------- 4. Games + career stats (server-written only) ----------
create table if not exists public.games (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  player_id text references public.players(id) on delete set null,
  player_name text not null,
  mode text not null check (mode in ('shootaround','defender','1v1')),
  opponent text, difficulty text, target int,
  won boolean, forfeit boolean not null default false,
  team_score int, opp_score int,
  pts int not null default 0, fgm int not null default 0, fga int not null default 0,
  tpm int not null default 0, tpa int not null default 0, ftm int not null default 0, fta int not null default 0,
  reb int not null default 0, ast int not null default 0, stl int not null default 0, blk int not null default 0,
  greens int not null default 0, dunks int not null default 0,
  duration_s int not null,
  created_at timestamptz not null default now()
);
create index if not exists games_user_idx on public.games (user_id, created_at desc);
create index if not exists games_player_idx on public.games (player_id, created_at desc);
create index if not exists games_recent_idx on public.games (created_at desc);
alter table public.games enable row level security;
drop policy if exists "games are public" on public.games;
create policy "games are public" on public.games for select using (true);
-- (no insert/update/delete policies on purpose)

create table if not exists public.career_stats (
  player_id text primary key references public.players(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  games int not null default 0, wins int not null default 0, losses int not null default 0, sessions int not null default 0,
  pts int not null default 0, fgm int not null default 0, fga int not null default 0,
  tpm int not null default 0, tpa int not null default 0, ftm int not null default 0, fta int not null default 0,
  reb int not null default 0, ast int not null default 0, stl int not null default 0, blk int not null default 0,
  greens int not null default 0, dunks int not null default 0,
  best_pts int not null default 0, best_reb int not null default 0, best_ast int not null default 0,
  best_stl int not null default 0, best_blk int not null default 0, best_tpm int not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.career_stats enable row level security;
drop policy if exists "career stats are public" on public.career_stats;
create policy "career stats are public" on public.career_stats for select using (true);

-- The ONLY way stats get in. Checks the line is possible before saving it.
create or replace function public.record_game(p jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_player public.players%rowtype;
  v_mode text := p->>'mode';
  v_d int := coalesce((p->>'duration_s')::int, 0);
  v_pts int := coalesce((p->>'pts')::int, 0);
  v_fgm int := coalesce((p->>'fgm')::int, 0);  v_fga int := coalesce((p->>'fga')::int, 0);
  v_tpm int := coalesce((p->>'tpm')::int, 0);  v_tpa int := coalesce((p->>'tpa')::int, 0);
  v_ftm int := coalesce((p->>'ftm')::int, 0);  v_fta int := coalesce((p->>'fta')::int, 0);
  v_reb int := coalesce((p->>'reb')::int, 0);  v_ast int := coalesce((p->>'ast')::int, 0);
  v_stl int := coalesce((p->>'stl')::int, 0);  v_blk int := coalesce((p->>'blk')::int, 0);
  v_greens int := coalesce((p->>'greens')::int, 0); v_dunks int := coalesce((p->>'dunks')::int, 0);
  v_target int; v_ts int; v_os int; v_won boolean; v_forfeit boolean := coalesce((p->>'forfeit')::boolean, false);
  v_last timestamptz; v_id bigint;
begin
  if v_uid is null then raise exception 'Sign in to record games'; end if;
  select * into v_player from public.players where id = p->>'player_id' and user_id = v_uid;
  if not found then raise exception 'That player is not yours (or not saved online yet)'; end if;
  if v_mode is null or v_mode not in ('shootaround','defender','1v1') then raise exception 'Unknown game mode'; end if;
  select max(created_at) into v_last from public.games where user_id = v_uid;
  if v_last is not null and v_last > now() - interval '10 seconds' then raise exception 'Slow down — one game at a time'; end if;
  if v_d < 10 or v_d > 14400 then raise exception 'Game length looks wrong'; end if;
  if least(v_pts, v_fgm, v_fga, v_tpm, v_tpa, v_ftm, v_fta, v_reb, v_ast, v_stl, v_blk, v_greens, v_dunks) < 0 then
    raise exception 'Negative stats are not allowed';
  end if;
  if v_fgm > v_fga or v_tpm > v_tpa or v_tpm > v_fgm or v_tpa > v_fga or v_ftm > v_fta then raise exception 'Impossible shooting line'; end if;
  if v_pts <> 2 * (v_fgm - v_tpm) + 3 * v_tpm + v_ftm then raise exception 'Points do not add up'; end if;
  if v_fga + v_fta > v_d then raise exception 'Too many shots for the time played'; end if;
  if v_reb + v_ast + v_stl + v_blk > v_d then raise exception 'Too many stats for the time played'; end if;
  if v_greens > v_fga + v_fta or v_dunks > v_fgm then raise exception 'Impossible shooting line'; end if;

  if v_mode = '1v1' then
    v_target := (p->>'target')::int; v_ts := (p->>'team_score')::int; v_os := (p->>'opp_score')::int; v_won := (p->>'won')::boolean;
    if v_target is null or v_target not in (11, 15, 21) then raise exception 'Bad game target'; end if;
    if v_ts is distinct from v_pts then raise exception 'Score does not match points'; end if;
    -- win by 2: a game to 11 can run 14-12, but never past the target by more than the deuce allows
    if v_os is null or v_os < 0 or v_os > 150 or v_ts > 150 then raise exception 'Score looks wrong'; end if;
    if greatest(v_ts, v_os) > v_target + 2 and abs(v_ts - v_os) > 4 then raise exception 'Score looks wrong'; end if;
    if v_won is null then raise exception 'Missing result'; end if;
    if v_won then
      if v_forfeit or not (v_ts >= v_target and v_ts - v_os >= 2) then raise exception 'That is not a win'; end if;
      if v_d < 30 then raise exception 'Game too short'; end if;
    elsif not v_forfeit and not (v_os >= v_target and v_os - v_ts >= 2) then
      raise exception 'That is not a loss';
    end if;
  else
    v_target := null; v_ts := null; v_os := null; v_won := null; v_forfeit := false;
  end if;

  insert into public.games (user_id, player_id, player_name, mode, opponent, difficulty, target, won, forfeit, team_score, opp_score,
    pts, fgm, fga, tpm, tpa, ftm, fta, reb, ast, stl, blk, greens, dunks, duration_s)
  values (v_uid, v_player.id, left(coalesce(nullif(v_player.nickname, ''), v_player.name, 'Player'), 40), v_mode,
    left(p->>'opponent', 40), left(p->>'difficulty', 20), v_target, v_won, v_forfeit, v_ts, v_os,
    v_pts, v_fgm, v_fga, v_tpm, v_tpa, v_ftm, v_fta, v_reb, v_ast, v_stl, v_blk, v_greens, v_dunks, v_d)
  returning id into v_id;

  insert into public.career_stats (player_id, user_id) values (v_player.id, v_uid) on conflict (player_id) do nothing;
  update public.career_stats c set
    games = c.games + (case when v_mode = '1v1' then 1 else 0 end),
    wins = c.wins + (case when v_won then 1 else 0 end),
    losses = c.losses + (case when v_won = false then 1 else 0 end),
    sessions = c.sessions + (case when v_mode <> '1v1' then 1 else 0 end),
    pts = c.pts + v_pts, fgm = c.fgm + v_fgm, fga = c.fga + v_fga, tpm = c.tpm + v_tpm, tpa = c.tpa + v_tpa,
    ftm = c.ftm + v_ftm, fta = c.fta + v_fta, reb = c.reb + v_reb, ast = c.ast + v_ast, stl = c.stl + v_stl,
    blk = c.blk + v_blk, greens = c.greens + v_greens, dunks = c.dunks + v_dunks,
    best_pts = greatest(c.best_pts, v_pts), best_reb = greatest(c.best_reb, v_reb), best_ast = greatest(c.best_ast, v_ast),
    best_stl = greatest(c.best_stl, v_stl), best_blk = greatest(c.best_blk, v_blk), best_tpm = greatest(c.best_tpm, v_tpm),
    updated_at = now()
  where c.player_id = v_player.id;
  return v_id;
end $$;
revoke all on function public.record_game(jsonb) from public, anon;
grant execute on function public.record_game(jsonb) to authenticated;

-- ---------- 5. Public views for leaderboards / player database ----------
create or replace view public.player_cards with (security_invoker = true) as
select p.id, p.user_id, p.name, p.nickname, p.number, p.position, p.height_in, p.wingspan_in, p.weight_lb, p.hand,
  p.archetype, p.attributes, p.appearance, p.badges, p.overall, p.created_at, p.updated_at,
  pr.display_name as owner,
  coalesce(c.games, 0) as games, coalesce(c.wins, 0) as wins, coalesce(c.losses, 0) as losses, coalesce(c.sessions, 0) as sessions,
  coalesce(c.pts, 0) as pts, coalesce(c.reb, 0) as reb, coalesce(c.ast, 0) as ast, coalesce(c.stl, 0) as stl, coalesce(c.blk, 0) as blk,
  coalesce(c.fgm, 0) as fgm, coalesce(c.fga, 0) as fga, coalesce(c.tpm, 0) as tpm, coalesce(c.tpa, 0) as tpa,
  coalesce(c.ftm, 0) as ftm, coalesce(c.fta, 0) as fta, coalesce(c.greens, 0) as greens, coalesce(c.dunks, 0) as dunks,
  coalesce(c.best_pts, 0) as best_pts, coalesce(c.best_reb, 0) as best_reb, coalesce(c.best_ast, 0) as best_ast,
  coalesce(c.best_stl, 0) as best_stl, coalesce(c.best_blk, 0) as best_blk, coalesce(c.best_tpm, 0) as best_tpm,
  p.level
from public.players p
left join public.career_stats c on c.player_id = p.id
left join public.profiles pr on pr.id = p.user_id;
grant select on public.player_cards to anon, authenticated;

create or replace function public.global_totals() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'accounts', (select count(*) from public.profiles),
    'players', (select count(*) from public.players),
    'games', (select count(*) from public.games where mode = '1v1'),
    'sessions', (select count(*) from public.games),
    'points', (select coalesce(sum(pts), 0) from public.games));
$$;
grant execute on function public.global_totals() to anon, authenticated;

-- ---------- 6. Admin ----------
create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  added_at timestamptz not null default now()
);
alter table public.admins enable row level security;
drop policy if exists "see own admin row" on public.admins;
create policy "see own admin row" on public.admins for select using (auth.uid() = user_id);

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;
grant execute on function public.is_admin() to authenticated;
drop policy if exists "admins edit any player" on public.players;
create policy "admins edit any player" on public.players for update using (public.is_admin()) with check (true);

create or replace function public.admin_accounts()
returns table (id uuid, email text, display_name text, created_at timestamptz, last_sign_in_at timestamptz,
               players bigint, games bigint, wins bigint, pts bigint)
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  return query
    select u.id, u.email::text, pr.display_name, u.created_at, u.last_sign_in_at,
      (select count(*) from public.players p where p.user_id = u.id),
      (select count(*) from public.games g where g.user_id = u.id and g.mode = '1v1'),
      (select count(*) from public.games g where g.user_id = u.id and g.won),
      (select coalesce(sum(g.pts), 0) from public.games g where g.user_id = u.id)
    from auth.users u left join public.profiles pr on pr.id = u.id
    order by u.created_at desc;
end $$;
revoke all on function public.admin_accounts() from public, anon;
grant execute on function public.admin_accounts() to authenticated;

-- =====================================================================
-- LAST STEP — make yourself the admin (sign up in the game first, then
-- put your email below and run just this line):
--   insert into public.admins (user_id) select id from auth.users where email = 'you@example.com' on conflict do nothing;
-- =====================================================================

-- ============ online / team games ============
-- Grade 2K: online / team games (1v1, 2v2, 3v3, 5v5).  Safe to run more than once.
-- Players say "I'm in" when a match starts (join_online_match); the host sends the final result once
-- (record_online_match). The server only counts lines for people who actually joined, checks every stat
-- line and the team totals, and then updates each player's games, wins/losses and career stats.

alter table public.games drop constraint if exists games_mode_check;
alter table public.games add constraint games_mode_check check (mode in ('shootaround','defender','1v1','2v2','3v3','5v5'));

create table if not exists public.online_members (
  match_key text not null check (char_length(match_key) between 6 and 60),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  player_id text not null,
  team int not null check (team in (0, 1)),
  joined_at timestamptz not null default now(),
  primary key (match_key, user_id)
);
alter table public.online_members enable row level security;
drop policy if exists "see match members" on public.online_members;
create policy "see match members" on public.online_members for select using (true);

create table if not exists public.online_matches (
  match_key text primary key,
  host uuid not null references auth.users(id) on delete cascade,
  mode text not null, score0 int not null, score1 int not null, winner int, duration_s int not null,
  created_at timestamptz not null default now()
);
alter table public.online_matches enable row level security;
drop policy if exists "matches are public" on public.online_matches;
create policy "matches are public" on public.online_matches for select using (true);

-- "I'm in this match with this player on this team"
create or replace function public.join_online_match(p_key text, p_player text, p_team int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in to save online games'; end if;
  if not exists (select 1 from public.players where id = p_player and user_id = auth.uid()) then raise exception 'That player is not yours'; end if;
  if exists (select 1 from public.online_matches where match_key = p_key) then raise exception 'That match is already over'; end if;
  insert into public.online_members (match_key, user_id, player_id, team) values (p_key, auth.uid(), p_player, p_team)
  on conflict (match_key, user_id) do update set player_id = excluded.player_id, team = excluded.team;
end $$;
revoke all on function public.join_online_match(text, text, int) from public, anon;
grant execute on function public.join_online_match(text, text, int) to authenticated;

create or replace function public.record_online_match(p jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_key text := p->>'match_key';
  v_mode text := p->>'mode';
  v_d int := coalesce((p->>'duration_s')::int, 0);
  v_s0 int := (p->'score'->>0)::int; v_s1 int := (p->'score'->>1)::int;
  v_win int := (p->>'winner')::int;
  v_target int := (p->>'target')::int;
  v_local boolean := coalesce((p->>'local')::boolean, false);
  v_n int; r jsonb; v_team int; v_u uuid; v_pid text; v_won boolean;
  v_pts int; v_fgm int; v_fga int; v_tpm int; v_tpa int; v_ftm int; v_fta int; v_reb int; v_ast int; v_stl int; v_blk int; v_gr int; v_dk int;
  v_sum0 int := 0; v_sum1 int := 0; v_saved int := 0;
begin
  if v_uid is null then raise exception 'Sign in to save online games'; end if;
  if v_mode not in ('1v1','2v2','3v3','5v5') then raise exception 'Unknown mode'; end if;
  if v_key is null or char_length(v_key) < 6 then raise exception 'Bad match id'; end if;
  if exists (select 1 from public.online_matches where match_key = v_key) then raise exception 'This match was already saved'; end if;
  v_n := case v_mode when '1v1' then 1 when '2v2' then 2 when '3v3' then 3 else 5 end;
  if jsonb_array_length(p->'players') <> v_n * 2 then raise exception 'Wrong number of players for %', v_mode; end if;
  if v_d < 30 or v_d > 14400 then raise exception 'Game length looks wrong'; end if;
  if v_s0 is null or v_s1 is null or v_s0 < 0 or v_s1 < 0 or v_s0 > 400 or v_s1 > 400 then raise exception 'Score looks wrong'; end if;
  if v_win is null or v_win not in (0, 1) then raise exception 'Missing winner'; end if;
  if (v_win = 0 and v_s0 <= v_s1) or (v_win = 1 and v_s1 <= v_s0) then raise exception 'The winner must have more points'; end if;
  if v_mode <> '5v5' then
    if v_target not in (11, 15, 21) then raise exception 'Bad game target'; end if;
    if greatest(v_s0, v_s1) < v_target or abs(v_s0 - v_s1) < 2 then raise exception 'That game is not finished (to %, win by 2)', v_target; end if;
  end if;
  -- the host has to be in the match (local games: only the host's own line can count)
  if not v_local and not exists (select 1 from public.online_members where match_key = v_key and user_id = v_uid) then raise exception 'Only a player in this match can save it'; end if;

  -- pass 1: every line must be possible, and each team's lines must add up to its score
  for r in select * from jsonb_array_elements(p->'players') loop
    v_team := (r->>'team')::int;
    v_pts := coalesce((r->>'pts')::int, 0); v_fgm := coalesce((r->>'fgm')::int, 0); v_fga := coalesce((r->>'fga')::int, 0);
    v_tpm := coalesce((r->>'tpm')::int, 0); v_tpa := coalesce((r->>'tpa')::int, 0); v_ftm := coalesce((r->>'ftm')::int, 0); v_fta := coalesce((r->>'fta')::int, 0);
    v_reb := coalesce((r->>'reb')::int, 0); v_ast := coalesce((r->>'ast')::int, 0); v_stl := coalesce((r->>'stl')::int, 0); v_blk := coalesce((r->>'blk')::int, 0);
    v_gr := coalesce((r->>'greens')::int, 0); v_dk := coalesce((r->>'dunks')::int, 0);
    if v_team not in (0, 1) then raise exception 'Bad team'; end if;
    if least(v_pts, v_fgm, v_fga, v_tpm, v_tpa, v_ftm, v_fta, v_reb, v_ast, v_stl, v_blk, v_gr, v_dk) < 0 then raise exception 'Negative stats are not allowed'; end if;
    if v_fgm > v_fga or v_tpm > v_tpa or v_tpm > v_fgm or v_tpa > v_fga or v_ftm > v_fta or v_gr > v_fga + v_fta or v_dk > v_fgm then raise exception 'Impossible shooting line'; end if;
    if v_pts <> 2 * (v_fgm - v_tpm) + 3 * v_tpm + v_ftm then raise exception 'Points do not add up'; end if;
    if v_fga + v_fta > v_d or v_reb + v_ast + v_stl + v_blk > v_d then raise exception 'Too many stats for the time played'; end if;
    if v_team = 0 then v_sum0 := v_sum0 + v_pts; else v_sum1 := v_sum1 + v_pts; end if;
  end loop;
  if v_sum0 <> v_s0 or v_sum1 <> v_s1 then raise exception 'Player points do not add up to the score'; end if;

  insert into public.online_matches (match_key, host, mode, score0, score1, winner, duration_s) values (v_key, v_uid, v_mode, v_s0, v_s1, v_win, v_d);

  -- pass 2: save each real (signed-in, joined) player's game + career totals
  for r in select * from jsonb_array_elements(p->'players') loop
    v_u := nullif(r->>'user_id', '')::uuid; v_pid := r->>'player_id'; v_team := (r->>'team')::int;
    continue when v_u is null or v_pid is null;
    if v_local then continue when v_u <> v_uid;
    else continue when not exists (select 1 from public.online_members m where m.match_key = v_key and m.user_id = v_u and m.player_id = v_pid and m.team = v_team);
    end if;
    continue when not exists (select 1 from public.players where id = v_pid and user_id = v_u);
    v_won := v_team = v_win;
    v_pts := coalesce((r->>'pts')::int, 0); v_fgm := coalesce((r->>'fgm')::int, 0); v_fga := coalesce((r->>'fga')::int, 0);
    v_tpm := coalesce((r->>'tpm')::int, 0); v_tpa := coalesce((r->>'tpa')::int, 0); v_ftm := coalesce((r->>'ftm')::int, 0); v_fta := coalesce((r->>'fta')::int, 0);
    v_reb := coalesce((r->>'reb')::int, 0); v_ast := coalesce((r->>'ast')::int, 0); v_stl := coalesce((r->>'stl')::int, 0); v_blk := coalesce((r->>'blk')::int, 0);
    v_gr := coalesce((r->>'greens')::int, 0); v_dk := coalesce((r->>'dunks')::int, 0);
    insert into public.games (user_id, player_id, player_name, mode, opponent, difficulty, target, won, forfeit, team_score, opp_score,
      pts, fgm, fga, tpm, tpa, ftm, fta, reb, ast, stl, blk, greens, dunks, duration_s)
    select v_u, pl.id, left(coalesce(nullif(pl.nickname, ''), pl.name, 'Player'), 40), v_mode,
      case when v_local then 'CPU' else 'Online' end, case when v_local then 'cpu' else 'online' end, v_target, v_won, false,
      case when v_team = 0 then v_s0 else v_s1 end, case when v_team = 0 then v_s1 else v_s0 end,
      v_pts, v_fgm, v_fga, v_tpm, v_tpa, v_ftm, v_fta, v_reb, v_ast, v_stl, v_blk, v_gr, v_dk, v_d
    from public.players pl where pl.id = v_pid;
    insert into public.career_stats (player_id, user_id) values (v_pid, v_u) on conflict (player_id) do nothing;
    update public.career_stats c set
      games = c.games + 1, wins = c.wins + (case when v_won then 1 else 0 end), losses = c.losses + (case when v_won then 0 else 1 end),
      pts = c.pts + v_pts, fgm = c.fgm + v_fgm, fga = c.fga + v_fga, tpm = c.tpm + v_tpm, tpa = c.tpa + v_tpa,
      ftm = c.ftm + v_ftm, fta = c.fta + v_fta, reb = c.reb + v_reb, ast = c.ast + v_ast, stl = c.stl + v_stl,
      blk = c.blk + v_blk, greens = c.greens + v_gr, dunks = c.dunks + v_dk,
      best_pts = greatest(c.best_pts, v_pts), best_reb = greatest(c.best_reb, v_reb), best_ast = greatest(c.best_ast, v_ast),
      best_stl = greatest(c.best_stl, v_stl), best_blk = greatest(c.best_blk, v_blk), best_tpm = greatest(c.best_tpm, v_tpm),
      updated_at = now()
    where c.player_id = v_pid;
    v_saved := v_saved + 1;
  end loop;
  return v_saved;
end $$;
revoke all on function public.record_online_match(jsonb) from public, anon;
grant execute on function public.record_online_match(jsonb) to authenticated;

-- global totals now count every game (all modes)
create or replace function public.global_totals() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'accounts', (select count(*) from public.profiles),
    'players', (select count(*) from public.players),
    'games', (select count(*) from public.games where mode in ('1v1','2v2','3v3','5v5')),
    'sessions', (select count(*) from public.games),
    'points', (select coalesce(sum(pts), 0) from public.games));
$$;
grant execute on function public.global_totals() to anon, authenticated;

-- Friends, online status and game invites live in supabase/friends.sql (run it after this file).
