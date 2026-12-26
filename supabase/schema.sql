-- =====================================================================
-- VIDEOGAB v0.6 — Schéma Supabase (RS Familial en ligne)
-- À coller dans Supabase > SQL Editor puis exécuter. Idempotent (ré-exécutable).
-- IMPORTANT : remplacez 'REMPLACER_PAR_CODE_FAMILLE' ci-dessous par le code
-- familial réel UNIQUEMENT dans l'éditeur SQL de Supabase, jamais dans le dépôt.
-- =====================================================================

-- 1. Configuration privée (code familial) — illisible via l'API publique
create table if not exists public.private_config (
  key   text primary key,
  value text not null
);
alter table public.private_config enable row level security;
-- Aucune policy : ni anon ni authenticated ne peuvent lire cette table.
revoke all on table public.private_config from anon, authenticated;

insert into public.private_config (key, value)
values ('family_code', 'REMPLACER_PAR_CODE_FAMILLE')
on conflict (key) do update set value = excluded.value;

-- 2. Membres de la famille
create table if not exists public.family_members (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  handle       text not null,
  color        text not null default '#10b981',
  role         text not null default 'member',
  created_at   timestamptz not null default now()
);
alter table public.family_members enable row level security;

-- 3. Fonction : l'utilisateur courant est-il membre ?
create or replace function public.is_family_member()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (select 1 from public.family_members where user_id = auth.uid());
$$;
revoke execute on function public.is_family_member() from public, anon;
grant execute on function public.is_family_member() to authenticated;

-- 4. RPC : rejoindre la famille avec le code familial
create or replace function public.join_family(p_code text, p_display_name text, p_color text default '#10b981')
returns public.family_members
language plpgsql
security definer
set search_path = public
as $$
declare
  v_expected text;
  v_name     text := trim(coalesce(p_display_name, ''));
  v_handle   text;
  v_role     text;
  v_color    text := coalesce(nullif(trim(p_color), ''), '#10b981');
  v_row      public.family_members;
begin
  if auth.uid() is null then
    raise exception 'Connexion requise';
  end if;

  select value into v_expected from public.private_config where key = 'family_code';
  if v_expected is null or v_expected = 'REMPLACER_PAR_CODE_FAMILLE'
     or trim(coalesce(p_code, '')) <> v_expected then
    raise exception 'Code familial incorrect';
  end if;

  if char_length(v_name) < 2 or char_length(v_name) > 30 then
    raise exception 'Le prénom doit contenir entre 2 et 30 caractères';
  end if;

  v_handle := '@' || lower(regexp_replace(v_name, '[^a-zA-Z0-9]+', '', 'g'));
  if v_handle = '@' then v_handle := '@membre'; end if;

  if v_color !~ '^#[0-9a-fA-F]{6}$' then v_color := '#10b981'; end if;

  if exists (select 1 from public.family_members where user_id = auth.uid()) then
    select role into v_role from public.family_members where user_id = auth.uid();
  elsif not exists (select 1 from public.family_members) then
    v_role := 'admin';
  else
    v_role := 'member';
  end if;

  insert into public.family_members (user_id, display_name, handle, color, role)
  values (auth.uid(), v_name, v_handle, v_color, v_role)
  on conflict (user_id) do update
    set display_name = excluded.display_name,
        handle       = excluded.handle,
        color        = excluded.color
  returning * into v_row;

  return v_row;
end;
$$;
revoke execute on function public.join_family(text, text, text) from public, anon;
grant execute on function public.join_family(text, text, text) to authenticated;

-- 5. Publications
create table if not exists public.family_posts (
  id         uuid primary key default gen_random_uuid(),
  author_id  uuid not null references public.family_members(user_id) on delete cascade,
  feed       text not null,
  title      text not null,
  caption    text not null default '',
  tags       text not null default '',
  video_path text not null,
  trim_start real not null default 0,
  trim_end   real,
  created_at timestamptz not null default now(),
  constraint family_posts_feed_chk check (feed = 'famille' or feed = author_id::text)
);
create index if not exists family_posts_feed_created_idx on public.family_posts (feed, created_at desc);
create index if not exists family_posts_video_path_idx on public.family_posts (video_path);
alter table public.family_posts enable row level security;

-- 6. J'aime
create table if not exists public.family_likes (
  post_id    uuid references public.family_posts(id) on delete cascade,
  user_id    uuid references public.family_members(user_id) on delete cascade,
  created_at timestamptz default now(),
  primary key (post_id, user_id)
);
alter table public.family_likes enable row level security;

-- 7. Commentaires
create table if not exists public.family_comments (
  id         uuid primary key default gen_random_uuid(),
  post_id    uuid references public.family_posts(id) on delete cascade,
  author_id  uuid references public.family_members(user_id) on delete cascade,
  body       text not null,
  created_at timestamptz not null default now()
);
create index if not exists family_comments_post_idx on public.family_comments (post_id, created_at);
alter table public.family_comments enable row level security;

-- 8. Droits d'accès API (RLS filtre ensuite les lignes)
grant select, update on table public.family_members to authenticated;
grant select, insert, update, delete on table public.family_posts to authenticated;
grant select, insert, delete on table public.family_likes to authenticated;
grant select, insert, delete on table public.family_comments to authenticated;

-- 9. Policies
-- Membres : lecture par les membres ; chacun modifie sa propre fiche
drop policy if exists family_members_select on public.family_members;
create policy family_members_select on public.family_members
  for select to authenticated
  using (public.is_family_member());

drop policy if exists family_members_update_own on public.family_members;
create policy family_members_update_own on public.family_members
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Publications
drop policy if exists family_posts_select on public.family_posts;
create policy family_posts_select on public.family_posts
  for select to authenticated
  using (public.is_family_member());

drop policy if exists family_posts_insert_own on public.family_posts;
create policy family_posts_insert_own on public.family_posts
  for insert to authenticated
  with check (public.is_family_member() and author_id = (select auth.uid()));

drop policy if exists family_posts_update_own on public.family_posts;
create policy family_posts_update_own on public.family_posts
  for update to authenticated
  using (author_id = (select auth.uid()))
  with check (author_id = (select auth.uid()));

drop policy if exists family_posts_delete_own on public.family_posts;
create policy family_posts_delete_own on public.family_posts
  for delete to authenticated
  using (author_id = (select auth.uid()));

-- J'aime
drop policy if exists family_likes_select on public.family_likes;
create policy family_likes_select on public.family_likes
  for select to authenticated
  using (public.is_family_member());

drop policy if exists family_likes_insert_own on public.family_likes;
create policy family_likes_insert_own on public.family_likes
  for insert to authenticated
  with check (public.is_family_member() and user_id = (select auth.uid()));

drop policy if exists family_likes_delete_own on public.family_likes;
create policy family_likes_delete_own on public.family_likes
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- Commentaires
drop policy if exists family_comments_select on public.family_comments;
create policy family_comments_select on public.family_comments
  for select to authenticated
  using (public.is_family_member());

drop policy if exists family_comments_insert_own on public.family_comments;
create policy family_comments_insert_own on public.family_comments
  for insert to authenticated
  with check (public.is_family_member() and author_id = (select auth.uid()));

drop policy if exists family_comments_delete_own on public.family_comments;
create policy family_comments_delete_own on public.family_comments
  for delete to authenticated
  using (author_id = (select auth.uid()));

-- 10. Bucket Storage privé pour les vidéos (50 Mo max)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('family-videos', 'family-videos', false, 52428800, array['video/webm', 'video/mp4', 'video/quicktime'])
on conflict (id) do update set public = false, file_size_limit = 52428800,
  allowed_mime_types = array['video/webm', 'video/mp4', 'video/quicktime'];

drop policy if exists family_videos_select on storage.objects;
create policy family_videos_select on storage.objects
  for select to authenticated
  using (bucket_id = 'family-videos' and public.is_family_member());

drop policy if exists family_videos_insert_own on storage.objects;
create policy family_videos_insert_own on storage.objects
  for insert to authenticated
  with check (bucket_id = 'family-videos' and public.is_family_member()
              and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists family_videos_delete_own on storage.objects;
create policy family_videos_delete_own on storage.objects
  for delete to authenticated
  using (bucket_id = 'family-videos' and public.is_family_member()
         and (storage.foldername(name))[1] = (select auth.uid())::text);
