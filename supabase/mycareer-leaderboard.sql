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
