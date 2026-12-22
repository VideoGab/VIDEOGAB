(function () {
'use strict';
const VG = (window.VideoGab = window.VideoGab || {});
// Capture caméra/micro et enregistrement MediaRecorder
const { saveClip, uid } = VG;

const MIME_CANDIDATES = [
  'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm;codecs=h264,opus',
  'video/webm', 'video/mp4;codecs=avc1,mp4a', 'video/mp4',
];
function bestMimeType() {
  if (typeof MediaRecorder === 'undefined') return null;
  return MIME_CANDIDATES.find((t) => MediaRecorder.isTypeSupported(t)) || '';
}

function errorMessage(err) {
  if (!window.isSecureContext) return "Accès caméra impossible : le site doit être ouvert en HTTPS ou sur http://localhost.";
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return "Ce navigateur ne permet pas l'accès à la caméra.";
  switch (err && err.name) {
    case 'NotAllowedError': case 'SecurityError': return "Permission refusée : autorisez la caméra et le micro dans les réglages du navigateur, puis réessayez.";
    case 'NotFoundError': case 'OverconstrainedError': return "Aucune caméra (ou micro) détectée. Branchez un périphérique et réessayez.";
    case 'NotReadableError': return "La caméra est déjà utilisée par une autre application.";
    default: return 'Erreur caméra : ' + ((err && err.message) || err);
  }
}

function createRecorder({ onState, onTick, onSaved, onError }) {
  let stream = null, recorder = null, chunks = [], audioWarning = '';
  let drawTimer = null, canvasStream = null;
  let elapsed = 0, segStart = 0, timer = null, state = 'idle';

  const setState = (s) => { state = s; onState && onState(s); };
  const now = () => performance.now();
  const currentMs = () => elapsed + (state === 'recording' ? now() - segStart : 0);
  const startTick = () => { stopTick(); timer = setInterval(() => onTick && onTick(currentMs() / 1000), 200); };
  const stopTick = () => { if (timer) clearInterval(timer); timer = null; };

  async function listDevices() {
    const list = await navigator.mediaDevices.enumerateDevices();
    return { cams: list.filter((d) => d.kind === 'videoinput'), mics: list.filter((d) => d.kind === 'audioinput') };
  }

  async function openCamera(camId, micId) {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error(errorMessage());
    closeCamera();
    audioWarning = '';
    const video = camId ? { deviceId: { exact: camId } } : { width: { ideal: 1280 }, height: { ideal: 720 } };
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video, audio: micId ? { deviceId: { exact: micId } } : true });
    } catch (e) {
      // Webcam sans micro (ou micro indisponible) : nouvel essai en vidéo seule
      if (e && ['NotFoundError', 'OverconstrainedError', 'NotReadableError'].includes(e.name)) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
          audioWarning = 'Caméra active sans micro : la vidéo sera enregistrée sans son.';
          console.warn('[VIDEOGAB v0.5] Micro indisponible (' + e.name + '), vidéo seule.');
        } catch (e2) { throw new Error(errorMessage(e2)); }
      } else throw new Error(errorMessage(e));
    }
    setState('live');
    return stream;
  }

  function stopDraw() {
    if (drawTimer) clearInterval(drawTimer);
    drawTimer = null;
    if (canvasStream) canvasStream.getVideoTracks().forEach((t) => t.stop());
    canvasStream = null;
  }

  // Flux filtré : dessin de la vidéo en direct sur un canvas hors-écran avec ctx.filter
  function filteredStream(videoEl, css) {
    const canvas = document.createElement('canvas');
    canvas.width = videoEl.videoWidth || 1280;
    canvas.height = videoEl.videoHeight || 720;
    const ctx = canvas.getContext('2d');
    const draw = () => { ctx.filter = css; ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height); };
    draw();
    drawTimer = setInterval(draw, 1000 / 30); // setInterval : continue même si l'onglet n'est pas au premier plan
    canvasStream = canvas.captureStream(30);
    const out = new MediaStream(canvasStream.getVideoTracks());
    stream.getAudioTracks().forEach((t) => out.addTrack(t));
    return out;
  }

  function closeCamera() {
    stopDraw();
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    if (state !== 'idle') setState('idle');
  }

  function start(opts = {}) {
    if (!stream) return;
    const css = opts.filter && opts.filter !== 'none' ? opts.filter : null;
    const mimeType = bestMimeType();
    if (mimeType === null) { onError && onError("MediaRecorder n'est pas pris en charge par ce navigateur."); return; }
    chunks = []; elapsed = 0;
    const source = css && opts.videoEl ? filteredStream(opts.videoEl, css) : stream;
    recorder = new MediaRecorder(source, mimeType ? { mimeType } : undefined);
    recorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    recorder.onerror = (e) => onError && onError("Erreur d'enregistrement : " + (e.error?.message || ''));
    recorder.onstop = async () => {
      stopTick(); stopDraw();
      const type = recorder.mimeType || mimeType || 'video/webm';
      const blob = new Blob(chunks, { type });
      chunks = [];
      const clip = { id: uid(), title: 'Rush du ' + new Date().toLocaleString('fr-FR'), createdAt: Date.now(), authorId: (VG.getActiveUser ? VG.getActiveUser().id : 'gabriel'),
        duration: elapsed / 1000, mimeType: type, size: blob.size, blob };
      try { await saveClip(clip); onSaved && onSaved(clip); }
      catch (e) { onError && onError('Sauvegarde impossible : ' + e.message); }
      setState(stream ? 'live' : 'idle');
    };
    recorder.start(1000);
    segStart = now(); setState('recording'); startTick();
  }

  function togglePause() {
    if (!recorder) return;
    if (recorder.state === 'recording') { recorder.pause(); elapsed += now() - segStart; setState('paused'); onTick && onTick(elapsed / 1000); }
    else if (recorder.state === 'paused') { recorder.resume(); segStart = now(); setState('recording'); }
  }

  function stop() {
    if (!recorder || recorder.state === 'inactive') return;
    if (recorder.state === 'recording') elapsed += now() - segStart;
    setState('saving');
    recorder.stop();
  }

  return { listDevices, openCamera, closeCamera, start, togglePause, stop, get state() { return state; }, get audioWarning() { return audioWarning; } };
}

Object.assign(VG, { bestMimeType, errorMessage, createRecorder });
})();
