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

-- the admin can edit anyone's player (ratings); everyone else only their own
drop policy if exists "admins edit any player" on public.players;
create policy "admins edit any player" on public.players for update using (public.is_admin()) with check (true);
