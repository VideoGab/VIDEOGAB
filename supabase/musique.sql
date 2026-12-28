-- =====================================================================
-- VIDEOGAB v0.7 — Studio musique : sauvegarde en ligne des projets
-- À exécuter dans l'éditeur SQL Supabase, après supabase/schema.sql.
-- Script idempotent : peut être relancé sans risque.
-- Les fichiers des parties sont rangés dans le bucket privé existant
-- « family-videos », sous <uid>/musique/<projet>/<partie>-<prise>.<ext>.
-- Les règles de stockage de schema.sql couvrent déjà ce chemin.
-- =====================================================================

-- 1. Projets musicaux
create table if not exists public.music_projects (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null default auth.uid() references public.family_members(user_id) on delete cascade,
  title      text not null default 'Mon morceau',
  bpm        integer not null default 100,
  meter      text not null default '4/4',
  count_in   integer not null default 1,
  settings   jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint music_projects_title_chk check (char_length(title) between 1 and 80),
  constraint music_projects_bpm_chk check (bpm between 30 and 240),
  constraint music_projects_meter_chk check (meter in ('2/4', '3/4', '4/4', '6/8')),
  constraint music_projects_count_in_chk check (count_in between 0 and 4),
  constraint music_projects_settings_chk check (jsonb_typeof(settings) = 'object')
);
create index if not exists music_projects_owner_idx on public.music_projects (owner_id);
create index if not exists music_projects_updated_idx on public.music_projects (updated_at desc);
alter table public.music_projects enable row level security;

-- 2. Parties (une prise par partie)
create table if not exists public.music_tracks (
  id         uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.music_projects(id) on delete cascade,
  owner_id   uuid not null default auth.uid() references public.family_members(user_id) on delete cascade,
  name       text not null default 'Partie',
  position   integer not null default 0,
  media_id   uuid not null,
  media_path text not null,
  mime_type  text not null default 'video/webm',
  size_bytes bigint not null default 0,
  duration   double precision not null default 0,
  lead_in    double precision not null default 0,
  offset_ms  integer not null default 0,
  volume     real not null default 1,
  muted      boolean not null default false,
  solo       boolean not null default false,
  source     text not null default 'record',
  created_at timestamptz not null default now(),
  constraint music_tracks_name_chk check (char_length(name) between 1 and 40),
  constraint music_tracks_position_chk check (position between 0 and 8),
  constraint music_tracks_mime_chk check (mime_type in ('video/webm', 'video/mp4', 'video/quicktime')),
  constraint music_tracks_size_chk check (size_bytes between 0 and 52428800),
  constraint music_tracks_duration_chk check (duration >= 0 and lead_in >= 0),
  constraint music_tracks_offset_chk check (offset_ms between -60000 and 60000),
  constraint music_tracks_volume_chk check (volume between 0 and 1.5),
  constraint music_tracks_source_chk check (source in ('record', 'import')),
  constraint music_tracks_path_chk check (media_path like owner_id::text || '/musique/%')
);
create index if not exists music_tracks_project_idx on public.music_tracks (project_id, position);
create index if not exists music_tracks_owner_idx on public.music_tracks (owner_id);
alter table public.music_tracks enable row level security;

-- 3. Droits d'accès API (RLS filtre ensuite les lignes)
revoke all on table public.music_projects from anon;
revoke all on table public.music_tracks from anon;
grant select, insert, update, delete on table public.music_projects to authenticated;
grant select, insert, update, delete on table public.music_tracks to authenticated;

-- 4. Policies : lecture par les membres de la famille, écriture par l'auteur
drop policy if exists music_projects_select on public.music_projects;
create policy music_projects_select on public.music_projects
  for select to authenticated
  using ((select public.is_family_member()));

drop policy if exists music_projects_insert_own on public.music_projects;
create policy music_projects_insert_own on public.music_projects
  for insert to authenticated
  with check ((select public.is_family_member()) and owner_id = (select auth.uid()));

drop policy if exists music_projects_update_own on public.music_projects;
create policy music_projects_update_own on public.music_projects
  for update to authenticated
  using ((select public.is_family_member()) and owner_id = (select auth.uid()))
  with check ((select public.is_family_member()) and owner_id = (select auth.uid()));

drop policy if exists music_projects_delete_own on public.music_projects;
create policy music_projects_delete_own on public.music_projects
  for delete to authenticated
  using ((select public.is_family_member()) and owner_id = (select auth.uid()));

drop policy if exists music_tracks_select on public.music_tracks;
create policy music_tracks_select on public.music_tracks
  for select to authenticated
  using ((select public.is_family_member()));

drop policy if exists music_tracks_insert_own on public.music_tracks;
create policy music_tracks_insert_own on public.music_tracks
  for insert to authenticated
  with check (
    (select public.is_family_member())
    and owner_id = (select auth.uid())
    and exists (select 1 from public.music_projects p where p.id = project_id and p.owner_id = (select auth.uid()))
  );

drop policy if exists music_tracks_update_own on public.music_tracks;
create policy music_tracks_update_own on public.music_tracks
  for update to authenticated
  using ((select public.is_family_member()) and owner_id = (select auth.uid()))
  with check (
    (select public.is_family_member())
    and owner_id = (select auth.uid())
    and exists (select 1 from public.music_projects p where p.id = project_id and p.owner_id = (select auth.uid()))
  );

drop policy if exists music_tracks_delete_own on public.music_tracks;
create policy music_tracks_delete_own on public.music_tracks
  for delete to authenticated
  using ((select public.is_family_member()) and owner_id = (select auth.uid()));

-- Rafraîchit le cache de l'API pour que les nouvelles tables soient visibles
notify pgrst, 'reload schema';
