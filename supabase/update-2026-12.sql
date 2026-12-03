-- Grade 2K update (Dec 2026): per-player levels + admin-only ratings + online / team games. Safe to run more than once.

-- Grade 2K: each player has their own level (safe to run more than once).
-- Run this once in Supabase → SQL Editor → New query → Run.
alter table public.players add column if not exists level int not null default 1;
alter table public.players drop constraint if exists players_level_range;
alter table public.players add constraint players_level_range check (level between 1 and 99);

-- show the level on the public player cards / leaderboards (new column goes at the end)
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
-- Grade 2K: only the admin (you) can set or change player ratings / overall.  Safe to run more than once.
-- Friends can still create players (name, look, body, position) — their ratings start at 60 across the board
-- and stay there until an admin changes them from the Admin Dashboard.
create or replace function public.players_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
declare k text; admin boolean := public.is_admin();
begin
  if tg_op = 'INSERT' then
    new.user_id := auth.uid();
    if (select count(*) from public.players where user_id = new.user_id) >= 60 then
      raise exception 'You can save up to 60 players';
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

-- the admin can edit anyone's player (ratings); everyone else only their own
drop policy if exists "admins edit any player" on public.players;
create policy "admins edit any player" on public.players for update using (public.is_admin()) with check (true);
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
