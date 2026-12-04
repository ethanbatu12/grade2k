-- Grade 2K: MyCareer seasons, highlights (with real replay data) and the announcer's lines.  Safe to run more than once.
--   careers           your career(s) — only you can read or change yours
--   highlights        your saved highlight replays — only you, unless you mark one "shared" (then anyone with the link)
--   announcer_lines   nicknames, jokes and custom lines for the official players — everyone reads, ONLY the admin edits

-- ---------- careers ----------
create table if not exists public.careers (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id text not null check (char_length(id) between 4 and 40),
  player_id text not null,
  data jsonb not null default '{}'::jsonb check (pg_column_size(data) < 600000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
alter table public.careers enable row level security;
drop policy if exists "read my careers" on public.careers;
create policy "read my careers" on public.careers for select using (auth.uid() = user_id);
drop policy if exists "add my careers" on public.careers;
create policy "add my careers" on public.careers for insert with check (auth.uid() = user_id);
drop policy if exists "change my careers" on public.careers;
create policy "change my careers" on public.careers for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "delete my careers" on public.careers;
create policy "delete my careers" on public.careers for delete using (auth.uid() = user_id);

-- a career can only be played with one of the owner's (official) players
create or replace function public.careers_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.user_id := auth.uid();
  new.updated_at := now();
  if tg_op = 'UPDATE' then new.created_at := old.created_at; new.player_id := old.player_id; end if;
  if not exists (select 1 from public.players p join public.admins a on a.user_id = p.user_id where p.id = new.player_id) then
    raise exception 'MyCareer only works with the official players';
  end if;
  if tg_op = 'INSERT' and (select count(*) from public.careers where user_id = new.user_id) >= 20 then
    raise exception 'You can have up to 20 careers';
  end if;
  return new;
end $$;
drop trigger if exists careers_before_write on public.careers;
create trigger careers_before_write before insert or update on public.careers
  for each row execute function public.careers_before_write();

-- ---------- highlights ----------
create table if not exists public.highlights (
  id text primary key check (char_length(id) between 6 and 40),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  career_id text,
  title text not null check (char_length(title) between 1 and 80),
  info jsonb not null default '{}'::jsonb check (pg_column_size(info) < 20000),     -- who / what / game / score / time
  replay jsonb not null check (pg_column_size(replay) < 900000),                  -- the recorded gameplay frames
  favorite boolean not null default false,
  shared boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists highlights_user on public.highlights (user_id, created_at desc);
alter table public.highlights enable row level security;
drop policy if exists "see my or shared highlights" on public.highlights;
create policy "see my or shared highlights" on public.highlights for select using (auth.uid() = user_id or shared);
drop policy if exists "add my highlights" on public.highlights;
create policy "add my highlights" on public.highlights for insert with check (auth.uid() = user_id);
drop policy if exists "change my highlights" on public.highlights;
create policy "change my highlights" on public.highlights for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "delete my highlights" on public.highlights;
create policy "delete my highlights" on public.highlights for delete using (auth.uid() = user_id);

create or replace function public.highlights_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.user_id := auth.uid();
  if tg_op = 'UPDATE' then new.created_at := old.created_at; new.replay := old.replay; new.info := old.info; end if;
  if tg_op = 'INSERT' and (select count(*) from public.highlights where user_id = new.user_id) >= 300 then
    -- keep the collection to 300: drop the oldest non-favorite
    delete from public.highlights where id = (select id from public.highlights where user_id = new.user_id and not favorite order by created_at limit 1);
  end if;
  return new;
end $$;
drop trigger if exists highlights_before_write on public.highlights;
create trigger highlights_before_write before insert or update on public.highlights
  for each row execute function public.highlights_before_write();

-- ---------- announcer lines (admin-only edits) ----------
create table if not exists public.announcer_lines (
  player_id text primary key,
  data jsonb not null default '{}'::jsonb check (pg_column_size(data) < 60000),   -- { nickname, intro[], dunk[], three[], bucket[], miss[], defense[], bigGame[], gameWinner[] }
  updated_at timestamptz not null default now()
);
alter table public.announcer_lines enable row level security;
drop policy if exists "everyone reads announcer lines" on public.announcer_lines;
create policy "everyone reads announcer lines" on public.announcer_lines for select using (true);
drop policy if exists "admin writes announcer lines" on public.announcer_lines;
create policy "admin writes announcer lines" on public.announcer_lines for insert with check (public.is_admin());
drop policy if exists "admin changes announcer lines" on public.announcer_lines;
create policy "admin changes announcer lines" on public.announcer_lines for update using (public.is_admin()) with check (public.is_admin());
drop policy if exists "admin deletes announcer lines" on public.announcer_lines;
create policy "admin deletes announcer lines" on public.announcer_lines for delete using (public.is_admin());
grant select on public.announcer_lines to anon, authenticated;


-- Grade 2K: MyCareer leaderboard.  Safe to run more than once.
-- Careers stay private (only you can open yours); this function shares just the summary numbers
-- (account name, player, record, titles, averages) so everyone can see the leaderboard.
create or replace function public.career_leaderboard(p_by text default 'titles')
returns table (career_id text, owner text, player_id text, player_name text, xp int, seasons int, wins int, losses int, titles int,
               games int, ppg numeric, rpg numeric, apg numeric, best_pts int)
language sql stable security definer set search_path = public as $$
  with c as (
    select cr.id as career_id, coalesce(p.display_name, 'Player') as owner, cr.player_id,
      coalesce(cr.data->>'playerName', '') as player_name,
      coalesce((cr.data->'prog'->>'xp')::numeric, 0)::int as xp,
      coalesce((cr.data->>'seasonsPlayed')::int, 0) + 1 as seasons,
      coalesce((cr.data->>'wins')::int, 0) as wins, coalesce((cr.data->>'losses')::int, 0) as losses,
      coalesce((cr.data->>'titles')::int, 0) as titles,
      greatest(coalesce((cr.data->'totals'->>'g')::int, 0), 0) as games,
      coalesce((cr.data->'totals'->>'pts')::numeric, 0) as pts, coalesce((cr.data->'totals'->>'reb')::numeric, 0) as reb,
      coalesce((cr.data->'totals'->>'ast')::numeric, 0) as ast,
      coalesce((cr.data->'records'->>'pts')::int, 0) as best_pts
    from public.careers cr left join public.profiles p on p.id = cr.user_id
  )
  select career_id, owner, player_id, player_name, xp, seasons, wins, losses, titles, games,
    round(case when games > 0 then pts / games else 0 end, 1), round(case when games > 0 then reb / games else 0 end, 1),
    round(case when games > 0 then ast / games else 0 end, 1), best_pts
  from c
  where games > 0
  order by
    case p_by when 'wins' then wins::numeric when 'ppg' then (case when games >= 3 then pts / games else 0 end) when 'level' then xp::numeric when 'best' then best_pts::numeric else titles::numeric end desc,
    wins desc, xp desc
  limit 100;
$$;
grant execute on function public.career_leaderboard(text) to anon, authenticated;
