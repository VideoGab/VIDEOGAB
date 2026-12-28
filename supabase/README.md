# Scripts Supabase de VIDEOGAB

Ce dossier contient les scripts SQL qui créent, dans le projet Supabase de VIDEOGAB (`https://rspvawxjrdunuiajhwwn.supabase.co`), les tables, fonctions, règles d'accès et le stockage privé utilisés par le site. Les deux scripts sont **idempotents** : on peut les relancer sans risque pour les tables, les fonctions et les règles.

## Inventaire

| Script | Version | Rôle |
| --- | --- | --- |
| [`schema.sql`](schema.sql) | v0.6 | RS Familial en ligne : code familial privé, membres, publications, j'aime, commentaires, bucket privé `family-videos`. |
| [`musique.sql`](musique.sql) | v0.7 | Studio musique : sauvegarde en ligne des projets (`music_projects`) et de leurs parties (`music_tracks`). |

### `schema.sql` (v0.6 — RS Familial)

- `public.private_config` : configuration privée. La clé `family_code` contient le code familial. La table a la sécurité au niveau des lignes (RLS) activée, aucune règle de lecture, et tous les droits sont retirés à `anon` et `authenticated` : elle est illisible par l'API publique.
- `public.family_members` : un membre par compte (`user_id`, `display_name`, `handle`, `color`, `role`). Le premier membre inscrit devient `admin`.
- `public.is_family_member()` : indique si l'utilisateur connecté est membre (fonction `security definer`, exécutable seulement par `authenticated`).
- `public.join_family(p_code, p_display_name, p_color)` : vérifie le code familial côté serveur et inscrit ou met à jour le membre.
- `public.family_posts`, `public.family_likes`, `public.family_comments` : publications (fil `famille` ou fil personnel = identifiant de l'auteur), j'aime et commentaires.
- Règles RLS : lecture réservée aux membres ; chacun ne crée, modifie ou supprime que ses propres publications, j'aime et commentaires.
- Bucket Storage privé `family-videos` : 50 Mo maximum par fichier (52 428 800 octets), types `video/webm`, `video/mp4`, `video/quicktime`. Lecture par les membres ; dépôt et suppression seulement dans son propre dossier `<uid>/…`.

### `musique.sql` (v0.7 — Studio musique)

- `public.music_projects` : titre, tempo (30 à 240 BPM), mesure (2/4, 3/4, 4/4, 6/8), décompte (0 à 4 mesures) et réglages (`settings` en JSON).
- `public.music_tracks` : une ligne par partie (nom, position 0 à 8, chemin du fichier, durée, avance `lead_in`, décalage, volume, muet, solo, origine `record` ou `import`). Le chemin doit commencer par `<uid>/musique/`.
- Les fichiers des parties sont rangés dans le bucket privé existant `family-videos`, sous `<uid>/musique/<projet>/<partie>-<prise>.<ext>`. Les règles de stockage de `schema.sql` couvrent déjà ce chemin.
- Règles RLS : lecture par les membres de la famille ; création, modification et suppression par le propriétaire du projet. Aucun droit pour `anon`.
- `musique.sql` dépend de `schema.sql` (il utilise `public.is_family_member()` et `public.family_members`).

## Ordre d'exécution dans Supabase

1. Ouvrir le tableau de bord Supabase du projet VIDEOGAB, puis **SQL Editor** → **New query**.
2. **Étape 1 — `schema.sql`** : coller tout le contenu de `schema.sql`. **Avant** de cliquer sur **Run**, remplacer `'REMPLACER_PAR_CODE_FAMILLE'` par le code familial choisi (uniquement dans l'éditeur SQL, jamais dans un fichier du dépôt).
   - Attention : l'insertion utilise `on conflict … do update`. Relancer `schema.sql` sans remplacer le texte remettrait le code familial à `'REMPLACER_PAR_CODE_FAMILLE'`, et plus personne ne pourrait rejoindre la famille. Si le script est déjà en place, il n'est pas nécessaire de le relancer.
3. **Étape 2 — `musique.sql`** : ouvrir une nouvelle requête, coller tout le contenu de `musique.sql`, puis cliquer sur **Run**. Le script se termine par `notify pgrst, 'reload schema';`, qui rafraîchit le cache de l'API pour que les nouvelles tables soient visibles.

## Réglage conseillé dans Authentication

Dans **Authentication → Sign In / Providers → Email**, on peut décocher **Confirm email** puis cliquer sur **Save**. Les membres de la famille rejoignent alors le RS Familial tout de suite, sans attendre un e-mail de confirmation. Ce réglage est facultatif : le site gère aussi le cas où la confirmation par e-mail reste active.

## Sécurité

- Le code familial réel n'est stocké que côté serveur, dans `public.private_config`. Dans le dépôt, `schema.sql` ne contient que le texte `'REMPLACER_PAR_CODE_FAMILLE'`.
- Ne jamais commiter le code familial réel, ni un mot de passe, ni une clé secrète (`service_role`) dans ce dépôt public.
- Le site n'utilise que la clé publique « publishable » de Supabase ; la protection des données repose sur les règles RLS et sur les fonctions `security definer`.

Voir aussi le [rapport d'architecture du projet](../docs/RAPPORT_PROJET.md).
