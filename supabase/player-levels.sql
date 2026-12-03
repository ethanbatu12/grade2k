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
