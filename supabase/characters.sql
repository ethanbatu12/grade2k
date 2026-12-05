-- Grade 2K: 3D characters (from Ara 3D Gen, Mixamo, …) that the admin uploads on the Characters page and
-- everyone sees in their games.  Safe to run more than once.
--   characters table   the list (name + where the file is) — anyone can read it, only admins change it
--   "characters" bucket the .glb files — public to download, only admins can upload / replace / delete

create table if not exists public.characters (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9-]{1,40}$'),
  name text not null check (char_length(name) between 1 and 40),
  path text not null,
  size_bytes bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.characters enable row level security;
grant select on public.characters to anon, authenticated;
grant insert, update, delete on public.characters to authenticated;

drop policy if exists "anyone can see characters" on public.characters;
create policy "anyone can see characters" on public.characters for select using (true);
drop policy if exists "admins add characters" on public.characters;
create policy "admins add characters" on public.characters for insert to authenticated with check (public.is_admin());
drop policy if exists "admins change characters" on public.characters;
create policy "admins change characters" on public.characters for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "admins remove characters" on public.characters;
create policy "admins remove characters" on public.characters for delete to authenticated using (public.is_admin());

-- file storage: public bucket, 50 MB per file
insert into storage.buckets (id, name, public, file_size_limit)
values ('characters', 'characters', true, 52428800)
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit;

drop policy if exists "anyone can download characters" on storage.objects;
create policy "anyone can download characters" on storage.objects for select using (bucket_id = 'characters');
drop policy if exists "admins upload characters" on storage.objects;
create policy "admins upload characters" on storage.objects for insert to authenticated with check (bucket_id = 'characters' and public.is_admin());
drop policy if exists "admins replace characters" on storage.objects;
create policy "admins replace characters" on storage.objects for update to authenticated using (bucket_id = 'characters' and public.is_admin()) with check (bucket_id = 'characters' and public.is_admin());
drop policy if exists "admins delete characters" on storage.objects;
create policy "admins delete characters" on storage.objects for delete to authenticated using (bucket_id = 'characters' and public.is_admin());
