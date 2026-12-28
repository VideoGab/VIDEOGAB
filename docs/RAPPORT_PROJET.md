# VIDEOGAB v0.7 — Rapport d'architecture du projet

*État décrit : version v0.7, branche `main` du dépôt `VideoGab/VIDEOGAB`, commit `283ad47` (28 décembre 2026). Les nombres de lignes et les tailles ont été mesurés sur les fichiers de ce commit.*

## Sommaire

1. [Présentation et ressources du projet](#1-présentation-et-ressources-du-projet)
2. [Langages de développement et statistiques du code](#2-langages-de-développement-et-statistiques-du-code)
3. [Dépendances et API utilisées](#3-dépendances-et-api-utilisées)
4. [Inventaire complet des fichiers et scripts](#4-inventaire-complet-des-fichiers-et-scripts)
5. [Flux techniques](#5-flux-techniques)
6. [Sécurité, quotas et limites connues](#6-sécurité-quotas-et-limites-connues)

## 1. Présentation et ressources du projet

VIDEOGAB est un site-outil vidéo pour la famille : **filmer**, **monter/exporter** et **publier** sur un réseau social familial, simulé en local ou synchronisé en ligne. La v0.7 ajoute le **Studio musique** : chacun enregistre sa partie d'un morceau (instrument, chant…) au métronome, puis le module mélange les sons, affiche les vidéos en mosaïque et exporte le morceau complet en une seule vidéo.

Le site est écrit en HTML, CSS et JavaScript sans étape de compilation. Il est servi comme fichiers statiques par GitHub Pages ; les données restent dans le navigateur (IndexedDB) et, pour la partie familiale en ligne, dans Supabase.

| Ressource | Détail |
| --- | --- |
| Site en ligne | <https://videogab.github.io/VIDEOGAB/> — GitHub Pages du dépôt `VideoGab/VIDEOGAB`, branche `main`, dossier `/` (racine), HTTPS imposé. |
| Studio musique | <https://videogab.github.io/VIDEOGAB/musique.html> — lien « 🎵 Musique » dans l'en-tête du site. |
| Dépôt public | `VideoGab/VIDEOGAB` — version active v0.7, source de GitHub Pages. |
| Dépôt privé | `VideoGab/VIDEOGAB_p` — archive, dernier commit `f0eae73` « feat(v0.4)… ». |
| Backend Supabase | `https://rspvawxjrdunuiajhwwn.supabase.co` — Auth (e-mail / mot de passe), base PostgreSQL, Storage. |
| Forfait Supabase | Free : 500 Mo de base PostgreSQL, 1 Go de stockage de fichiers, 5 Go de trafic sortant (egress) par mois. Le stockage des vidéos est le bucket **privé** `family-videos`. |
| Serveur local | `python lancer.py` — serveur de test sur `http://localhost:8080/` (autre port : `python lancer.py 8090`). |

### Historique des versions (dépôt public)

| Commit | Date (heure de Paris) | Contenu |
| --- | --- | --- |
| `281de01` | 22 déc. 2026, 12:01 | Initial commit |
| `cab9813` | 22 déc. 2026, 12:15 | v0.5 : 3 profils (Mathieu, Gabriel, Gautier), 3 RS personnels et RS familial commun |
| `df01a55` | 26 déc. 2026, 10:33 | v0.6 : synchro Supabase familiale, stockage vidéo privé, en-tête responsive |
| `561846a` | 28 déc. 2026, 11:07 | v0.7 : Studio musique en mosaïque (métronome, mixage, export, sauvegarde en ligne) |
| `283ad47` | 28 déc. 2026, 11:13 | v0.7 : prises et export musique allégés, miniatures en image fixe |

## 2. Langages de développement et statistiques du code

Aucun langage compilé, aucun framework. Les scripts JavaScript sont des **scripts classiques** (pas de `type="module"`), chargés en fin de page, qui partagent l'espace de noms `window.VideoGab`.

Mesures sur le commit `283ad47` (commande `wc -l` et `wc -c`) :

| Langage | Usage | Fichiers | Lignes | Taille (octets) |
| --- | --- | ---: | ---: | ---: |
| HTML5 | Pages `index.html` et `musique.html` | 2 | 314 | 17 581 |
| CSS3 | Thème sombre responsive (`styles.css`, `musique.css`) | 2 | 164 | 12 467 |
| JavaScript (ES6+) | Logique du site et du Studio musique (`js/*.js`) | 8 | 2 874 | 144 563 |
| SQL / PL/pgSQL | Schémas Supabase (`supabase/*.sql`) | 2 | 355 | 16 432 |
| Python 3 (bibliothèque standard) | Serveur local `lancer.py` | 1 | 26 | 887 |
| Markdown | `README.md` | 1 | 76 | 5 886 |
| **Total v0.7** | | **16** | **3 809** | **197 816** |

Fichiers de documentation ajoutés ensuite sur la branche `docs-rapport` (non comptés ci-dessus) :

| Fichier | Langage | Lignes | Taille (octets) |
| --- | --- | ---: | ---: |
| `supabase/README.md` | Markdown | 47 | 4 852 |
| `docs/RAPPORT_PROJET.md` | Markdown | 236 | 18 714 |
| `README.md` (mis à jour) | Markdown | 83 | 6 504 |

## 3. Dépendances et API utilisées

### Dépendance externe

- **`@supabase/supabase-js@2`**, chargé depuis le CDN jsDelivr : `https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2` (dans `index.html` et `musique.html`).
- **Dégradation gracieuse** : si la bibliothèque n'est pas chargée (hors ligne, CDN indisponible), `js/cloud.js` laisse le client vide et le site fonctionne en mode local uniquement (message console « Supabase indisponible (hors ligne ?) : mode local uniquement. »).
- **Zéro npm, zéro framework, zéro étape de build, zéro serveur backend dédié** : pas de `package.json`, pas de bundler. GitHub Pages sert les fichiers tels quels ; la logique serveur (vérification du code familial, droits d'accès) est portée par PostgreSQL dans Supabase.

### API natives du navigateur réellement utilisées

| API | Où | Usage |
| --- | --- | --- |
| MediaDevices `getUserMedia` | `js/recorder.js`, `js/musique.js` | Accès caméra et micro (1280 × 720 idéal ; 30 i/s dans le Studio musique). Repli en vidéo seule si la webcam n'a pas de micro. |
| MediaDevices `enumerateDevices` | `js/recorder.js`, `js/app.js`, `js/musique.js` | Listes des caméras et micros. |
| `MediaStreamTrack.applyConstraints` | `js/musique.js` | Micro en mode musique (`echoCancellation`, `noiseSuppression`, `autoGainControl` désactivés) et limitation à 720p. |
| `MediaRecorder` (+ `isTypeSupported`) | `js/recorder.js`, `js/editor.js`, `js/musique.js`, `js/musique-moteur.js` | Enregistrement et export. Formats essayés : WebM (VP9/VP8 + Opus) puis MP4 (H.264 + AAC). |
| Canvas 2D + `captureStream(30)` | `js/recorder.js`, `js/editor.js`, `js/musique.js` | Filtres gravés à 30 i/s ; mosaïque du Studio musique capturée à 30 i/s pour l'export. |
| `HTMLMediaElement.captureStream` | `js/editor.js` | Ré-enregistrement de l'extrait découpé sans filtre. |
| Web Audio API | `js/app.js`, `js/musique-moteur.js`, `js/musique.js` | Vu-mètre (`AnalyserNode`), métronome (`OscillatorNode` planifié sur l'horloge audio), mixage (`GainNode`), compresseur et limiteur (`DynamicsCompressorNode`), décodage du son (`decodeAudioData`), sortie d'export (`MediaStreamAudioDestinationNode`). |
| IndexedDB | `js/storage.js`, `js/musique-moteur.js` | Base `videogab-db` (version 2 : magasins `clips` et `posts`) et base `videogab-musique` (version 1 : magasins `projects`, `tracks` et `media`). |
| `localStorage` | `js/storage.js`, `js/musique.js` | `videogab-active-user` (profil local actif) et `videogab-musique-projet` (dernier projet musique ouvert). |
| `sessionStorage` | `js/cloud.js`, `js/social.js` | `videogab-pending-join` (prénom et couleur en attente si l'inscription à la famille doit être finalisée). |
| `URL.createObjectURL` | plusieurs fichiers | Lecture des vidéos stockées localement. |
| `crypto.randomUUID` | `js/storage.js`, `js/musique-moteur.js` | Identifiants uniques. |
| `requestAnimationFrame` | `js/musique.js` | Boucle d'affichage de la mosaïque et du métronome visuel. |

## 4. Inventaire complet des fichiers et scripts

| Chemin | Langage | Lignes | Taille (octets) | Rôle |
| --- | --- | ---: | ---: | --- |
| `index.html` | HTML5 | 130 | 7 092 | Site principal : en-tête, sélecteur de profil, onglets Filmer, Monter & Exporter, RS Famille ; lien vers le Studio musique. |
| `musique.html` | HTML5 | 184 | 10 489 | Studio musique : projet (titre, BPM, mesure, décompte), enregistrement, métronome, mosaïque, mixage, export, publication et sauvegarde en ligne. |
| `styles.css` | CSS3 | 108 | 8 827 | Thème studio sombre, mise en page responsive (seuils 1 100 px, 860 px et 600 px). |
| `musique.css` | CSS3 | 56 | 3 640 | Styles propres au Studio musique (mosaïque, pistes, métronome). |
| `js/storage.js` | JavaScript | 135 | 6 444 | IndexedDB `videogab-db` (rushs et publications locales), profils locaux, filtres visuels, fonctions d'affichage. |
| `js/recorder.js` | JavaScript | 135 | 6 517 | Caméra/micro, choix du format, enregistrement `MediaRecorder` avec pause/reprise, filtre gravé via canvas. |
| `js/editor.js` | JavaScript | 157 | 7 764 | Découpe début/fin, lecture de l'extrait, export `.webm` (direct si rush complet sans filtre, sinon ré-enregistrement en temps réel). |
| `js/cloud.js` | JavaScript | 257 | 12 109 | Client Supabase : connexion, inscription avec code familial (RPC `join_family`), publications, j'aime, commentaires, envoi et URLs signées du bucket `family-videos`. |
| `js/social.js` | JavaScript | 357 | 24 220 | Onglet RS : brouillon, fils locaux ou en ligne, carte de connexion « Synchro Famille ». |
| `js/app.js` | JavaScript | 188 | 10 502 | Point d'entrée du site principal : onglets, profils, compte à rebours 3-2-1, vu-mètre, liste des rushs, démarrage de la synchro. |
| `js/musique-moteur.js` | JavaScript | 686 | 31 403 | Moteur du Studio musique : IndexedDB `videogab-musique`, correction de durée WebM, disposition et dessin de la mosaïque, moteur audio, métronome, débits d'export, sauvegarde en ligne. |
| `js/musique.js` | JavaScript | 959 | 45 604 | Interface du Studio musique : projets, enregistrement des parties, import, mixage, lecture, export, publication et synchronisation en ligne. |
| `supabase/schema.sql` | SQL / PL/pgSQL | 233 | 9 908 | v0.6 : RS Familial en ligne (code familial privé, membres, publications, j'aime, commentaires, bucket `family-videos`). |
| `supabase/musique.sql` | SQL / PL/pgSQL | 122 | 6 524 | v0.7 : tables `music_projects` et `music_tracks`, droits et règles RLS. |
| `lancer.py` | Python 3 | 26 | 887 | Serveur local sur `127.0.0.1`, port 8080 par défaut : bons types MIME pour `.js`, `.css`, `.html`, en-tête `Cache-Control: no-store`. |
| `README.md` | Markdown | 76 | 5 886 | Présentation, nouveautés par version, structure, lancement local, GitHub Pages, dépannage. |

Ajouts de documentation (branche `docs-rapport`) :

| Chemin | Langage | Lignes | Rôle |
| --- | --- | ---: | --- |
| `supabase/README.md` | Markdown | 47 | Inventaire des scripts SQL, ordre d'exécution, réglage Authentication, rappel de sécurité. |
| `docs/RAPPORT_PROJET.md` | Markdown | 236 | Ce rapport. |

## 5. Flux techniques

### 5.1 Architecture globale, authentification et sécurité

Le navigateur télécharge les pages statiques depuis GitHub Pages. La connexion passe par Supabase Auth (e-mail et mot de passe). Pour devenir membre, le compte appelle la fonction RPC `join_family`, qui compare le code saisi au code stocké dans `public.private_config` (illisible par l'API). Ensuite, chaque lecture ou écriture est filtrée par les règles RLS, et les vidéos du bucket privé `family-videos` sont lues via des URLs signées valables 3 600 secondes (gardées en cache 50 minutes).

```mermaid
flowchart LR
  U["Membre de la famille<br/>(navigateur)"]
  GH["GitHub Pages<br/>videogab.github.io/VIDEOGAB<br/>fichiers statiques, dépôt public"]
  CDN["CDN jsDelivr<br/>@supabase/supabase-js@2"]
  IDB[("IndexedDB du navigateur<br/>videogab-db · videogab-musique")]

  subgraph SB["Supabase — rspvawxjrdunuiajhwwn.supabase.co"]
    AUTH["Supabase Auth<br/>e-mail / mot de passe"]
    RPC["RPC join_family<br/>(security definer)"]
    CFG[("private_config<br/>code familial<br/>illisible par l'API")]
    DB[("PostgreSQL<br/>family_members · family_posts<br/>family_likes · family_comments<br/>music_projects · music_tracks<br/>règles RLS")]
    ST[("Storage privé<br/>family-videos<br/>50 Mo max par fichier")]
  end

  U -->|"ouvre le site (HTTPS)"| GH
  GH -->|"pages, CSS, JS"| U
  U -.->|"charge la bibliothèque"| CDN
  U <-->|"rushs, projets, RS local"| IDB
  U -->|"connexion / inscription"| AUTH
  U -->|"prénom, couleur, code"| RPC
  RPC -->|"compare le code"| CFG
  RPC -->|"inscrit le membre"| DB
  U -->|"lecture / écriture avec jeton de session"| DB
  U -->|"envoi dans son dossier uid/"| ST
  ST -->|"URL signée (1 h)"| U
```

### 5.2 Flux Studio vidéo (`index.html`)

```mermaid
flowchart TD
  CAM["Caméra + micro<br/>getUserMedia"] --> FILT{"Filtre visuel<br/>choisi ?"}
  FILT -->|"oui"| CV["Canvas 2D, ctx.filter<br/>captureStream(30)"]
  FILT -->|"non"| MR["MediaRecorder"]
  CV --> MR
  MR --> CLIPS[("IndexedDB videogab-db<br/>magasin clips")]
  CLIPS --> ED["Monter & Exporter<br/>découpe début/fin, filtre"]
  ED -->|"rush complet sans filtre"| DL["Téléchargement .webm<br/>sans perte"]
  ED -->|"découpe ou filtre"| RE["Ré-enregistrement<br/>en temps réel"]
  RE --> DL
  ED --> DRAFT["Brouillon RS<br/>titre, légende, hashtags"]
  CLIPS --> DRAFT
  DRAFT --> MODE{"Membre connecté ?"}
  MODE -->|"non"| LOCAL[("IndexedDB videogab-db<br/>magasin posts<br/>RS locaux simulés")]
  MODE -->|"oui"| UP["Envoi dans family-videos<br/>uid/horodatage-aléa.ext"]
  UP --> POSTS[("family_posts<br/>RS Familial ou RS personnel")]
  POSTS --> FEED["Fil en ligne<br/>URLs signées, j'aime, commentaires"]
```

### 5.3 Flux Studio musique (`musique.html`)

```mermaid
flowchart TD
  PROJ["Projet musical<br/>titre, BPM 30–240, mesure, décompte"] --> MET["Métronome Web Audio<br/>décompte puis temps accentué<br/>sortie casque uniquement"]
  GUIDE["Parties déjà faites<br/>jouées en guide"] --> MET
  MET --> REC["Enregistrer une partie<br/>flux brut caméra + micro<br/>1 Mbit/s vidéo, 128 kbit/s audio"]
  IMP["Importer une vidéo"] --> TAKE
  REC --> TAKE["Prise : leadIn = décompte + latence de sortie<br/>durée WebM corrigée"]
  TAKE --> MDB[("IndexedDB videogab-musique<br/>projects · tracks · media")]
  MDB -->|"partie suivante, 9 au maximum"| REC
  MDB --> MIX["Mixage<br/>volume, muet, solo, décalage en ms<br/>volume général, compresseur, limiteur"]
  MIX --> MOS["Mosaïque Canvas<br/>16:9 1280×720 ou 9:16 720×1280<br/>étiquettes"]
  MOS --> EXP["Export temps réel<br/>canvas.captureStream(30) + mixage<br/>débits adaptés, cible 45 Mo<br/>WebM ou MP4"]
  EXP --> DL["Télécharger la vidéo"]
  EXP --> PUB["Publier sur le RS Familial<br/>ou son RS personnel"]
  MDB --> SYNC["Sauvegarder le projet en ligne"]
  SYNC --> MP[("music_projects · music_tracks")]
  SYNC --> MF[("family-videos<br/>uid/musique/projet/partie-prise.ext")]
  MP --> LOAD["Reprendre le projet<br/>depuis un autre appareil"]
  MF --> LOAD
  LOAD --> MDB
```

Points techniques du Studio musique :

- **Calage** : chaque prise garde une avance `leadIn` égale au temps écoulé entre le début réel de l'enregistrement et le départ commun, plus la latence de sortie audio du navigateur (`outputLatency + baseLatency`, plafonnée à 0,25 s). Un décalage fin en millisecondes (de −60 000 à +60 000) permet de corriger à la main.
- **Son** : le son de chaque partie est décodé (`decodeAudioData`) et joué sur l'horloge audio quand la partie dure au plus 480 s ; au-delà, ou si le décodage échoue, le son vient directement de l'élément vidéo.
- **Métronome** : clics en onde carrée planifiés 0,15 s à l'avance ; premier temps de la mesure accentué (1 600 Hz), troisième temps accentué en 6/8 (1 200 Hz), autres temps à 950 Hz. Il est branché directement sur la sortie audio, jamais sur le bus de mixage.
- **Mosaïque** : disposition automatique selon le nombre de parties (par exemple 3 parties en 16:9 : deux cases puis une ; 9 parties : grille 3 × 3), image recadrée pour remplir chaque case.
- **Débits d'export** : audio 160 kbit/s (128 kbit/s si le morceau est long), vidéo entre 450 kbit/s et 2,5 Mbit/s, calculés pour viser moins de 45 Mo avec 8 % de marge.

## 6. Sécurité, quotas et limites connues

### Sécurité

- **Code familial** : stocké uniquement côté serveur dans `public.private_config`. Dans le dépôt public, `supabase/schema.sql` contient seulement le texte `'REMPLACER_PAR_CODE_FAMILLE'`. La table n'a aucune règle de lecture et ses droits sont retirés à `anon` et `authenticated`.
- **Vérification côté serveur** : `join_family` refuse un code vide, faux, ou égal au texte de remplacement. Le prénom doit faire de 2 à 30 caractères.
- **RLS** : toutes les tables applicatives ont la sécurité au niveau des lignes. Lecture réservée aux membres (`is_family_member()`) ; chacun ne modifie ou ne supprime que ses propres publications, j'aime, commentaires et projets musique.
- **Storage privé** : le bucket `family-videos` n'est pas public. Un membre ne peut déposer ou supprimer que dans son dossier `<uid>/`. Les vidéos sont lues par URL signée.
- **Clé côté navigateur** : le site n'embarque que la clé publique « publishable » de Supabase, prévue pour être visible ; la protection repose sur RLS.
- **Dépôt public** : aucun secret ni code familial réel n'y figure (vérifié sur les fichiers et sur tout l'historique).

### Quotas

| Élément | Limite |
| --- | --- |
| Fichier vidéo en ligne | 50 Mo (52 428 800 octets), types `video/webm`, `video/mp4`, `video/quicktime` |
| Stockage Supabase (forfait Free) | 1 Go pour toute la famille, partagé entre publications et projets musique |
| Base PostgreSQL (forfait Free) | 500 Mo |
| Trafic sortant (forfait Free) | 5 Go par mois |
| Parties par projet musique | 9 |
| Export musique | débits calculés pour viser moins de 45 Mo |

### Limites connues

- **Casque conseillé** : le métronome et les parties guides ne sont pas mélangés à la prise, mais sans casque le micro les capterait depuis les haut-parleurs. Un casque filaire donne le calage le plus régulier, car la latence d'un casque Bluetooth peut varier.
- **Export en temps réel** : l'export d'une mosaïque (et l'export d'un extrait découpé ou filtré) dure aussi longtemps que la vidéo ; l'onglet doit rester ouvert et visible.
- **Pas de mise à jour instantanée** : le site n'utilise pas Supabase Realtime ; les nouvelles publications des autres membres apparaissent après un clic sur « Actualiser ».
- **Données locales par appareil** : les rushs, les RS simulés et les projets musique non sauvegardés restent dans le navigateur de chaque appareil.
- **Caméra** : elle exige HTTPS ou `http://localhost`.
- **Sauvegarde en ligne des projets musique** : elle nécessite que `supabase/musique.sql` ait été exécuté ; sinon le Studio musique signale que les tables sont absentes et continue en local.
- **Relance de `schema.sql`** : sans remplacer `'REMPLACER_PAR_CODE_FAMILLE'`, une nouvelle exécution remettrait le code familial à ce texte de remplacement.
