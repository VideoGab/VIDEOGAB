(function () {
'use strict';
const VG = (window.VideoGab = window.VideoGab || {});
// Point d'entrée VIDEOGAB
const { listClips, deleteClip, clipURL, fmtTime, fmtSize, fmtDate, escapeHTML } = VG;
const { createRecorder } = VG;
const { createEditor } = VG;
const { createSocial } = VG;

const $ = (id) => document.getElementById(id);

// Onglets
const tabs = [...document.querySelectorAll('.tab')];
function showTab(id) {
  tabs.forEach((t) => {
    const on = t.id === id;
    t.classList.toggle('active', on); t.setAttribute('aria-selected', on);
    const p = $(t.getAttribute('aria-controls')); p.hidden = !on; p.classList.toggle('active', on);
  });
}
tabs.forEach((t) => (t.onclick = () => showTab(t.id)));
if (location.hash === '#rs') showTab('tab-rs');

const noop = () => {};
let social = { setClipOptions: noop, loadDraft: noop, renderFeed: async () => {}, onUserChange: noop };
let editor = { setClipOptions: noop, load: async () => {} };
try { social = createSocial(); } catch (e) { console.error('Init RS simulé :', e); }
try { editor = createEditor({ onSendToSocial: (d) => { social.loadDraft(d); showTab('tab-rs'); } }); } catch (e) { console.error('Init montage :', e); }

// Profil actif (Mathieu / Gabriel / Gautier)
const userBox = $('user-switch');
function renderUsers() {
  const cur = VG.getActiveUser();
  userBox.querySelectorAll('button').forEach((b) => b.remove());
  VG.USERS.forEach((u) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'user-pill' + (u.id === cur.id ? ' active' : ''); b.dataset.user = u.id;
    b.setAttribute('aria-pressed', u.id === cur.id);
    b.style.setProperty('--uc', u.color);
    b.innerHTML = '<span class="pill-dot"></span>' + escapeHTML(u.name);
    b.onclick = () => VG.setActiveUser(u.id);
    userBox.appendChild(b);
  });
}
renderUsers();
window.addEventListener('videogab:user', () => { renderUsers(); refreshClips().catch(() => {}); social.onUserChange(); });

// Filmer
const live = $('live'), msg = $('rec-msg'), status = $('rec-status');
const camSel = $('cam-select'), micSel = $('mic-select'), camFilter = $('cam-filter');
const cdBox = $('countdown'), cdCheck = $('cd-enable');
const meterFill = $('meter-fill'), meterNote = $('meter-note');
camFilter.innerHTML = VG.FILTERS.map((f) => '<option value="' + f.id + '">' + f.label + '</option>').join('');
camFilter.onchange = () => { live.style.filter = VG.filterCss(camFilter.value); };

// Vu-mètre micro (Web Audio)
let meter = null;
function stopMeter() {
  if (meter) { clearInterval(meter.timer); try { meter.src.disconnect(); } catch (e) { /* ignoré */ } meter.ctx.close().catch(() => {}); }
  meter = null; meterFill.style.width = '0%'; meterNote.textContent = '';
}
function startMeter(stream) {
  stopMeter();
  if (!stream || !stream.getAudioTracks().length) { meterNote.textContent = 'Sans micro'; return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) { meterNote.textContent = 'Vu-mètre indisponible'; return; }
  try {
    const ctx = new AC();
    const src = ctx.createMediaStreamSource(stream);
    const an = ctx.createAnalyser(); an.fftSize = 1024; src.connect(an);
    const data = new Uint8Array(an.fftSize); let level = 0;
    const loop = () => {
      an.getByteTimeDomainData(data);
      let sum = 0; for (const v of data) { const x = (v - 128) / 128; sum += x * x; }
      const rms = Math.sqrt(sum / data.length);
      level = Math.max(Math.min(1, rms * 3), level * 0.85); // montée rapide, descente fluide
      meterFill.style.width = (level * 100).toFixed(1) + '%';
      meterFill.dataset.level = level.toFixed(3);
    };
    meter = { ctx, src, timer: setInterval(loop, 50) };
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  } catch (e) { console.warn('[VIDEOGAB v0.7] Vu-mètre :', e); meterNote.textContent = 'Vu-mètre indisponible'; }
}

// Compte à rebours 3-2-1
let cdTimer = null;
function cancelCountdown() { if (cdTimer) clearTimeout(cdTimer); cdTimer = null; cdBox.hidden = true; }
function countdown(n, done) {
  if (n === 0) { cancelCountdown(); done(); return; }
  cdBox.hidden = false; cdBox.textContent = String(n);
  cdBox.classList.remove('pop'); void cdBox.offsetWidth; cdBox.classList.add('pop');
  cdTimer = setTimeout(() => countdown(n - 1, done), 1000);
}
const btn = { cam: $('btn-cam'), start: $('btn-start'), pause: $('btn-pause'), stop: $('btn-stop') };
const say = (t, cls = '') => { msg.textContent = t; msg.className = 'msg ' + cls; };
{ const b0 = $('app-badge'); if (b0) { b0.textContent = 'v0.7 · Prêt'; b0.className = 'badge ok'; } }
window.addEventListener('error', (e) => { console.error('[VIDEOGAB v0.7] Erreur :', e.error || e.message); say('Erreur JS imprévue : ' + (e.message || e.error), 'error'); });
window.addEventListener('unhandledrejection', (e) => { console.error('[VIDEOGAB v0.7] Promesse rejetée :', e.reason); say('Erreur JS imprévue : ' + ((e.reason && e.reason.message) || e.reason), 'error'); });
const LABELS = { idle: 'Caméra inactive', live: 'Prêt', recording: 'Enregistrement', paused: 'En pause', saving: 'Sauvegarde…' };

const rec = createRecorder({
  onState: (s) => {
    if (s !== 'live') cancelCountdown();
    status.className = 'status ' + s; $('rec-label').textContent = LABELS[s] || s;
    btn.start.disabled = s !== 'live';
    btn.pause.disabled = !(s === 'recording' || s === 'paused');
    btn.stop.disabled = !(s === 'recording' || s === 'paused');
    btn.cam.disabled = s === 'recording' || s === 'paused' || s === 'saving';
    camSel.disabled = micSel.disabled = btn.cam.disabled;
    btn.cam.textContent = s === 'idle' ? 'Activer la caméra' : 'Couper la caméra';
    if (s === 'live' || s === 'idle') $('rec-timer').textContent = '00:00';
  },
  onTick: (sec) => ($('rec-timer').textContent = fmtTime(sec)),
  onSaved: (c) => { say('Rush sauvegardé (' + fmtTime(c.duration) + ', ' + fmtSize(c.size) + ').', 'ok'); refreshClips(c.id); },
  onError: (t) => say(t, 'error'),
});

async function fillDevices() {
  try {
    const { cams, mics } = await rec.listDevices();
    const opts = (l, n) => l.map((d, i) => '<option value="' + d.deviceId + '">' + escapeHTML(d.label || n + ' ' + (i + 1)) + '</option>').join('');
    const c = camSel.value, m = micSel.value;
    camSel.innerHTML = opts(cams, 'Caméra') || '<option value="">Aucune caméra</option>';
    micSel.innerHTML = opts(mics, 'Micro') || '<option value="">Aucun micro</option>';
    if (c) camSel.value = c; if (m) micSel.value = m;
  } catch { /* enumerateDevices indisponible */ }
}

async function openCam() {
  try {
    say('Demande d’accès à la caméra et au micro…');
    live.srcObject = await rec.openCamera(camSel.value, micSel.value);
    startMeter(live.srcObject);
    await fillDevices();
    if (rec.audioWarning) say(rec.audioWarning, 'error'); else say('Caméra active. Vous pouvez enregistrer.', 'ok');
  } catch (e) { say(e.message, 'error'); }
}
btn.cam.onclick = () => { console.info('[VIDEOGAB v0.7] Clic sur Activer la caméra'); if (rec.state === 'idle') { say('Demande d’accès à la caméra et au micro…'); openCam(); } else { cancelCountdown(); stopMeter(); rec.closeCamera(); live.srcObject = null; say(''); } };
camSel.onchange = micSel.onchange = () => { if (rec.state === 'live') openCam(); };
const doStart = () => { rec.start({ filter: VG.filterCss(camFilter.value), videoEl: live }); say('Enregistrement en cours…'); };
btn.start.onclick = () => {
  if (cdTimer || rec.state !== 'live') return;
  if (!cdCheck.checked) { doStart(); return; }
  btn.start.disabled = btn.cam.disabled = camSel.disabled = micSel.disabled = true;
  say('Préparez-vous…');
  countdown(3, () => { if (rec.state === 'live') doStart(); });
};
btn.pause.onclick = () => rec.togglePause();
btn.stop.onclick = () => rec.stop();
try { navigator.mediaDevices?.addEventListener?.('devicechange', fillDevices); } catch (e) { /* ignoré */ }

// Liste des rushs
const userTag = (id) => { const u = VG.getUser(id); return u ? '<span class="user-tag" style="--uc:' + u.color + '"><span class="pill-dot"></span>' + escapeHTML(u.name) + '</span>' : '<span class="user-tag">?</span>'; };
async function refreshClips(selectId) {
  let clips = [];
  try {
    const me = VG.getActiveUser().id;
    clips = await listClips();
    if (!$('show-all-clips').checked) clips = clips.filter((c) => c.authorId === me);
  } catch (e) { say('Stockage local indisponible : ' + e.message, 'error'); }
  const ul = $('clip-list');
  ul.innerHTML = clips.length ? clips.map((c) =>
    '<li class="clip" data-id="' + c.id + '"><video src="' + clipURL(c) + '#t=0.1" preload="metadata" muted playsinline></video>' +
    '<div class="info"><strong>' + escapeHTML(c.title) + '</strong>' + userTag(c.authorId) + '<span>' + fmtTime(c.duration) + ' · ' + fmtSize(c.size) + ' · ' + fmtDate(c.createdAt) + '</span>' +
    '<div class="row"><button class="btn small" data-act="play">▶ Lire</button><button class="btn small primary" data-act="edit">Monter</button>' +
    '<button class="btn small danger" data-act="del">Supprimer</button></div></div></li>').join('')
    : '<li class="empty">Aucun rush enregistré pour l’instant.</li>';
  editor.setClipOptions(clips, selectId);
  social.setClipOptions(clips);
}
$('clip-list').onclick = async (e) => {
  const b = e.target.closest('button[data-act]'); if (!b) return;
  const li = b.closest('.clip'), id = li.dataset.id, v = li.querySelector('video');
  if (b.dataset.act === 'play') { v.muted = false; v.controls = true; v.paused ? v.play() : v.pause(); }
  else if (b.dataset.act === 'edit') { await editor.load(id); showTab('tab-monter'); }
  else if (confirm('Supprimer définitivement ce rush ?')) { await deleteClip(id); refreshClips(); social.renderFeed(); }
};

$('show-all-clips').onchange = () => refreshClips();
if (!window.isSecureContext) say('Attention : ouvrez le site en HTTPS ou via http://localhost pour accéder à la caméra.', 'error');
fillDevices().catch((e) => console.warn(e));
refreshClips().catch((e) => say('Stockage local indisponible : ' + e.message, 'error'));
if (VG.cloud) VG.cloud.start().catch((e) => console.warn('[VIDEOGAB v0.7] Synchro :', e));
Promise.resolve().then(() => social.renderFeed()).catch((e) => console.warn('Fil simulé :', e));
const badge = $('app-badge');
if (badge) { badge.textContent = 'v0.7 · Prêt'; badge.className = 'badge ok'; }
console.info('[VIDEOGAB v0.7] Application initialisée');
})();
