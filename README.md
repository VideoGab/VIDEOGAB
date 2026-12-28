# VIDEOGAB

🔗 **Site en ligne (GitHub Pages)** : https://videogab.github.io/VIDEOGAB/

Site-outil vidéo (HTML/CSS/JS pur, sans build ni dépendance) pour **filmer**, **monter/exporter** et **publier sur un réseau social simulé**.

## Fonctions
- **Filmer** : caméra/micro au choix, enregistrement `MediaRecorder` avec pause/reprise et chrono, rushs sauvegardés automatiquement.
- **Monter & Exporter** : découpe début/fin, lecture de l'extrait, export `.webm` (direct sans perte si rush complet, sinon ré-enregistrement en temps réel de l'extrait).
- **RS simulé** : brouillon (titre, légende, hashtags), aperçu, fil local modifiable.

> ⚠️ Le réseau social est **100 % simulé en local** : rien n'est publié sur Internet. Toutes les données restent dans le navigateur (IndexedDB `videogab-db`).

## Nouveautés v0.7
- **🎵 Studio musique** (`musique.html`, lien « Musique » dans l'en-tête) : vidéos musicales en mosaïque.
- Projet avec titre, tempo (BPM), mesure (2/4, 3/4, 4/4, 6/8) et décompte.
- Métronome Web Audio précis, premier temps accentué. Il n'est jamais enregistré : **utilisez un casque ou des écouteurs**.
- Enregistrement partie par partie (guitare, chant, piano…), avec les parties précédentes en guide ; reprise, suppression et import d'une vidéo.
- Calage automatique sur le départ commun, décalage fin en millisecondes, mixage (volume, muet, solo, volume général, compresseur/limiteur).
- Mosaïque automatique jusqu'à 9 parties, en 16:9 ou 9:16, étiquettes et ordre modifiables, export en une seule vidéo WebM ou MP4.
- Sauvegarde locale dans une base IndexedDB séparée (`videogab-musique`).
- Une fois connecté sur le site principal : publication de l'export sur le RS Familial ou son RS personnel, et sauvegarde en ligne des projets après exécution de `supabase/musique.sql`.

## Nouveautés v0.6
- **☁️ Synchro Famille (en ligne)** via Supabase : connexion par email/mot de passe, ou « Rejoindre la famille » avec le code familial (prénom + couleur de pastille). Les cousins, oncles… peuvent rejoindre : un bouton « RS de [Prénom] » apparaît automatiquement pour chaque membre.
- Une fois connecté : **🏠 RS Familial (en ligne)** + un RS personnel en ligne par membre. Le brouillon publie directement en ligne (vidéo envoyée dans un stockage privé, 50 Mo max), visible sur tous les PC et téléphones de la famille. J'aime, commentaires, partage vers le RS Familial et suppression restent disponibles.
- Hors connexion (ou hors ligne), les RS simulés locaux de Mathieu, Gabriel et Gautier fonctionnent comme avant.
- En-tête corrigé pour les écrans ~1024 px et mobiles.
- Base de données : `supabase/schema.sql` (à exécuter dans l'éditeur SQL Supabase ; le code familial réel n'est **jamais** stocké dans le dépôt, seulement le texte `REMPLACER_PAR_CODE_FAMILLE`).

## Nouveautés v0.5
- **3 profils** : Mathieu, Gabriel et Gautier (sélecteur dans l'en-tête, mémorisé dans le navigateur). Chaque rush est rattaché à son auteur ; case « Voir aussi les rushs des autres ».
- **4 réseaux simulés** : RS de Mathieu, RS de Gabriel, RS de Gautier et **RS Familial commun**. Publication dans son RS perso, dans le RS Familial ou les deux ; bouton « Partager sur le RS Familial » ; ❤️ J'aime et commentaires signés par le profil actif.
- Les données restent **locales à chaque navigateur** : sur GitHub Pages, chaque appareil a ses propres rushs et publications (pas de synchronisation entre ordinateurs).

## Nouveautés v0.4
- **Compte à rebours 3-2-1** avant l'enregistrement (case à cocher, activée par défaut).
- **Vu-mètre micro** en direct sous l'aperçu (« Sans micro » si la webcam n'a pas de micro).
- **Filtres visuels** (Normal, Noir & blanc, Sépia, Cinéma / Contraste, Chaud, Froid) : visibles en direct, gravés dans le rush enregistré et appliqués à l'export dans Monter & Exporter.

## Structure
```
index.html        Interface (3 onglets)
styles.css        Thème studio sombre, responsive
js/app.js         Point d'entrée, onglets et coordination
js/storage.js     Persistance IndexedDB (clips, posts)
js/recorder.js    Capture caméra/micro + MediaRecorder
js/editor.js      Découpe et export .webm
js/social.js      Réseau social simulé local
js/cloud.js       Synchro famille Supabase
musique.html      Studio musique (mosaïque)
musique.css       Styles du Studio musique
js/musique-moteur.js  Audio, métronome, mosaïque, stockage du Studio musique
js/musique.js     Interface du Studio musique
supabase/schema.sql   Schéma Supabase du RS Familial
supabase/musique.sql  Schéma Supabase des projets musique
```

## Documentation & scripts
- [Rapport d'architecture du projet (v0.7)](docs/RAPPORT_PROJET.md) : ressources, langages, dépendances, inventaire des fichiers, flux techniques, sécurité et quotas.
- [Guide des scripts Supabase](supabase/README.md) : inventaire, ordre d'exécution et rappel de sécurité.
- [`supabase/schema.sql`](supabase/schema.sql) : schéma Supabase v0.6 du RS Familial en ligne.
- [`supabase/musique.sql`](supabase/musique.sql) : schéma Supabase v0.7 des projets du Studio musique (à exécuter après `schema.sql`).
- [`lancer.py`](lancer.py) : serveur local de test (port 8080, sans cache).

## Lancer en local
Recommandé (surtout sous Windows) : depuis le dossier du projet
```bash
python lancer.py
```
puis ouvrir **http://localhost:8080/**. Ce serveur sert les `.js` avec le bon type, désactive le cache et utilise le port 8080 pour éviter un ancien serveur resté ouvert sur 8000 (`python lancer.py 8090` pour un autre port).

Alternative : `python -m http.server 8080`, puis http://localhost:8080/.

Le badge à côté du titre doit afficher **v0.7 · Prêt** (vert). S'il reste sur « JS non chargé », c'est une ancienne version ou un ancien serveur : fermez les terminaux Python ouverts, relancez et faites **Ctrl+F5**.

## GitHub Pages
Settings → Pages → branche `main`, dossier `/ (root)`. Le site est servi en HTTPS, la caméra fonctionne.

## Dépannage
- Scripts classiques (`defer`, espace de noms `window.VideoGab`) : le site fonctionne même si le serveur sert les `.js` en `text/plain` (cas fréquent de `python -m http.server` sous Windows), et depuis un sous-dossier (ex. `/VIDEOGAB_p-main/`).
- Après une mise à jour, faites un rechargement forcé (**Ctrl+F5**, ou Cmd+Maj+R sur Mac).
- La caméra exige `https://` ou `http://localhost` (pas une IP du réseau local en http).
