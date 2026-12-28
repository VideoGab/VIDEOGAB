(function () {
'use strict';
const VG = (window.VideoGab = window.VideoGab || {});
// Studio musique : stockage local, moteur audio, métronome, mosaïque, sauvegarde en ligne

const MAX_TRACKS = 9;
const METERS = { '2/4': 2, '3/4': 3, '4/4': 4, '6/8': 6 };
const FORMATS = { '16:9': [1280, 720], '9:16': [720, 1280] };
const MAX_FILE = 50 * 1024 * 1024;
// Débits : prises légères, export calibré pour rester sous 45 Mo (marge sous la limite de 50 Mo en ligne)
const REC_VIDEO_BPS = 1000000;
const REC_AUDIO_BPS = 128000;
const EXPORT_TARGET = 45 * 1024 * 1024;
const EXPORT_AUDIO_BPS = 160000;      // bonne qualité audio
const EXPORT_AUDIO_MIN_BPS = 128000;  // si le morceau est long
const EXPORT_VIDEO_FLOOR = 450000;    // plancher de qualité vidéo
const EXPORT_VIDEO_CEIL = 2500000;
// Choisit les débits d'export selon la durée du morceau.
function exportBitrates(seconds) {
  const dur = Math.max(1, seconds || 0);
  // 8 % de marge : MediaRecorder dépasse parfois la consigne, et le conteneur ajoute un peu
  const budget = (EXPORT_TARGET * 8 * 0.92) / dur;
  let audio = EXPORT_AUDIO_BPS;
  if (budget - audio < EXPORT_VIDEO_FLOOR) audio = EXPORT_AUDIO_MIN_BPS;
  const video = Math.round(clamp(budget - audio, EXPORT_VIDEO_FLOOR, EXPORT_VIDEO_CEIL));
  return { video, audio, floored: budget - audio < EXPORT_VIDEO_FLOOR };
}

function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
}
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const num = (v, d) => (Number.isFinite(+v) && v !== '' && v != null ? +v : d);
const baseMime = (t) => String(t || 'video/webm').split(';')[0].trim().toLowerCase() || 'video/webm';
const extFor = (m) => (m === 'video/mp4' ? 'mp4' : m === 'video/quicktime' ? 'mov' : 'webm');

function newProject(title) {
  return normalizeProject({ id: uuid(), title: title || 'Mon morceau', createdAt: Date.now() });
}
function normalizeProject(p) {
  return {
    id: p.id || uuid(),
    title: String(p.title || 'Mon morceau').slice(0, 80),
    bpm: Math.round(clamp(num(p.bpm, 100), 30, 240)),
    meter: METERS[p.meter] ? p.meter : '4/4',
    countIn: Math.round(clamp(num(p.countIn, 1), 0, 4)),
    format: FORMATS[p.format] ? p.format : '16:9',
    labels: p.labels !== false,
    master: clamp(num(p.master, 0.9), 0, 1.5),
    metroVolume: clamp(num(p.metroVolume, 0.7), 0, 1),
    metroDuring: p.metroDuring !== false,
    cloudOwner: p.cloudOwner || null,
    createdAt: num(p.createdAt, Date.now()),
    updatedAt: num(p.updatedAt, Date.now()),
  };
}
function normalizeTrack(t) {
  return {
    id: t.id || uuid(),
    projectId: t.projectId,
    name: String(t.name || 'Partie').slice(0, 40),
    order: num(t.order, 0),
    mediaId: t.mediaId || uuid(),
    mimeType: baseMime(t.mimeType),
    size: num(t.size, 0),
    duration: Math.max(0, num(t.duration, 0)),
    leadIn: Math.max(0, num(t.leadIn, 0)),
    offsetMs: Math.round(clamp(num(t.offsetMs, 0), -60000, 60000)),
    volume: clamp(num(t.volume, 1), 0, 1.5),
    muted: !!t.muted,
    solo: !!t.solo,
    source: t.source === 'import' ? 'import' : 'record',
    cloudPath: t.cloudPath || null,
    createdAt: num(t.createdAt, Date.now()),
  };
}
// Position dans le fichier de la prise correspondant à un instant de la timeline
const mediaTimeAt = (t, time) => time + t.leadIn - t.offsetMs / 1000;
const trackEnd = (t) => t.duration - t.leadIn + t.offsetMs / 1000;
const projectDuration = (tracks) => tracks.reduce((m, t) => Math.max(m, trackEnd(t)), 0);

/* ---------------- IndexedDB ---------------- */
const DB_NAME = 'videogab-musique';
let dbp = null;
function openDB() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) { reject(new Error('IndexedDB non disponible dans ce navigateur.')); return; }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('tracks')) db.createObjectStore('tracks', { keyPath: 'id' }).createIndex('projectId', 'projectId');
      if (!db.objectStoreNames.contains('media')) db.createObjectStore('media', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbp = null; reject(req.error || new Error('Impossible d’ouvrir la base locale.')); };
  });
  return dbp;
}
async function tx(stores, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    let out;
    const r = fn(t);
    if (r && 'onsuccess' in r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error || new Error('Erreur IndexedDB'));
    t.onabort = () => reject(t.error || new Error('Enregistrement local annulé (espace disque insuffisant ?)'));
  });
}
const store = {
  async listProjects() { return ((await tx('projects', 'readonly', (t) => t.objectStore('projects').getAll())) || []).map(normalizeProject).sort((a, b) => b.updatedAt - a.updatedAt); },
  saveProject: (p) => tx('projects', 'readwrite', (t) => t.objectStore('projects').put(normalizeProject(p))),
  async listTracks(projectId) {
    const all = (await tx('tracks', 'readonly', (t) => t.objectStore('tracks').index('projectId').getAll(projectId))) || [];
    return all.map(normalizeTrack).sort((a, b) => a.order - b.order);
  },
  saveTrack: (tr) => tx('tracks', 'readwrite', (t) => t.objectStore('tracks').put(normalizeTrack(tr))),
  saveTracks: (list) => tx('tracks', 'readwrite', (t) => { const s = t.objectStore('tracks'); list.forEach((tr) => s.put(normalizeTrack(tr))); }),
  putMedia: (id, blob) => tx('media', 'readwrite', (t) => t.objectStore('media').put({ id, blob })),
  async getMedia(id) { const r = await tx('media', 'readonly', (t) => t.objectStore('media').get(id)); return r ? r.blob : null; },
  deleteMedia: (id) => tx('media', 'readwrite', (t) => t.objectStore('media').delete(id)),
  deleteTrack: (tr) => tx(['tracks', 'media'], 'readwrite', (t) => { t.objectStore('tracks').delete(tr.id); t.objectStore('media').delete(tr.mediaId); }),
  async deleteProject(id) {
    const list = await store.listTracks(id);
    await tx(['projects', 'tracks', 'media'], 'readwrite', (t) => {
      t.objectStore('projects').delete(id);
      list.forEach((tr) => { t.objectStore('tracks').delete(tr.id); t.objectStore('media').delete(tr.mediaId); });
    });
  },
};

/* ---------------- WebM : durée manquante ---------------- */
function vintLen(b) { for (let i = 0; i < 8; i++) if (b & (0x80 >> i)) return i + 1; return 0; }
function readEl(u8, pos) {
  const idLen = vintLen(u8[pos]);
  if (!idLen || idLen > 4) return null;
  let id = 0; for (let i = 0; i < idLen; i++) id = id * 256 + u8[pos + i];
  const sp = pos + idLen, sLen = vintLen(u8[sp]);
  if (!sLen) return null;
  let size = u8[sp] & (0xff >> sLen), unknown = size === (0xff >> sLen);
  for (let i = 1; i < sLen; i++) { size = size * 256 + u8[sp + i]; if (u8[sp + i] !== 0xff) unknown = false; }
  return { id, pos, idLen, sLen, size, unknown, data: sp + sLen, end: sp + sLen + size };
}
function writeSize(size, minLen) {
  let len = minLen || 1;
  while (size >= Math.pow(2, 7 * len) - 1) len++;
  const out = new Uint8Array(len);
  let v = size;
  for (let i = len - 1; i >= 0; i--) { out[i] = v % 256; v = Math.floor(v / 256); }
  out[0] |= 0x80 >> (len - 1);
  return out;
}
// Inscrit la durée dans l'en-tête d'un WebM produit par MediaRecorder (sinon duration = Infinity)
async function fixWebmDuration(blob, seconds) {
  if (!blob || baseMime(blob.type) !== 'video/webm' || !(seconds > 0)) return blob;
  try {
    const head = new Uint8Array(await blob.slice(0, 65536).arrayBuffer());
    const ebml = readEl(head, 0);
    if (!ebml || ebml.id !== 0x1A45DFA3) return blob;
    const seg = readEl(head, ebml.end);
    if (!seg || seg.id !== 0x18538067) return blob;
    let pos = seg.data, info = null;
    while (pos < head.length - 12) {
      const el = readEl(head, pos);
      if (!el || el.unknown) return blob;
      if (el.id === 0x114D9B74 || el.id === 0x1C53BB6B) return blob; // index présents : on ne décale rien
      if (el.id === 0x1549A966) { info = el; break; }
      if (el.id === 0x1F43B675) return blob;
      pos = el.end;
    }
    if (!info || info.end > head.length) return blob;
    let scale = 1000000, dur = null;
    for (let p = info.data; p < info.end;) {
      const c = readEl(head, p);
      if (!c) return blob;
      if (c.id === 0x2AD7B1) { scale = 0; for (let i = c.data; i < c.end; i++) scale = scale * 256 + head[i]; }
      if (c.id === 0x4489) dur = c;
      p = c.end;
    }
    if (dur) return blob; // durée déjà présente
    if (!seg.unknown) return blob; // segment de taille connue : on ne modifie pas la longueur
    const value = (seconds * 1e9) / (scale || 1000000);
    const d = new Uint8Array(11);
    d.set([0x44, 0x89, 0x88]);
    new DataView(d.buffer).setFloat64(3, value);
    const body = head.slice(info.data, info.end);
    return new Blob([head.slice(0, info.pos + info.idLen), writeSize(body.length + d.length, info.sLen), body, d, blob.slice(info.end)], { type: 'video/webm' });
  } catch (e) { console.warn('[VIDEOGAB musique] Durée WebM :', e); return blob; }
}

function waitEvent(el, name, ms) {
  return new Promise((resolve) => {
    let to;
    const done = (ok) => { clearTimeout(to); el.removeEventListener(name, h); el.removeEventListener('error', e); resolve(ok); };
    const h = () => done(true), e = () => done(false);
    el.addEventListener(name, h); el.addEventListener('error', e);
    to = setTimeout(() => done(false), ms);
  });
}
async function resolveDuration(video, fallback) {
  if (isFinite(video.duration) && video.duration > 0) return video.duration;
  const d = await new Promise((resolve) => {
    let to;
    const check = () => { if (isFinite(video.duration) && video.duration > 0) finish(video.duration); };
    const finish = (v) => { clearTimeout(to); video.removeEventListener('durationchange', check); video.removeEventListener('timeupdate', check); resolve(v); };
    video.addEventListener('durationchange', check); video.addEventListener('timeupdate', check);
    to = setTimeout(() => finish(0), 4000);
    video.currentTime = 1e7;
  });
  await seekTo(video, 0);
  return d || fallback || 0;
}
async function seekTo(video, t) {
  t = Math.max(0, t);
  if (Math.abs(video.currentTime - t) < 0.005 && !video.seeking) return;
  const p = waitEvent(video, 'seeked', 1500);
  try { video.currentTime = t; } catch (e) { return; }
  await p;
}

/* ---------------- Mosaïque ---------------- */
function layout(n, format) {
  if (n <= 0) return [];
  const portrait = format === '9:16';
  // Nombre de cases par rangée
  const L = { 1: [1], 2: [2], 3: [2, 1], 4: [2, 2], 5: [3, 2], 6: [3, 3], 7: [3, 2, 2], 8: [3, 3, 2], 9: [3, 3, 3] };
  const P = { 1: [1], 2: [1, 1], 3: [1, 1, 1], 4: [2, 2], 5: [1, 2, 2], 6: [2, 2, 2], 7: [1, 2, 2, 2], 8: [2, 2, 2, 2], 9: [3, 3, 3] };
  const rows = (portrait ? P : L)[Math.min(n, 9)];
  const cells = [];
  rows.forEach((count, r) => {
    for (let c = 0; c < count; c++) cells.push({ x: c / count, y: r / rows.length, w: 1 / count, h: 1 / rows.length });
  });
  return cells;
}

function drawMosaic(canvas, tracks, media, project) {
  const g = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  g.fillStyle = '#07080b'; g.fillRect(0, 0, W, H);
  if (!tracks.length) {
    g.fillStyle = '#9aa3b2'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '600 ' + Math.round(Math.min(W, H) / 18) + 'px system-ui, sans-serif';
    g.fillText('Enregistrez une première partie', W / 2, H / 2);
    return;
  }
  const gap = tracks.length > 1 ? Math.max(2, Math.round(Math.min(W, H) / 240)) : 0;
  layout(tracks.length, project.format).forEach((c, i) => {
    const t = tracks[i], m = media.get(t.id);
    const x = Math.round(c.x * W) + gap, y = Math.round(c.y * H) + gap;
    const w = Math.round(c.w * W) - 2 * gap, h = Math.round(c.h * H) - 2 * gap;
    g.save();
    g.beginPath(); g.rect(x, y, w, h); g.clip();
    g.fillStyle = '#151821'; g.fillRect(x, y, w, h);
    const v = m && m.video;
    if (v && v.readyState >= 2 && v.videoWidth) {
      const s = Math.max(w / v.videoWidth, h / v.videoHeight);
      const sw = w / s, sh = h / s;
      g.drawImage(v, (v.videoWidth - sw) / 2, (v.videoHeight - sh) / 2, sw, sh, x, y, w, h);
    }
    if (project.labels) {
      const fs = Math.round(clamp(Math.min(w, h) / 11, 14, 34));
      g.font = '600 ' + fs + 'px system-ui, sans-serif';
      g.textAlign = 'left'; g.textBaseline = 'middle';
      const pad = Math.round(fs * 0.5);
      let label = t.name;
      while (label.length > 1 && g.measureText(label).width > w - pad * 4) label = label.slice(0, -2) + '…';
      const tw = g.measureText(label).width;
      const bx = x + pad, by = y + h - pad - fs * 1.6;
      g.fillStyle = 'rgba(0,0,0,.62)';
      g.fillRect(bx, by, tw + pad * 2, fs * 1.6);
      g.fillStyle = '#fff';
      g.fillText(label, bx + pad, by + fs * 0.82);
    }
    g.restore();
  });
}

/* ---------------- Moteur audio ---------------- */
function createEngine(holder) {
  let ctx = null, bus, comp, limiter, master, metroGain, exportDest = null;
  const media = new Map(); // trackId -> { video, url, buffer, gain, elSrc, mediaId, src }
  let tracks = [], project = newProject();
  let playing = false, anchor = 0, startPos = 0, pos = 0, exclude = null, mode = 'preview';
  let metro = null;
  const listeners = { end: null };

  function ensure() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error('Web Audio n’est pas pris en charge par ce navigateur.');
    ctx = new AC({ latencyHint: 'interactive' });
    bus = ctx.createGain();
    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 12; comp.ratio.value = 3; comp.attack.value = 0.012; comp.release.value = 0.25;
    limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -4; limiter.knee.value = 0; limiter.ratio.value = 20; limiter.attack.value = 0.002; limiter.release.value = 0.12;
    master = ctx.createGain();
    master.gain.value = project.master;
    bus.connect(comp); comp.connect(master); master.connect(limiter); limiter.connect(ctx.destination);
    metroGain = ctx.createGain();
    metroGain.gain.value = project.metroVolume;
    metroGain.connect(ctx.destination); // sortie casque uniquement, jamais vers le mixage
    media.forEach((m) => attachGain(m));
    return ctx;
  }
  async function resume() {
    ensure();
    if (ctx.state !== 'running') { try { await ctx.resume(); } catch (e) { /* ignoré */ } }
    return ctx;
  }
  function attachGain(m) {
    if (m.gain || !ctx) return;
    m.gain = ctx.createGain();
    m.gain.connect(bus);
    if (m.useElement) {
      try { m.elSrc = ctx.createMediaElementSource(m.video); m.elSrc.connect(m.gain); m.video.muted = false; }
      catch (e) { m.useElement = false; }
    }
    applyMix();
  }

  async function loadMedia(t, blob) {
    dropMedia(t.id);
    const video = document.createElement('video');
    video.muted = true; video.playsInline = true; video.preload = 'auto';
    const url = URL.createObjectURL(blob);
    video.src = url;
    holder.appendChild(video);
    const m = { video, url, buffer: null, gain: null, elSrc: null, mediaId: t.mediaId, src: null, useElement: false, hasAudio: false };
    media.set(t.id, m);
    const ok = video.readyState >= 1 || await waitEvent(video, 'loadedmetadata', 10000);
    if (!ok) { dropMedia(t.id); throw new Error('Vidéo illisible par ce navigateur.'); }
    const d = await resolveDuration(video, t.duration);
    if (d > 0) t.duration = d;
    if (video.readyState < 2) await waitEvent(video, 'loadeddata', 3000);
    ensure();
    // Décodage du son pour un calage précis sur l'horloge audio
    if (t.duration <= 480) {
      try {
        const ab = await blob.arrayBuffer();
        m.buffer = await new Promise((res, rej) => { const p = ctx.decodeAudioData(ab, res, rej); if (p && p.catch) p.catch(rej); });
        m.hasAudio = !!m.buffer;
      } catch (e) { m.buffer = null; }
    }
    if (!m.buffer) {
      // Repli : lecture du son directement depuis l'élément vidéo
      m.useElement = true;
      m.hasAudio = t.duration > 480;
    }
    if (media.get(t.id) !== m) return m;
    attachGain(m);
    return m;
  }
  function dropMedia(id) {
    const m = media.get(id); if (!m) return;
    stopSrc(m);
    try { if (m.gain) m.gain.disconnect(); if (m.elSrc) m.elSrc.disconnect(); } catch (e) { /* ignoré */ }
    m.video.pause(); m.video.removeAttribute('src'); m.video.load(); m.video.remove();
    URL.revokeObjectURL(m.url);
    media.delete(id);
  }
  function clearMedia() { [...media.keys()].forEach(dropMedia); }
  function stopSrc(m) { if (m.src) { try { m.src.stop(); } catch (e) { /* ignoré */ } m.src.disconnect(); m.src = null; } }

  function setState(p, list) { project = p; tracks = list; applyMix(); }
  function audible(t) {
    if (t.muted || t.id === exclude) return false;
    const anySolo = tracks.some((x) => x.solo && x.id !== exclude);
    return !anySolo || t.solo;
  }
  function applyMix() {
    if (!ctx) return;
    master.gain.setTargetAtTime(project.master, ctx.currentTime, 0.015);
    metroGain.gain.setTargetAtTime(project.metroVolume, ctx.currentTime, 0.015);
    tracks.forEach((t) => {
      const m = media.get(t.id);
      if (m && m.gain) m.gain.gain.setTargetAtTime(audible(t) ? t.volume : 0, ctx.currentTime, 0.015);
    });
  }

  function now() { return playing ? startPos + (ctx.currentTime - anchor) : pos; }

  function schedule(m, t) {
    stopSrc(m);
    if (!m.buffer || !m.gain) return;
    const at = mediaTimeAt(t, startPos);
    if (at >= m.buffer.duration) return;
    const src = ctx.createBufferSource();
    src.buffer = m.buffer; src.connect(m.gain);
    if (at >= 0) src.start(anchor, at); else src.start(anchor - at, 0);
    m.src = src;
  }

  async function prepare(time) {
    await Promise.all(tracks.map((t) => {
      const m = media.get(t.id); if (!m) return null;
      m.video.pause(); m.video.playbackRate = 1;
      return seekTo(m.video, clamp(mediaTimeAt(t, time), 0, Math.max(0, t.duration - 0.05)));
    }));
  }

  // Démarre la lecture synchronisée. when = instant audio auquel la timeline vaut time.
  function startAt(time, when, opts = {}) {
    ensure();
    stopPlayback(true);
    exclude = opts.exclude || null;
    mode = opts.mode || 'preview';
    startPos = time; anchor = when; playing = true;
    applyMix();
    tracks.forEach((t) => { const m = media.get(t.id); if (m && t.id !== exclude) schedule(m, t); });
  }
  async function play(time, opts = {}) {
    await resume();
    const from = time == null ? pos : time;
    await prepare(from);
    startAt(from, ctx.currentTime + 0.08, opts);
    return anchor;
  }
  function stopPlayback(silent) {
    if (playing) pos = Math.max(0, now());
    playing = false; exclude = null;
    media.forEach((m) => { stopSrc(m); m.video.pause(); m.video.playbackRate = 1; });
    if (!silent) applyMix();
  }
  function pause() { stopPlayback(false); }
  async function seek(time) {
    const was = playing && mode === 'preview';
    stopPlayback(false);
    pos = clamp(time, 0, projectDuration(tracks));
    if (was) await play(pos); else await prepare(pos);
  }
  function reschedule() {
    if (!playing || mode !== 'preview') return;
    const cur = Math.max(0, now());
    startAt(cur, ctx.currentTime + 0.03, { mode: 'preview' });
  }

  // À appeler à chaque image : recale les vidéos sur l'horloge audio
  function tick() {
    if (!playing) return;
    const time = now();
    if (mode !== 'guide' && time >= projectDuration(tracks)) {
      const end = projectDuration(tracks);
      const md = mode;
      stopPlayback(false); pos = end;
      if (listeners.end) listeners.end(md);
      return;
    }
    tracks.forEach((t) => {
      const m = media.get(t.id); if (!m) return;
      const v = m.video;
      if (mode === 'guide' && !m.useElement) return; // en guide, seul le son compte
      if (t.id === exclude) return;
      const want = mediaTimeAt(t, time);
      if (want < 0 || want >= t.duration - 0.03) {
        if (!v.paused) v.pause();
        return;
      }
      if (v.paused) {
        if (Math.abs(v.currentTime - want) > 0.05) v.currentTime = want;
        const p = v.play(); if (p && p.catch) p.catch(() => {});
        return;
      }
      if (v.seeking) return;
      const drift = v.currentTime - want;
      if (Math.abs(drift) > 0.25) { v.currentTime = want; v.playbackRate = 1; }
      else if (Math.abs(drift) > 0.03) v.playbackRate = clamp(1 - drift, 0.9, 1.1);
      else v.playbackRate = 1;
    });
  }

  /* Métronome planifié sur l'horloge audio */
  function click(when, kind) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'square';
    o.frequency.value = kind === 2 ? 1600 : kind === 1 ? 1200 : 950;
    const peak = kind === 2 ? 0.5 : kind === 1 ? 0.36 : 0.26;
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(peak, when + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
    o.connect(g); g.connect(metroGain);
    o.start(when); o.stop(when + 0.06);
    return o;
  }
  // origin = instant du premier temps de la mesure 0 ; index négatif = décompte
  function startMetronome(origin, firstIndex, opts = {}) {
    stopMetronome();
    ensure();
    const perBar = METERS[project.meter] || 4;
    const spb = 60 / project.bpm;
    const st = { origin, spb, perBar, first: firstIndex, next: firstIndex, nodes: [], opts, timer: null };
    metro = st;
    const run = () => {
      while (st.origin + st.next * st.spb < ctx.currentTime + 0.15) {
        const i = st.next++;
        const when = st.origin + i * st.spb;
        if (when < ctx.currentTime - 0.02) continue;
        const beat = ((i % perBar) + perBar) % perBar;
        const silent = i >= 0 && opts.silentAfterStart;
        if (!silent) {
          const kind = beat === 0 ? 2 : (project.meter === '6/8' && beat === 3 ? 1 : 0);
          const o = click(when, kind);
          st.nodes.push(o);
          if (st.nodes.length > 16) st.nodes.shift();
        }
      }
    };
    run();
    st.timer = setInterval(run, 25);
    return st;
  }
  function stopMetronome() {
    if (!metro) return;
    clearInterval(metro.timer);
    metro.nodes.forEach((o) => { try { o.stop(); } catch (e) { /* ignoré */ } });
    metro = null;
  }
  function beatInfo() {
    if (!metro || !ctx) return null;
    const x = (ctx.currentTime - metro.origin) / metro.spb;
    const i = Math.floor(x);
    if (i < metro.first) return null;
    return { index: i, beat: ((i % metro.perBar) + metro.perBar) % metro.perBar, bar: Math.floor(i / metro.perBar), frac: x - i, perBar: metro.perBar };
  }

  function beginExport() {
    ensure();
    stopMetronome();
    exportDest = ctx.createMediaStreamDestination();
    limiter.disconnect();
    limiter.connect(exportDest);
    return exportDest.stream.getAudioTracks()[0];
  }
  function endExport() {
    if (!exportDest) return;
    limiter.disconnect();
    limiter.connect(ctx.destination);
    exportDest.stream.getTracks().forEach((t) => t.stop());
    exportDest = null;
  }
  function outputLatency() {
    if (!ctx) return 0;
    const l = (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
    return clamp(l, 0, 0.25);
  }

  return {
    ensure, resume, loadMedia, dropMedia, clearMedia, setState, applyMix, audible,
    play, startAt, prepare, pause, seek, reschedule, tick, now,
    startMetronome, stopMetronome, beatInfo, beginExport, endExport, outputLatency,
    media, listeners,
    get ctx() { return ctx; },
    get playing() { return playing; },
    get mode() { return mode; },
    get anchor() { return anchor; },
    get startPos() { return startPos; },
    get metronomeOn() { return !!metro; },
    set pos(v) { pos = v; },
  };
}

/* ---------------- Sauvegarde en ligne ---------------- */
function isMissingSchema(e) {
  if (!e) return false;
  const code = String(e.code || '');
  const msg = String(e.message || '');
  return code === 'PGRST205' || code === '42P01' || code === 'PGRST200' || /schema cache|does not exist|Could not find the table/i.test(msg);
}
function cloudErr(e) {
  const err = new Error(VG.cloud && VG.cloud.frError ? VG.cloud.frError(e) : (e && e.message) || String(e));
  err.missing = isMissingSchema(e);
  return err;
}
const sync = {
  sb() {
    const c = VG.cloud && VG.cloud.client && VG.cloud.client();
    const st = VG.cloud && VG.cloud.state();
    if (!c || !st.isMember) throw new Error('Connectez-vous sur le site principal pour utiliser la sauvegarde en ligne.');
    return { sb: c, me: st.member.user_id };
  },
  async list() {
    const { sb } = sync.sb();
    const { data, error } = await sb.from('music_projects').select('*, music_tracks(id,size_bytes)').order('updated_at', { ascending: false }).limit(50);
    if (error) throw cloudErr(error);
    return data || [];
  },
  async save(project, tracks, getBlob, onProgress) {
    const { sb, me } = sync.sb();
    const bucket = sb.storage.from(VG.cloud.BUCKET);
    for (const t of tracks) {
      if (t.size > MAX_FILE) throw new Error('La partie « ' + t.name + ' » dépasse 50 Mo : impossible de l’envoyer en ligne.');
      if (!['video/webm', 'video/mp4', 'video/quicktime'].includes(t.mimeType)) throw new Error('Format non accepté pour « ' + t.name + ' » (webm, mp4 ou mov).');
    }
    const row = {
      id: project.id, owner_id: me, title: project.title || 'Mon morceau', bpm: project.bpm, meter: project.meter, count_in: project.countIn,
      settings: { format: project.format, labels: project.labels, master: project.master, metroVolume: project.metroVolume, metroDuring: project.metroDuring },
      updated_at: new Date().toISOString(),
    };
    const up = await sb.from('music_projects').upsert(row, { onConflict: 'id' });
    if (up.error) throw cloudErr(up.error);
    const prev = await sb.from('music_tracks').select('id,media_path').eq('project_id', project.id);
    if (prev.error) throw cloudErr(prev.error);
    const prevPaths = new Map((prev.data || []).map((r) => [r.id, r.media_path]));
    const rows = [];
    for (let i = 0; i < tracks.length; i++) {
      const t = tracks[i];
      const path = me + '/musique/' + project.id + '/' + t.id + '-' + t.mediaId + '.' + extFor(t.mimeType);
      if (prevPaths.get(t.id) !== path) {
        onProgress && onProgress('Envoi de « ' + t.name + ' » (' + (i + 1) + '/' + tracks.length + ')…');
        const blob = await getBlob(t);
        if (!blob) throw new Error('Fichier introuvable pour « ' + t.name + ' ».');
        const r = await bucket.upload(path, blob, { contentType: t.mimeType, upsert: false });
        if (r.error && !/exists|duplicate/i.test(r.error.message || '')) throw cloudErr(r.error);
      }
      rows.push({
        id: t.id, project_id: project.id, owner_id: me, name: t.name, position: i, media_id: t.mediaId, media_path: path,
        mime_type: t.mimeType, size_bytes: t.size, duration: t.duration, lead_in: t.leadIn, offset_ms: t.offsetMs,
        volume: t.volume, muted: t.muted, solo: t.solo, source: t.source,
      });
    }
    if (rows.length) {
      const r = await sb.from('music_tracks').upsert(rows, { onConflict: 'id' });
      if (r.error) throw cloudErr(r.error);
    }
    const keep = new Set(rows.map((r) => r.id));
    const gone = [...prevPaths.keys()].filter((id) => !keep.has(id));
    if (gone.length) {
      const r = await sb.from('music_tracks').delete().in('id', gone);
      if (r.error) throw cloudErr(r.error);
    }
    const used = new Set(rows.map((r) => r.media_path));
    const stale = [...prevPaths.values()].filter((p) => !used.has(p));
    if (stale.length) { try { await bucket.remove(stale); } catch (e) { console.warn(e); } }
    rows.forEach((r, i) => { tracks[i].cloudPath = r.media_path; });
    project.cloudOwner = me;
  },
  async load(id, onProgress) {
    const { sb } = sync.sb();
    const p = await sb.from('music_projects').select('*').eq('id', id).single();
    if (p.error) throw cloudErr(p.error);
    const tr = await sb.from('music_tracks').select('*').eq('project_id', id).order('position');
    if (tr.error) throw cloudErr(tr.error);
    const d = p.data, s = d.settings || {};
    const project = normalizeProject({ ...s, id: d.id, title: d.title, bpm: d.bpm, meter: d.meter, countIn: d.count_in, cloudOwner: d.owner_id, createdAt: Date.parse(d.created_at) || Date.now(), updatedAt: Date.now() });
    const items = [];
    const list = (tr.data || []).slice(0, MAX_TRACKS);
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      onProgress && onProgress('Téléchargement de « ' + r.name + ' » (' + (i + 1) + '/' + list.length + ')…');
      const f = await sb.storage.from(VG.cloud.BUCKET).download(r.media_path);
      if (f.error || !f.data) throw cloudErr(f.error || new Error('Téléchargement impossible.'));
      const blob = new Blob([f.data], { type: baseMime(r.mime_type) });
      items.push({ blob, track: normalizeTrack({ id: r.id, projectId: id, name: r.name, order: i, mediaId: r.media_id, mimeType: r.mime_type, size: blob.size,
        duration: r.duration, leadIn: r.lead_in, offsetMs: r.offset_ms, volume: r.volume, muted: r.muted, solo: r.solo, source: r.source, cloudPath: r.media_path }) });
    }
    return { project, items };
  },
  async remove(id) {
    const { sb } = sync.sb();
    const tr = await sb.from('music_tracks').select('media_path').eq('project_id', id);
    if (tr.error) throw cloudErr(tr.error);
    const r = await sb.from('music_projects').delete().eq('id', id);
    if (r.error) throw cloudErr(r.error);
    const paths = (tr.data || []).map((x) => x.media_path);
    if (paths.length) { try { await sb.storage.from(VG.cloud.BUCKET).remove(paths); } catch (e) { console.warn(e); } }
  },
};

function recorderMime(kind) {
  if (typeof MediaRecorder === 'undefined') return null;
  const webm = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  const mp4 = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4;codecs=avc1,opus', 'video/mp4'];
  const list = kind === 'mp4' ? mp4 : kind === 'webm' ? webm : webm.concat(mp4);
  return list.find((t) => MediaRecorder.isTypeSupported(t)) || (kind ? null : '');
}

Object.assign(VG, { musiqueMoteur: { MAX_TRACKS, METERS, FORMATS, MAX_FILE, REC_VIDEO_BPS, REC_AUDIO_BPS, EXPORT_TARGET, exportBitrates, uuid, clamp, num, baseMime, extFor, newProject, normalizeProject, normalizeTrack,
  mediaTimeAt, trackEnd, projectDuration, store, fixWebmDuration, resolveDuration, seekTo, waitEvent, layout, drawMosaic, createEngine, sync, recorderMime } });
})();
