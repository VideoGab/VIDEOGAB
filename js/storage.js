(function () {
'use strict';
const VG = (window.VideoGab = window.VideoGab || {});
// Persistance locale VIDEOGAB (IndexedDB)
const DB_NAME = 'videogab-db';
const DB_VERSION = 2;
let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) { reject(new Error('IndexedDB non disponible dans ce navigateur.')); return; }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('clips')) db.createObjectStore('clips', { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
      if (!db.objectStoreNames.contains('posts')) db.createObjectStore('posts', { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
      // v2 : index auteur / fil (les anciennes données restent lisibles, champs complétés à la lecture)
      const t = req.transaction;
      const clips = t.objectStore('clips'), posts = t.objectStore('posts');
      if (!clips.indexNames.contains('authorId')) clips.createIndex('authorId', 'authorId');
      if (!posts.indexNames.contains('feed')) posts.createIndex('feed', 'feed');
      if (!posts.indexNames.contains('authorId')) posts.createIndex('authorId', 'authorId');
    };
    req.onblocked = () => console.warn('[VIDEOGAB] Mise à jour de la base bloquée : fermez les autres onglets VIDEOGAB.');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbPromise = null; reject(req.error || new Error("Impossible d'ouvrir la base locale.")); };
  });
  return dbPromise;
}

async function tx(store, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    const r = fn(s);
    if (r) r.onsuccess = () => { result = r.result; };
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error || new Error('Erreur IndexedDB'));
    t.onabort = () => reject(t.error || new Error('Transaction annulée (quota dépassé ?)'));
  });
}

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

const saveClip = (clip) => tx('clips', 'readwrite', (s) => s.put(clip));
const getClip = async (id) => normClip(await tx('clips', 'readonly', (s) => s.get(id)));
const deleteClip = (id) => { revokeURL(id); return tx('clips', 'readwrite', (s) => s.delete(id)); };
async function listClips() {
  const all = (await tx('clips', 'readonly', (s) => s.getAll())) || [];
  return all.map(normClip).sort((a, b) => b.createdAt - a.createdAt);
}

const savePost = (post) => tx('posts', 'readwrite', (s) => s.put(post));
const getPost = async (id) => normPost(await tx('posts', 'readonly', (s) => s.get(id)));
const deletePost = (id) => tx('posts', 'readwrite', (s) => s.delete(id));
async function listPosts() {
  const all = (await tx('posts', 'readonly', (s) => s.getAll())) || [];
  return all.map(normPost).sort((a, b) => b.createdAt - a.createdAt);
}

// Cache des URLs objets : une URL par clip, révoquée à la suppression
const urls = new Map();
function clipURL(clip) {
  if (!clip || !clip.blob) return '';
  if (!urls.has(clip.id)) urls.set(clip.id, URL.createObjectURL(clip.blob));
  return urls.get(clip.id);
}
function revokeURL(id) {
  const u = urls.get(id);
  if (u) { URL.revokeObjectURL(u); urls.delete(id); }
}
window.addEventListener('pagehide', () => { for (const id of [...urls.keys()]) revokeURL(id); });

// Utilitaires d'affichage
function fmtTime(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(sec / 60), s = sec % 60;
  return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
}
function fmtSize(b) {
  if (!b) return '0 o';
  const u = ['o', 'Ko', 'Mo', 'Go']; let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return b.toFixed(i ? 1 : 0) + ' ' + u[i];
}
const fmtDate = (t) => new Date(t).toLocaleString('fr-FR');
const escapeHTML = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Utilisateurs (profils locaux)
const USERS = [
  { id: 'mathieu', name: 'Mathieu', handle: '@mathieu', initials: 'M', color: '#3b82f6' },
  { id: 'gabriel', name: 'Gabriel', handle: '@gabriel', initials: 'Ga', color: '#10b981' },
  { id: 'gautier', name: 'Gautier', handle: '@gautier', initials: 'Gu', color: '#f59e0b' },
];
const DEFAULT_USER = 'gabriel';
const getUser = (id) => USERS.find((u) => u.id === id) || null;
const USER_KEY = 'videogab-active-user';
function getActiveUser() {
  let id = DEFAULT_USER;
  try { id = localStorage.getItem(USER_KEY) || DEFAULT_USER; } catch (e) { /* stockage indisponible */ }
  return getUser(id) || getUser(DEFAULT_USER);
}
function setActiveUser(id) {
  if (!getUser(id)) return;
  try { localStorage.setItem(USER_KEY, id); } catch (e) { /* ignoré */ }
  window.dispatchEvent(new CustomEvent('videogab:user', { detail: getUser(id) }));
}
const FEEDS = ['famille', 'mathieu', 'gabriel', 'gautier'];
const feedLabel = (f) => (f === 'famille' ? 'RS Familial' : 'RS de ' + ((getUser(f) || {}).name || f));
function normClip(c) { if (c && !c.authorId) c.authorId = DEFAULT_USER; return c; }
function normPost(p) {
  if (!p) return p;
  if (!p.authorId) p.authorId = DEFAULT_USER;
  if (!FEEDS.includes(p.feed)) p.feed = p.authorId;
  if (!Array.isArray(p.likes)) p.likes = [];
  if (!Array.isArray(p.comments)) p.comments = [];
  if (!p.groupId) p.groupId = p.id;
  return p;
}

const FILTERS = [
  { id: 'normal', label: 'Normal', css: 'none' },
  { id: 'bw', label: 'Noir & blanc', css: 'grayscale(1)' },
  { id: 'sepia', label: 'Sépia', css: 'sepia(0.85)' },
  { id: 'cinema', label: 'Cinéma / Contraste', css: 'contrast(1.25) saturate(1.15) brightness(0.95)' },
  { id: 'warm', label: 'Chaud', css: 'sepia(0.25) saturate(1.28) brightness(1.04)' },
  { id: 'cool', label: 'Froid', css: 'hue-rotate(-15deg) saturate(0.82) contrast(1.08) brightness(1.04)' },
];
const filterCss = (id) => (FILTERS.find((f) => f.id === id) || FILTERS[0]).css;

Object.assign(VG, { USERS, getUser, getActiveUser, setActiveUser, FEEDS, feedLabel, FILTERS, filterCss, uid, saveClip, getClip, deleteClip, listClips, savePost, getPost, deletePost, listPosts, clipURL, revokeURL, fmtTime, fmtSize, fmtDate, escapeHTML });
})();
