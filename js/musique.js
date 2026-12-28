(function () {
'use strict';
const VG = (window.VideoGab = window.VideoGab || {});
const M = VG.musiqueMoteur;
const { fmtTime, fmtSize, fmtDate, escapeHTML } = VG;
const $ = (id) => document.getElementById(id);
const LAST_KEY = 'videogab-musique-projet';

const canvas = $('m-canvas');
const engine = M.createEngine($('m-media'));
let project = M.newProject();
let tracks = [];
let stream = null, meter = null;
let rec = null; // enregistrement en cours
let redoId = null;
let exporting = null;
let lastExport = null;
let busy = false;
let saveTimer = null;
let metroFree = false;
let cloudUser = null;
let syncReady = false;

const say = (id, t, cls = '') => { const el = $(id); el.textContent = t; el.className = 'msg ' + cls; };
const duration = () => M.projectDuration(tracks);
const locked = () => !!rec || !!exporting || busy;
const syncEngine = () => engine.setState(project, tracks);

window.addEventListener('error', (e) => { console.error('[VIDEOGAB musique] Erreur :', e.error || e.message); });
window.addEventListener('unhandledrejection', (e) => { console.error('[VIDEOGAB musique] Promesse rejetée :', e.reason); });

/* ---------- Sauvegarde locale ---------- */
function persistSoon() {
  project.updatedAt = Date.now();
  $('m-save-state').textContent = 'Enregistrement…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persistNow, 300);
}
async function persistNow() {
  clearTimeout(saveTimer); saveTimer = null;
  try {
    tracks.forEach((t, i) => { t.order = i; });
    await M.store.saveProject(project);
    await M.store.saveTracks(tracks);
    $('m-save-state').textContent = '✓ Enregistré sur cet appareil';
    const opt = [...$('m-project-select').options].find((o) => o.value === project.id);
    if (opt) opt.textContent = project.title;
  } catch (e) { $('m-save-state').textContent = 'Sauvegarde locale impossible : ' + e.message; }
}
async function fillProjectSelect() {
  const list = await M.store.listProjects();
  $('m-project-select').innerHTML = list.map((p) => '<option value="' + escapeHTML(p.id) + '">' + escapeHTML(p.title) + '</option>').join('');
  $('m-project-select').value = project.id;
}
async function openProject(p) {
  stopAll();
  busy = true; updateButtons();
  engine.clearMedia();
  clearExport();
  redoId = null;
  project = M.normalizeProject(p);
  tracks = [];
  syncEngine();
  renderProject();
  renderTracks();
  try { localStorage.setItem(LAST_KEY, project.id); } catch (e) { /* ignoré */ }
  const list = await M.store.listTracks(project.id);
  for (const t of list.slice(0, M.MAX_TRACKS)) {
    const blob = await M.store.getMedia(t.mediaId);
    if (!blob) continue;
    tracks.push(t); syncEngine();
    try { await engine.loadMedia(t, blob); } catch (e) { console.warn(e); }
  }
  syncEngine();
  engine.pos = 0;
  await engine.prepare(0);
  busy = false;
  renderTracks();
  await fillProjectSelect();
  $('m-pub-title').value = project.title;
  updateButtons();
}

/* ---------- Projet ---------- */
function renderProject() {
  $('m-title').value = project.title;
  $('m-bpm').value = project.bpm;
  $('m-meter').value = project.meter;
  $('m-countin').value = String(project.countIn);
  $('m-format').value = project.format;
  $('m-labels').checked = project.labels;
  $('m-master').value = Math.round(project.master * 100);
  $('m-master-val').textContent = Math.round(project.master * 100) + ' %';
  $('m-metro-vol').value = Math.round(project.metroVolume * 100);
  $('m-metro-vol-val').textContent = Math.round(project.metroVolume * 100) + ' %';
  $('m-metro-during').checked = project.metroDuring;
  applyFormat();
  renderBeats();
}
function applyFormat() {
  const [w, h] = M.FORMATS[project.format];
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  canvas.dataset.format = project.format;
  draw();
}
function tempoChanged() {
  renderBeats();
  if (metroFree) startFreeMetro();
  else if (engine.playing && $('m-metro-preview').checked) previewMetro();
  persistSoon();
}
$('m-title').oninput = (e) => {
  const old = project.title;
  project.title = e.target.value.trim() || 'Mon morceau';
  if ($('m-pub-title').value === old) $('m-pub-title').value = project.title;
  persistSoon();
};
$('m-bpm').onchange = (e) => { project.bpm = Math.round(M.clamp(M.num(e.target.value, 100), 30, 240)); e.target.value = project.bpm; tempoChanged(); };
$('m-meter').onchange = (e) => { project.meter = e.target.value; tempoChanged(); };
$('m-countin').onchange = (e) => { project.countIn = +e.target.value; persistSoon(); };
$('m-format').onchange = (e) => { project.format = e.target.value; applyFormat(); persistSoon(); };
$('m-labels').onchange = (e) => { project.labels = e.target.checked; draw(); persistSoon(); };
$('m-master').oninput = (e) => { project.master = +e.target.value / 100; $('m-master-val').textContent = e.target.value + ' %'; engine.applyMix(); persistSoon(); };
$('m-metro-vol').oninput = (e) => { project.metroVolume = +e.target.value / 100; $('m-metro-vol-val').textContent = e.target.value + ' %'; engine.applyMix(); persistSoon(); };
$('m-metro-during').onchange = (e) => { project.metroDuring = e.target.checked; persistSoon(); };

$('m-project-select').onchange = async (e) => {
  if (locked()) { e.target.value = project.id; return; }
  await persistNow();
  const p = (await M.store.listProjects()).find((x) => x.id === e.target.value);
  if (p) await openProject(p);
};
$('m-new-project').onclick = async () => {
  if (locked()) return;
  await persistNow();
  const p = M.newProject('Nouveau morceau');
  await M.store.saveProject(p);
  await openProject(p);
  $('m-title').focus(); $('m-title').select();
};
$('m-del-project').onclick = async () => {
  if (locked()) return;
  if (!confirm('Supprimer « ' + project.title + ' » et toutes ses parties de cet appareil ?')) return;
  clearTimeout(saveTimer);
  stopAll();
  await M.store.deleteProject(project.id);
  const list = await M.store.listProjects();
  let p = list[0];
  if (!p) { p = M.newProject(); await M.store.saveProject(p); }
  await openProject(p);
};

/* ---------- Métronome ---------- */
function renderBeats() {
  const n = M.METERS[project.meter];
  $('m-beats').innerHTML = Array.from({ length: n }, (_, i) => '<span class="m-beat' + (i === 0 ? ' first' : '') + '">' + (i + 1) + '</span>').join('');
  $('m-meter-hint').textContent = project.meter === '6/8'
    ? 'En 6/8, le tempo compte les croches : 6 clics par mesure, accent sur le 1 et appui sur le 4.'
    : 'Le tempo indique le nombre de clics par minute. Le premier temps de chaque mesure est accentué.';
}
async function startFreeMetro() {
  const ctx = await engine.resume();
  if (engine.playing) pausePreview();
  metroFree = true;
  engine.startMetronome(ctx.currentTime + 0.08, 0);
  $('m-metro-toggle').textContent = '■ Arrêter le métronome';
}
function stopFreeMetro() {
  if (metroFree) engine.stopMetronome();
  metroFree = false;
  $('m-metro-toggle').textContent = '▶ Écouter le métronome';
}
$('m-metro-toggle').onclick = () => { if (locked()) return; if (metroFree) stopFreeMetro(); else startFreeMetro().catch((e) => say('m-rec-msg', e.message, 'error')); };
let taps = [];
$('m-tap').onclick = () => {
  const t = performance.now();
  if (taps.length && t - taps[taps.length - 1] > 2000) taps = [];
  taps.push(t); if (taps.length > 6) taps.shift();
  if (taps.length >= 3) {
    const avg = (taps[taps.length - 1] - taps[0]) / (taps.length - 1);
    project.bpm = Math.round(M.clamp(60000 / avg, 30, 240));
    $('m-bpm').value = project.bpm;
    tempoChanged();
  } else $('m-beat-text').textContent = 'Continuez à taper en rythme…';
};
function previewMetro() {
  if (!engine.playing || engine.mode !== 'preview') return;
  const origin = engine.anchor - engine.startPos;
  const spb = 60 / project.bpm;
  engine.startMetronome(origin, Math.ceil(engine.startPos / spb - 1e-6));
}
$('m-metro-preview').onchange = (e) => {
  if (!engine.playing || engine.mode !== 'preview') return;
  if (e.target.checked) previewMetro(); else engine.stopMetronome();
};
let lastBeat = null;
function drawBeats() {
  const b = engine.beatInfo();
  const dots = $('m-beats').children;
  const key = b ? b.index : null;
  if (key === lastBeat) return;
  lastBeat = key;
  for (let i = 0; i < dots.length; i++) dots[i].classList.toggle('on', !!b && i === b.beat);
  if (!b) { if (!engine.metronomeOn) $('m-beat-text').textContent = 'En attente'; return; }
  if (b.index < 0) {
    $('m-beat-text').textContent = 'Décompte : ' + (-b.index);
    if (rec) { const c = $('m-countdown'); c.hidden = false; c.textContent = String(-b.index); }
  } else {
    $('m-beat-text').textContent = 'Mesure ' + (b.bar + 1) + ' · temps ' + (b.beat + 1);
    $('m-countdown').hidden = true;
  }
}

/* ---------- Caméra ---------- */
function camError(err) {
  if (!window.isSecureContext) return 'Accès caméra impossible : ouvrez le site en HTTPS ou sur http://localhost.';
  switch (err && err.name) {
    case 'NotAllowedError': case 'SecurityError': return 'Permission refusée : autorisez la caméra et le micro dans le navigateur.';
    case 'NotFoundError': case 'OverconstrainedError': return 'Aucune caméra ou aucun micro détecté.';
    case 'NotReadableError': return 'La caméra ou le micro est déjà utilisé par une autre application.';
    default: return 'Erreur caméra : ' + ((err && err.message) || err);
  }
}
async function fillDevices() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
  try {
    const list = await navigator.mediaDevices.enumerateDevices();
    const fill = (sel, kind, name) => {
      const cur = sel.value;
      const items = list.filter((d) => d.kind === kind);
      sel.innerHTML = items.map((d, i) => '<option value="' + escapeHTML(d.deviceId) + '">' + escapeHTML(d.label || name + ' ' + (i + 1)) + '</option>').join('') || '<option value="">Aucun périphérique</option>';
      if (cur) sel.value = cur;
    };
    fill($('m-cam'), 'videoinput', 'Caméra');
    fill($('m-mic'), 'audioinput', 'Micro');
  } catch (e) { /* ignoré */ }
}
const RAW_AUDIO = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
// 720p au plus (le petit côté ne dépasse pas 720, le grand côté 1280), quelle que soit l'orientation
async function limit720p(vt) {
  if (!vt || !vt.applyConstraints) return;
  const st = vt.getSettings();
  const w = st.width || 0, h = st.height || 0;
  if (Math.min(w, h) <= 720 && Math.max(w, h) <= 1280) return;
  const portrait = h > w;
  try { await vt.applyConstraints(portrait ? { width: { max: 720 }, height: { max: 1280 } } : { width: { max: 1280 }, height: { max: 720 } }); }
  catch (e) { console.info('[VIDEOGAB musique] Résolution non réduite :', e && e.message); }
}
async function openCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { say('m-rec-msg', camError(new Error('navigateur non compatible')), 'error'); return false; }
  closeCamera();
  say('m-rec-msg', 'Demande d’accès à la caméra et au micro…');
  const camId = $('m-cam').value, micId = $('m-mic').value;
  const video = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
  if (camId) video.deviceId = { exact: camId };
  const audio = { ...RAW_AUDIO, channelCount: { ideal: 2 } };
  if (micId) audio.deviceId = { exact: micId };
  try {
    try { stream = await navigator.mediaDevices.getUserMedia({ video, audio }); }
    catch (e) {
      if (e.name !== 'OverconstrainedError') throw e;
      stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: RAW_AUDIO });
    }
  } catch (e) { stream = null; say('m-rec-msg', camError(e), 'error'); updateButtons(); return false; }
  const at = stream.getAudioTracks()[0];
  if (at && at.applyConstraints) { try { await at.applyConstraints(RAW_AUDIO); } catch (e) { /* non pris en charge */ } }
  const live = $('m-live');
  live.srcObject = stream;
  live.play().catch(() => {});
  $('m-live-empty').hidden = true;
  await fillDevices();
  const vt = stream.getVideoTracks()[0];
  await limit720p(vt);
  if (vt && vt.getSettings().deviceId) $('m-cam').value = vt.getSettings().deviceId;
  if (at && at.getSettings().deviceId) $('m-mic').value = at.getSettings().deviceId;
  startMeter();
  setStatus('live', 'Prêt');
  const s = at ? at.getSettings() : {};
  const processed = s.echoCancellation || s.noiseSuppression || s.autoGainControl;
  say('m-rec-msg', processed ? 'Caméra active. Ce navigateur garde un traitement du micro activé.' : 'Caméra active. Micro en mode musique (sans traitement de la voix).', 'ok');
  updateButtons();
  return true;
}
function closeCamera() {
  stopMeter();
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
  $('m-live').srcObject = null;
  $('m-live-empty').hidden = false;
  setStatus('', 'Caméra inactive');
  updateButtons();
}
function setStatus(cls, label) { $('m-rec-status').className = 'status ' + cls; $('m-rec-label').textContent = label; }
function startMeter() {
  stopMeter();
  if (!stream || !stream.getAudioTracks().length) { $('m-meter-note').textContent = 'Sans micro'; return; }
  const ctx = engine.ensure();
  const src = ctx.createMediaStreamSource(stream);
  const an = ctx.createAnalyser(); an.fftSize = 1024;
  src.connect(an); // analyse seule, pas de renvoi vers les haut-parleurs
  const data = new Float32Array(an.fftSize);
  let level = 0;
  const timer = setInterval(() => {
    an.getFloatTimeDomainData(data);
    let peak = 0; for (const v of data) peak = Math.max(peak, Math.abs(v));
    level = Math.max(peak, level * 0.85);
    $('m-meter-fill').style.width = (Math.min(1, level) * 100).toFixed(1) + '%';
    $('m-meter-note').textContent = peak > 0.98 ? 'Saturation !' : '';
  }, 60);
  meter = { src, timer };
}
function stopMeter() {
  if (meter) { clearInterval(meter.timer); try { meter.src.disconnect(); } catch (e) { /* ignoré */ } }
  meter = null; $('m-meter-fill').style.width = '0%'; $('m-meter-note').textContent = '';
}
$('m-btn-cam').onclick = async () => {
  if (locked()) return;
  engine.resume().catch(() => {});
  if (stream) { closeCamera(); say('m-rec-msg', ''); } else await openCamera();
};
$('m-cam').onchange = $('m-mic').onchange = () => { if (stream && !locked()) openCamera(); };

/* ---------- Enregistrement d'une partie ---------- */
function partName() { return $('m-part-name').value.trim() || 'Partie ' + (tracks.length + 1); }

async function startRecording() {
  if (locked() || !stream) return;
  if (!redoId && tracks.length >= M.MAX_TRACKS) { say('m-rec-msg', 'Maximum ' + M.MAX_TRACKS + ' parties par projet.', 'error'); return; }
  const mime = M.recorderMime();
  if (mime === null) { say('m-rec-msg', 'MediaRecorder n’est pas pris en charge par ce navigateur.', 'error'); return; }
  stopAll();
  const ctx = await engine.resume();
  const name = partName();
  const target = redoId;
  const others = tracks.filter((t) => t.id !== target);
  let recorder;
  try {
    // Seul le flux brut caméra + micro est enregistré
    recorder = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: M.REC_VIDEO_BPS, audioBitsPerSecond: M.REC_AUDIO_BPS });
  } catch (e) { say('m-rec-msg', 'Enregistrement impossible : ' + e.message, 'error'); return; }
  const r = { recorder, chunks: [], name, target, t0: 0, recStart: 0, stopping: false, autoEnd: $('m-autostop').checked ? M.projectDuration(others) : 0 };
  rec = r;
  updateButtons();
  recorder.ondataavailable = (e) => { if (e.data && e.data.size) r.chunks.push(e.data); };
  recorder.onerror = (e) => { say('m-rec-msg', 'Erreur d’enregistrement : ' + ((e.error && e.error.message) || ''), 'error'); if (r.t0) stopRecording(); };
  const started = new Promise((res) => { recorder.onstart = () => res(ctx.currentTime); setTimeout(() => res(ctx.currentTime), 1500); });
  r.done = new Promise((res) => { recorder.onstop = res; });
  if ($('m-guide').checked && others.length) await engine.prepare(0);
  recorder.start(1000);
  r.recStart = await started;
  if (r.stopping) return;
  const perBar = M.METERS[project.meter];
  const spb = 60 / project.bpm;
  const countBeats = project.countIn * perBar;
  const first = ctx.currentTime + 0.4;
  r.t0 = first + countBeats * spb;
  engine.startMetronome(r.t0, -countBeats, { silentAfterStart: !project.metroDuring });
  if ($('m-guide').checked && others.length) engine.startAt(0, r.t0, { mode: 'guide', exclude: target });
  setStatus('paused', 'Décompte');
  updateButtons();
  say('m-rec-msg', 'Préparez-vous… « ' + name + ' » commence après le décompte.');
}

async function stopRecording() {
  const r = rec;
  if (!r || r.stopping) return;
  r.stopping = true;
  const ctx = engine.ctx;
  const endAt = ctx.currentTime;
  engine.stopMetronome();
  engine.pause();
  $('m-countdown').hidden = true;
  setStatus('saving', 'Sauvegarde…');
  updateButtons();
  if (r.recorder.state !== 'inactive') r.recorder.stop();
  await r.done;
  try {
    if (!r.t0 || endAt - r.t0 < 0.5) { say('m-rec-msg', 'Prise annulée : l’enregistrement s’est arrêté trop tôt.', 'error'); return; }
    const type = M.baseMime(r.recorder.mimeType || (r.chunks[0] && r.chunks[0].type));
    let blob = new Blob(r.chunks, { type });
    if (!blob.size) throw new Error('aucune donnée enregistrée.');
    const total = endAt - r.recStart;
    blob = await M.fixWebmDuration(blob, total);
    // Le musicien entend le départ avec la latence de sortie : on la compense
    const leadIn = (r.t0 - r.recStart) + engine.outputLatency();
    await addTake({ blob, name: r.name, target: r.target, leadIn, duration: total, source: 'record' });
    say('m-rec-msg', 'Partie « ' + r.name + ' » enregistrée (' + fmtTime(endAt - r.t0) + ').', 'ok');
    $('m-part-name').value = '';
    redoId = null;
  } catch (e) {
    say('m-rec-msg', 'Impossible d’enregistrer la prise : ' + e.message, 'error');
  } finally {
    rec = null;
    engine.pos = 0;
    await engine.prepare(0);
    $('m-rec-timer').textContent = '00:00';
    setStatus(stream ? 'live' : '', stream ? 'Prêt' : 'Caméra inactive');
    renderTracks();
    updateButtons();
  }
}

async function addTake({ blob, name, target, leadIn, duration: dur, source }) {
  const mediaId = M.uuid();
  const old = target ? tracks.find((t) => t.id === target) : null;
  const t = M.normalizeTrack({
    ...(old || {}), id: old ? old.id : M.uuid(), projectId: project.id, name, mediaId,
    order: old ? old.order : tracks.length, mimeType: blob.type, size: blob.size, duration: dur, leadIn, offsetMs: 0, source, cloudPath: null, createdAt: Date.now(),
  });
  await M.store.putMedia(mediaId, blob);
  const idx = old ? tracks.indexOf(old) : -1;
  if (old) tracks[idx] = t; else tracks.push(t);
  syncEngine();
  try {
    const m = await engine.loadMedia(t, blob);
    if (!(t.duration > 0)) throw new Error('durée de la vidéo introuvable.');
    if (!m.hasAudio) console.info('[VIDEOGAB musique] Pas de son décodé pour', name);
  } catch (e) {
    engine.dropMedia(t.id);
    if (old) { tracks[idx] = old; syncEngine(); const ob = await M.store.getMedia(old.mediaId); if (ob) await engine.loadMedia(old, ob).catch(() => {}); }
    else { tracks.splice(tracks.indexOf(t), 1); syncEngine(); }
    await M.store.deleteMedia(mediaId);
    throw e;
  }
  project.updatedAt = Date.now();
  await persistNow();
  if (old) await M.store.deleteMedia(old.mediaId);
  clearExport();
  return t;
}

$('m-btn-rec').onclick = () => startRecording().catch((e) => { rec = null; engine.stopMetronome(); engine.pause(); updateButtons(); say('m-rec-msg', e.message, 'error'); });
$('m-btn-stop').onclick = () => stopRecording();
$('m-btn-cancel-redo').onclick = () => { redoId = null; $('m-part-name').value = ''; renderTracks(); updateButtons(); say('m-rec-msg', ''); };

$('m-import').onchange = async (e) => {
  const f = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!f || locked()) return;
  if (!redoId && tracks.length >= M.MAX_TRACKS) { say('m-rec-msg', 'Maximum ' + M.MAX_TRACKS + ' parties par projet.', 'error'); return; }
  stopAll();
  busy = true; updateButtons();
  say('m-rec-msg', 'Import de « ' + f.name + ' »…');
  try {
    let type = f.type || '';
    if (!type) type = /\.mov$/i.test(f.name) ? 'video/quicktime' : /\.mp4$|\.m4v$/i.test(f.name) ? 'video/mp4' : 'video/webm';
    if (!/^video\//.test(type)) throw new Error('ce fichier n’est pas une vidéo.');
    const blob = new Blob([f], { type: M.baseMime(type) });
    const name = $('m-part-name').value.trim() || f.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Partie';
    await addTake({ blob, name, target: redoId, leadIn: 0, duration: 0, source: 'import' });
    redoId = null; $('m-part-name').value = '';
    say('m-rec-msg', 'Partie « ' + name + ' » importée.', 'ok');
  } catch (err) { say('m-rec-msg', 'Import impossible : ' + err.message, 'error'); }
  busy = false;
  engine.pos = 0; await engine.prepare(0);
  renderTracks(); updateButtons();
};

/* ---------- Parties ---------- */
function renderTracks() {
  const ol = $('m-tracks');
  $('m-track-count').textContent = tracks.length + ' / ' + M.MAX_TRACKS;
  if (!tracks.length) { ol.innerHTML = '<li class="empty">Aucune partie pour l’instant. Activez la caméra et enregistrez la première.</li>'; updateButtons(); draw(); return; }
  ol.innerHTML = tracks.map((t, i) => {
    const m = engine.media.get(t.id);
    const len = Math.max(0, t.duration - t.leadIn);
    const shot = m && thumbCache.get(t.mediaId);
    const thumb = shot ? '<img class="m-thumb" alt="" src="' + shot + '">' : '<div class="m-thumb"' + (m ? ' data-thumb="' + escapeHTML(t.id) + '"' : '') + '></div>';
    return '<li class="m-track' + (t.id === redoId ? ' redo' : '') + (engine.audible(t) ? '' : ' silent') + '" data-id="' + escapeHTML(t.id) + '">' +
      '<div class="m-order"><button type="button" class="btn small" data-act="up" title="Monter" aria-label="Monter la case"' + (i === 0 ? ' disabled' : '') + '>▲</button>' + (i + 1) +
      '<button type="button" class="btn small" data-act="down" title="Descendre" aria-label="Descendre la case"' + (i === tracks.length - 1 ? ' disabled' : '') + '>▼</button></div>' +
      thumb +
      '<div class="m-track-body"><div class="row">' +
      '<label>Nom <input type="text" maxlength="40" data-f="name" value="' + escapeHTML(t.name) + '"></label>' +
      '<label>Volume <span class="m-val" data-v>' + Math.round(t.volume * 100) + ' %</span><input type="range" min="0" max="150" data-f="volume" value="' + Math.round(t.volume * 100) + '"></label>' +
      '<label class="m-off">Décalage (ms) <input type="number" step="10" min="-60000" max="60000" data-f="offsetMs" value="' + t.offsetMs + '"></label>' +
      '</div><div class="row">' +
      '<button type="button" class="btn small toggle' + (t.muted ? ' on' : '') + '" data-act="mute" aria-pressed="' + t.muted + '">Muet</button>' +
      '<button type="button" class="btn small toggle solo' + (t.solo ? ' on' : '') + '" data-act="solo" aria-pressed="' + t.solo + '">Solo</button>' +
      '<button type="button" class="btn small" data-act="minus" title="Avancer de 10 ms">−10 ms</button>' +
      '<button type="button" class="btn small" data-act="plus" title="Retarder de 10 ms">+10 ms</button>' +
      '<button type="button" class="btn small" data-act="redo">↻ Refaire</button>' +
      '<button type="button" class="btn small danger" data-act="del">Supprimer</button>' +
      '<span class="m-track-meta">' + fmtTime(len) + ' · ' + fmtSize(t.size) + ' · ' + (t.source === 'import' ? 'importée' : 'enregistrée') + (m && !m.hasAudio ? ' · sans son' : '') + '</span>' +
      '</div></div></li>';
  }).join('');
  lockTracks();
  updateButtons();
  draw();
  fillThumbs();
}

/* ---------- Miniatures ----------
   Une image fixe (JPEG) est extraite de chaque prise, au lieu d'un élément <video> :
   un <video> en pause avec #t=… reste parfois noir à l'affichage (image non composée),
   alors qu'une image s'affiche toujours. */
const thumbCache = new Map(); // mediaId -> dataURL
let thumbQueue = Promise.resolve();
function frameIsDark(g, w, h) {
  const d = g.getImageData(0, 0, w, h).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  return sum / (d.length / 4) < 10;
}
async function makeThumb(t) {
  const blob = await M.store.getMedia(t.mediaId);
  if (!blob) return null;
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto';
  const url = URL.createObjectURL(blob);
  v.src = url;
  try {
    if (!(v.readyState >= 1 || await M.waitEvent(v, 'loadedmetadata', 8000))) return null;
    const dur = await M.resolveDuration(v, t.duration);
    const start = Math.max(0, t.leadIn + 0.1);
    // Si l'image visée est noire (fondu, objectif bouché au départ), on essaie un peu plus loin
    const times = [start, start + 0.5, start + 1.5, Math.max(0, start - 0.5)].filter((x, i, a) => a.indexOf(x) === i && (!(dur > 0) || x < dur - 0.05));
    if (!times.length) times.push(0);
    const c = document.createElement('canvas');
    c.width = 224; c.height = 126;
    const g = c.getContext('2d', { willReadFrequently: true });
    let best = null;
    for (const time of times) {
      await M.seekTo(v, time);
      if (v.readyState < 2) await M.waitEvent(v, 'loadeddata', 3000);
      if (!v.videoWidth) continue;
      const sc = Math.max(c.width / v.videoWidth, c.height / v.videoHeight);
      const sw = c.width / sc, sh = c.height / sc;
      g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(v, (v.videoWidth - sw) / 2, (v.videoHeight - sh) / 2, sw, sh, 0, 0, c.width, c.height);
      best = c.toDataURL('image/jpeg', 0.75);
      if (!frameIsDark(g, c.width, c.height)) break;
    }
    return best;
  } finally {
    v.removeAttribute('src'); v.load();
    URL.revokeObjectURL(url);
  }
}
function fillThumbs() {
  const todo = tracks.filter((t) => !thumbCache.has(t.mediaId) && engine.media.get(t.id));
  for (const t of todo) {
    thumbQueue = thumbQueue.then(async () => {
      if (thumbCache.has(t.mediaId)) return;
      let shot = null;
      try { shot = await makeThumb(t); } catch (e) { console.warn('[VIDEOGAB musique] Miniature :', e); }
      if (!shot) return;
      thumbCache.set(t.mediaId, shot);
      document.querySelectorAll('.m-thumb[data-thumb="' + CSS.escape(t.id) + '"]').forEach((el) => {
        const img = document.createElement('img');
        img.className = 'm-thumb'; img.alt = ''; img.src = shot;
        el.replaceWith(img);
      });
    });
  }
}
function lockTracks() {
  $('m-tracks').querySelectorAll('input,button').forEach((el) => {
    if (locked()) { if (!el.disabled) { el.disabled = true; el.dataset.lk = '1'; } }
    else if (el.dataset.lk) { el.disabled = false; delete el.dataset.lk; }
  });
}
function trackOf(el) { const li = el.closest('.m-track'); return li && tracks.find((t) => t.id === li.dataset.id); }
function setOffset(t, v, li) {
  t.offsetMs = Math.round(M.clamp(M.num(v, 0), -60000, 60000));
  li.querySelector('[data-f=offsetMs]').value = t.offsetMs;
  if (engine.playing) { engine.reschedule(); if ($('m-metro-preview').checked) previewMetro(); }
  else engine.prepare(engine.now());
  updateButtons(); persistSoon();
}
$('m-tracks').addEventListener('input', (e) => {
  const t = trackOf(e.target); if (!t) return;
  const f = e.target.dataset.f;
  if (f === 'volume') { t.volume = +e.target.value / 100; e.target.closest('label').querySelector('[data-v]').textContent = e.target.value + ' %'; engine.applyMix(); persistSoon(); }
  if (f === 'name') { t.name = e.target.value.trim() || 'Partie'; draw(); persistSoon(); }
});
$('m-tracks').addEventListener('change', (e) => {
  const t = trackOf(e.target); if (!t) return;
  if (e.target.dataset.f === 'offsetMs') setOffset(t, e.target.value, e.target.closest('.m-track'));
});
$('m-tracks').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-act]'); if (!b || locked()) return;
  const li = b.closest('.m-track'), t = trackOf(b); if (!t) return;
  const i = tracks.indexOf(t);
  switch (b.dataset.act) {
    case 'up': case 'down': {
      const j = b.dataset.act === 'up' ? i - 1 : i + 1;
      if (j < 0 || j >= tracks.length) return;
      [tracks[i], tracks[j]] = [tracks[j], tracks[i]];
      break;
    }
    case 'mute': t.muted = !t.muted; break;
    case 'solo': t.solo = !t.solo; break;
    case 'minus': setOffset(t, t.offsetMs - 10, li); return;
    case 'plus': setOffset(t, t.offsetMs + 10, li); return;
    case 'redo':
      stopAll();
      redoId = t.id; $('m-part-name').value = t.name;
      renderTracks(); updateButtons();
      $('m-rec-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (!stream) await openCamera();
      say('m-rec-msg', 'Reprise de « ' + t.name + ' » : lancez l’enregistrement (ou importez une vidéo). L’ancienne prise est gardée tant que la nouvelle n’est pas terminée.');
      return;
    case 'del':
      if (!confirm('Supprimer la partie « ' + t.name + ' » ?')) return;
      stopAll();
      tracks.splice(i, 1);
      if (redoId === t.id) { redoId = null; $('m-part-name').value = ''; }
      engine.dropMedia(t.id);
      syncEngine();
      await M.store.deleteTrack(t);
      engine.pos = 0; await engine.prepare(0);
      clearExport();
      break;
  }
  syncEngine();
  renderTracks();
  persistSoon();
});

/* ---------- Aperçu ---------- */
function draw() { M.drawMosaic(canvas, tracks, engine.media, project); }
function stopAll() {
  stopFreeMetro();
  if (engine.playing && !rec && !exporting) pausePreview();
  if (!rec) engine.stopMetronome();
}
async function togglePreview() {
  if (locked() || !tracks.length) return;
  if (engine.playing) { pausePreview(); return; }
  stopFreeMetro();
  let from = engine.now();
  if (from >= duration() - 0.05) from = 0;
  try {
    await engine.play(from);
    if ($('m-metro-preview').checked) previewMetro();
  } catch (e) { say('m-export-msg', e.message, 'error'); }
  updateButtons();
}
function pausePreview() {
  engine.pause();
  if (!metroFree) engine.stopMetronome();
  updateButtons();
}
engine.listeners.end = (mode) => {
  if (mode === 'export' && exporting) { exporting.finish(); return; }
  engine.stopMetronome();
  updateButtons();
};
$('m-play').onclick = togglePreview;
$('m-rewind').onclick = async () => { if (locked()) return; await engine.seek(0); if (engine.playing && $('m-metro-preview').checked) previewMetro(); };
$('m-seek').oninput = async (e) => {
  if (locked()) return;
  await engine.seek(+e.target.value);
  if (engine.playing && $('m-metro-preview').checked) previewMetro();
};

function frame() {
  engine.tick();
  drawBeats();
  if (rec && rec.t0 && !rec.stopping) {
    const el = engine.ctx.currentTime - rec.t0;
    if (el >= 0) {
      if (!rec.rolling) { rec.rolling = true; setStatus('recording', 'Enregistrement'); $('m-countdown').hidden = true; say('m-rec-msg', 'Enregistrement de « ' + rec.name + ' » en cours…'); }
      $('m-rec-timer').textContent = fmtTime(el);
      if (rec.autoEnd > 0 && el >= rec.autoEnd) stopRecording();
    }
  }
  if (!exporting) {
    draw();
    const d = duration();
    const t = rec ? 0 : M.clamp(engine.now(), 0, d);
    $('m-time').textContent = fmtTime(t) + ' / ' + fmtTime(d);
    if (document.activeElement !== $('m-seek')) $('m-seek').value = t;
  }
  requestAnimationFrame(frame);
}

/* ---------- Export ---------- */
function fillExportFormats() {
  const opts = [];
  if (M.recorderMime('webm')) opts.push(['webm', 'WebM (.webm)']);
  if (M.recorderMime('mp4')) opts.push(['mp4', 'MP4 (.mp4)']);
  $('m-export-fmt').innerHTML = opts.map(([v, l]) => '<option value="' + v + '">' + l + '</option>').join('') || '<option value="">Non pris en charge</option>';
}
function clearExport() {
  if (lastExport) URL.revokeObjectURL(lastExport.url);
  lastExport = null;
  $('m-export-result').hidden = true;
  $('m-export-video').removeAttribute('src');
  updateButtons();
}
const fileBase = () => (project.title || 'musique').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '') || 'musique';

async function startExport() {
  if (locked() || !tracks.length) return;
  const kind = $('m-export-fmt').value;
  const mime = kind && M.recorderMime(kind);
  if (!mime || !canvas.captureStream) { say('m-export-msg', 'Export vidéo non pris en charge par ce navigateur.', 'error'); return; }
  stopAll();
  clearExport();
  const total = duration();
  const ex = { cancelled: false, finish: () => {} };
  exporting = ex;
  updateButtons();
  const prog = $('m-export-progress');
  prog.hidden = false; prog.value = 0;
  say('m-export-msg', 'Export en cours…');
  let cstream = null, timer = null;
  try {
    const ctx = await engine.resume();
    await engine.prepare(0);
    draw();
    cstream = canvas.captureStream(30);
    const audioTrack = engine.beginExport();
    const out = new MediaStream([cstream.getVideoTracks()[0], audioTrack]);
    // Débit adapté à la durée pour viser moins de 45 Mo, avec un plancher de qualité
    const rates = M.exportBitrates(total);
    const recorder = new MediaRecorder(out, { mimeType: mime, videoBitsPerSecond: rates.video, audioBitsPerSecond: rates.audio });
    const chunks = [];
    recorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    const stopped = new Promise((res, rej) => { recorder.onstop = res; recorder.onerror = (e) => rej(e.error || new Error('erreur MediaRecorder')); });
    const started = new Promise((res) => { recorder.onstart = res; setTimeout(res, 1500); });
    timer = setInterval(draw, 1000 / 30);
    recorder.start(1000);
    await started;
    clearInterval(timer);
    const t0 = ctx.currentTime + 0.05;
    engine.startAt(0, t0, { mode: 'export' });
    timer = setInterval(() => {
      engine.tick();
      draw();
      const p = M.clamp(engine.now() / total, 0, 1);
      prog.value = Math.round(p * 100);
      say('m-export-msg', 'Export en cours… ' + Math.round(p * 100) + ' %');
    }, 1000 / 30);
    await new Promise((res) => { ex.finish = res; if (ex.cancelled) res(); });
    clearInterval(timer); timer = null;
    draw();
    if (recorder.state !== 'inactive') recorder.stop();
    await stopped;
    if (ex.cancelled) { say('m-export-msg', 'Export annulé.'); return; }
    const type = M.baseMime(recorder.mimeType || mime);
    let blob = new Blob(chunks, { type });
    if (!blob.size) throw new Error('fichier vide.');
    blob = await M.fixWebmDuration(blob, total + 0.05);
    const url = URL.createObjectURL(blob);
    lastExport = { blob, url, mimeType: type, duration: total };
    const a = $('m-download');
    a.href = url; a.download = fileBase() + '.' + M.extFor(type);
    a.textContent = '⬇ Télécharger la vidéo (.' + M.extFor(type) + ')';
    $('m-export-video').src = url;
    $('m-export-result').hidden = false;
    prog.value = 100;
    const mo = (blob.size / 1048576).toFixed(1).replace('.', ',');
    if (blob.size > M.MAX_FILE) {
      say('m-export-msg', 'Export terminé : ' + fmtTime(total) + ', ' + mo + ' Mo. Ce fichier dépasse 50 Mo : il est trop lourd pour être mis en ligne (RS Famille ou sauvegarde). Vous pouvez quand même le télécharger. Pour l’alléger, raccourcissez le morceau ou réduisez le nombre de parties.', 'error');
    } else if (blob.size > M.EXPORT_TARGET) {
      say('m-export-msg', 'Export terminé : ' + fmtTime(total) + ', ' + mo + ' Mo. Le fichier dépasse 45 Mo mais reste sous la limite de 50 Mo : la mise en ligne devrait fonctionner, sans beaucoup de marge.', 'ok');
    } else {
      say('m-export-msg', 'Export terminé : ' + fmtTime(total) + ', ' + mo + ' Mo.', 'ok');
    }
  } catch (e) {
    say('m-export-msg', 'Échec de l’export : ' + e.message, 'error');
  } finally {
    if (timer) clearInterval(timer);
    engine.pause();
    engine.endExport();
    if (cstream) cstream.getTracks().forEach((t) => t.stop());
    exporting = null;
    prog.hidden = true;
    engine.pos = 0;
    await engine.prepare(0);
    updateButtons();
  }
}
$('m-export').onclick = () => startExport();
$('m-export-cancel').onclick = () => { if (exporting) { exporting.cancelled = true; exporting.finish(); } };

/* ---------- État des boutons ---------- */
function updateButtons() {
  const L = locked(), has = tracks.length > 0;
  $('m-btn-cam').disabled = L;
  $('m-btn-cam').textContent = stream ? 'Couper la caméra' : 'Activer la caméra';
  $('m-cam').disabled = $('m-mic').disabled = L;
  $('m-btn-rec').disabled = L || !stream || (!redoId && tracks.length >= M.MAX_TRACKS);
  $('m-btn-rec').textContent = redoId ? '● Refaire la prise' : '● Enregistrer la partie';
  $('m-btn-stop').disabled = !rec || rec.stopping || !rec.t0;
  $('m-btn-cancel-redo').hidden = !redoId || !!rec;
  $('m-part-name').disabled = L;
  const imp = document.querySelector('label[for=m-import]');
  const noImp = L || (!redoId && tracks.length >= M.MAX_TRACKS);
  imp.classList.toggle('disabled', noImp); $('m-import').disabled = noImp;
  ['m-project-select', 'm-new-project', 'm-del-project', 'm-bpm', 'm-meter', 'm-countin', 'm-format', 'm-labels', 'm-metro-toggle', 'm-tap', 'm-export-fmt'].forEach((id) => { $(id).disabled = L; });
  $('m-master').disabled = !!exporting;
  $('m-play').disabled = $('m-rewind').disabled = $('m-seek').disabled = L || !has;
  $('m-play').textContent = engine.playing && engine.mode === 'preview' ? '⏸ Pause' : '▶ Lire';
  $('m-seek').max = duration();
  $('m-export').disabled = L || !has || !$('m-export-fmt').value;
  $('m-export-cancel').hidden = !exporting;
  $('m-publish').disabled = L || !lastExport || !cloudUser;
  $('m-sync-save').disabled = L || !syncReady;
  lockTracks();
}

/* ---------- En ligne ---------- */
function renderCloud(st) {
  const status = $('m-cloud-status');
  const online = $('m-cloud-online');
  if (!st || !st.isMember) {
    cloudUser = null; syncReady = false;
    online.hidden = true;
    status.className = 'msg';
    if (st && st.user) status.innerHTML = 'Vous êtes connecté, mais votre accès famille n’est pas finalisé. Le studio fonctionne en local. <a href="./index.html#rs">Finaliser l’accès sur le site principal</a>.';
    else status.innerHTML = 'Mode local : tout fonctionne sur cet appareil. Pour publier ou sauvegarder en ligne, <a href="./index.html#rs">connectez-vous sur le site principal</a> (onglet RS Famille).';
    updateButtons();
    return;
  }
  const changed = cloudUser !== st.member.user_id;
  cloudUser = st.member.user_id;
  online.hidden = false;
  say('m-cloud-status', 'Connecté : ' + st.member.display_name + ' · même compte que sur le site principal.', 'ok');
  $('m-pub-perso-label').textContent = '👤 RS de ' + st.member.display_name;
  updateButtons();
  if (changed) refreshSync();
}
function syncUnavailable(e) {
  syncReady = false;
  $('m-sync').hidden = true;
  $('m-sync-note').textContent = e.missing
    ? 'La sauvegarde en ligne des projets musique n’est pas encore activée. Le projet reste enregistré sur cet appareil.'
    : 'Sauvegarde en ligne momentanément indisponible (' + e.message + '). Le projet reste enregistré sur cet appareil.';
  updateButtons();
}
async function refreshSync() {
  if (!cloudUser) return;
  try {
    const list = await M.sync.list();
    syncReady = true;
    $('m-sync').hidden = false;
    $('m-sync-note').textContent = 'Enregistrez le projet et ses parties pour les reprendre depuis un autre ordinateur.';
    $('m-sync-list').innerHTML = list.length ? list.map((p) => {
      const tr = p.music_tracks || [];
      const size = tr.reduce((s, x) => s + (+x.size_bytes || 0), 0);
      const mine = p.owner_id === cloudUser;
      return '<li class="m-cloud-item" data-id="' + escapeHTML(p.id) + '"><div class="info"><strong>' + escapeHTML(p.title) + '</strong><br>' +
        tr.length + ' partie(s) · ' + fmtSize(size) + ' · ' + escapeHTML(p.bpm) + ' BPM · ' + escapeHTML(fmtDate(p.updated_at)) + (mine ? '' : ' · projet d’un autre membre') + '</div>' +
        '<button type="button" class="btn small" data-act="open">' + (mine ? 'Ouvrir' : 'Ouvrir une copie') + '</button>' +
        (mine ? '<button type="button" class="btn small danger" data-act="del">Supprimer en ligne</button>' : '') + '</li>';
    }).join('') : '<li class="empty">Aucun projet musique en ligne.</li>';
    updateButtons();
  } catch (e) { syncUnavailable(e); }
}
$('m-sync-refresh').onclick = () => refreshSync();
$('m-sync-save').onclick = async () => {
  if (locked() || !syncReady) return;
  if (project.cloudOwner && project.cloudOwner !== cloudUser) {
    say('m-sync-msg', 'Ce projet appartient à un autre membre. Ouvrez-en une copie depuis la liste ci-dessous pour l’enregistrer à votre nom.', 'error');
    return;
  }
  stopAll();
  busy = true; updateButtons();
  say('m-sync-msg', 'Sauvegarde en ligne…');
  try {
    await persistNow();
    await M.sync.save(project, tracks, (t) => M.store.getMedia(t.mediaId), (m) => say('m-sync-msg', m));
    await persistNow();
    say('m-sync-msg', 'Projet enregistré en ligne.', 'ok');
    await refreshSync();
  } catch (e) {
    if (e.missing) syncUnavailable(e);
    say('m-sync-msg', 'Échec de la sauvegarde en ligne : ' + e.message, 'error');
  }
  busy = false; updateButtons();
};
$('m-sync-list').onclick = async (e) => {
  const b = e.target.closest('button[data-act]'); if (!b || locked()) return;
  const id = b.closest('li').dataset.id;
  if (b.dataset.act === 'del') {
    if (!confirm('Supprimer ce projet en ligne et ses fichiers ? La copie locale est conservée.')) return;
    try { await M.sync.remove(id); say('m-sync-msg', 'Projet supprimé en ligne.', 'ok'); await refreshSync(); }
    catch (err) { say('m-sync-msg', err.message, 'error'); }
    return;
  }
  const existing = (await M.store.listProjects()).find((p) => p.id === id);
  if (existing && !confirm('Ce projet existe déjà sur cet appareil. Le remplacer par la version en ligne ?')) return;
  stopAll();
  await persistNow();
  busy = true; updateButtons();
  try {
    const { project: p, items } = await M.sync.load(id, (m) => say('m-sync-msg', m));
    if (p.cloudOwner !== cloudUser) {
      p.id = M.uuid(); p.cloudOwner = null; p.title = (p.title + ' (copie)').slice(0, 80);
      items.forEach((it) => { it.track.id = M.uuid(); it.track.mediaId = M.uuid(); it.track.projectId = p.id; it.track.cloudPath = null; });
    } else if (existing) await M.store.deleteProject(id);
    await M.store.saveProject(p);
    for (const it of items) { await M.store.putMedia(it.track.mediaId, it.blob); await M.store.saveTrack(it.track); }
    busy = false;
    await openProject(p);
    say('m-sync-msg', 'Projet « ' + p.title + ' » ouvert.', 'ok');
  } catch (err) { say('m-sync-msg', 'Ouverture impossible : ' + err.message, 'error'); }
  busy = false; updateButtons();
};
$('m-publish').onclick = async () => {
  if (!lastExport || locked()) return;
  const feeds = [];
  if ($('m-pub-fam').checked) feeds.push('famille');
  if ($('m-pub-perso').checked) feeds.push('perso');
  if (!feeds.length) { say('m-pub-msg', 'Choisissez au moins une destination.', 'error'); return; }
  busy = true; updateButtons();
  say('m-pub-msg', 'Envoi de la vidéo…');
  try {
    const tags = [...new Set($('m-pub-tags').value.split(/[\s,]+/).filter(Boolean).map((x) => '#' + x.replace(/^#+/, '')))].join(' ');
    await VG.cloud.publishCloudPost({ blob: lastExport.blob, mimeType: lastExport.mimeType, title: $('m-pub-title').value.trim() || project.title,
      caption: $('m-pub-caption').value.trim(), tags, feeds, trimStart: 0, trimEnd: null });
    say('m-pub-msg', 'Vidéo publiée. Retrouvez-la dans l’onglet RS Famille du site principal.', 'ok');
  } catch (e) { say('m-pub-msg', 'Échec de la publication : ' + e.message, 'error'); }
  busy = false; updateButtons();
};

window.addEventListener('pagehide', () => { if (saveTimer) persistNow(); if (stream) stream.getTracks().forEach((t) => t.stop()); });
window.addEventListener('beforeunload', (e) => { if (rec || exporting) { e.preventDefault(); e.returnValue = ''; } });

/* ---------- Démarrage ---------- */
async function init() {
  fillExportFormats();
  renderProject();
  renderTracks();
  requestAnimationFrame(frame);
  try {
    const list = await M.store.listProjects();
    let last = null; try { last = localStorage.getItem(LAST_KEY); } catch (e) { /* ignoré */ }
    let p = list.find((x) => x.id === last) || list[0];
    if (!p) { p = project; await M.store.saveProject(p); }
    await openProject(p);
    $('m-save-state').textContent = '✓ Enregistré sur cet appareil';
  } catch (e) {
    busy = false; updateButtons();
    $('m-save-state').textContent = 'Stockage local indisponible : ' + e.message;
  }
  fillDevices();
  const badge = $('app-badge'); badge.textContent = 'v0.7 · Prêt'; badge.className = 'badge ok';
  if (VG.cloud) {
    VG.cloud.onChange(renderCloud);
    VG.cloud.start().catch(() => renderCloud(null));
  } else renderCloud(null);
}

VG.musique = {
  engine,
  get project() { return project; },
  get tracks() { return tracks; },
  get lastExport() { return lastExport; },
  get recording() { return !!rec; },
  get exporting() { return !!exporting; },
  get busy() { return busy; },
};
init();
})();
