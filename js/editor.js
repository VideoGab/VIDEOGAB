(function () {
'use strict';
const VG = (window.VideoGab = window.VideoGab || {});
// Montage basique : découpage début/fin et export .webm
const { getClip, clipURL, fmtTime } = VG;
const { bestMimeType, FILTERS, filterCss } = VG;

const $ = (id) => document.getElementById(id);

// Certains navigateurs renvoient duration = Infinity pour les webm de MediaRecorder
function resolveDuration(video) {
  return new Promise((resolve) => {
    if (isFinite(video.duration) && video.duration > 0) return resolve(video.duration);
    const onUpd = () => {
      if (isFinite(video.duration)) { video.removeEventListener('timeupdate', onUpd); video.currentTime = 0; resolve(video.duration); }
    };
    video.addEventListener('timeupdate', onUpd);
    video.currentTime = 1e7;
  });
}

function createEditor({ onSendToSocial }) {
  const video = $('ed-video'), sel = $('ed-clip');
  const sR = $('ed-start-range'), eR = $('ed-end-range'), sN = $('ed-start'), eN = $('ed-end');
  const msg = $('ed-msg'), prog = $('ed-progress'), title = $('ed-title');
  let lastExport = null;
  let clip = null, duration = 0, trimStart = 0, trimEnd = 0, bounded = false, exporting = false;

  const say = (t, cls = '') => { msg.textContent = t; msg.className = 'msg ' + cls; };
  const sync = () => {
    sR.value = sN.value = trimStart.toFixed(1);
    eR.value = eN.value = trimEnd.toFixed(1);
  };
  const setTrim = (s, e) => {
    s = Math.max(0, Math.min(+s || 0, duration));
    e = Math.max(0, Math.min(isNaN(+e) ? duration : +e, duration));
    if (e - s < 0.1) { if (s === trimStart) s = Math.max(0, e - 0.1); else e = Math.min(duration, s + 0.1); }
    trimStart = s; trimEnd = e; sync();
  };

  sR.oninput = () => setTrim(sR.value, trimEnd);
  eR.oninput = () => setTrim(trimStart, eR.value);
  sN.onchange = () => setTrim(sN.value, trimEnd);
  eN.onchange = () => setTrim(trimStart, eN.value);
  $('ed-mark-start').onclick = () => setTrim(video.currentTime, trimEnd);
  $('ed-mark-end').onclick = () => setTrim(trimStart, video.currentTime);
  $('ed-play').onclick = () => { if (!clip) return; bounded = true; video.currentTime = trimStart; video.play(); };
  video.addEventListener('timeupdate', () => {
    if (bounded && !exporting && video.currentTime >= trimEnd) { video.pause(); bounded = false; }
  });
  sel.onchange = () => load(sel.value);
  const fSel = $('ed-filter');
  fSel.innerHTML = FILTERS.map((f) => '<option value="' + f.id + '">' + f.label + '</option>').join('');
  const curCss = () => filterCss(fSel.value);
  fSel.onchange = () => { video.style.filter = curCss(); };

  function setClipOptions(clips, selectedId) {
    const cur = selectedId || sel.value;
    sel.innerHTML = clips.length ? clips.map((c) => '<option value="' + c.id + '">' + c.title.replace(/</g, '&lt;') + ' — ' + ((VG.getUser(c.authorId) || {}).name || '?') + ' (' + fmtTime(c.duration) + ')</option>').join('')
      : '<option value="">Aucun rush — filmez d’abord</option>';
    if (cur && clips.some((c) => c.id === cur)) sel.value = cur;
    if (sel.value !== (clip && clip.id)) load(sel.value);
  }

  async function load(id) {
    clip = id ? await getClip(id) : null;
    if (!clip) { video.removeAttribute('src'); video.load(); duration = 0; setTrim(0, 0); return; }
    sel.value = clip.id;
    title.value = clip.title;
    video.src = clipURL(clip);
    await new Promise((r) => video.addEventListener('loadedmetadata', r, { once: true }));
    duration = await resolveDuration(video);
    if (!isFinite(duration) || duration <= 0) duration = clip.duration || 0;
    for (const r of [sR, eR]) r.max = duration.toFixed(1);
    sN.max = eN.max = duration.toFixed(1);
    trimStart = 0; trimEnd = duration; sync();
    say('Rush chargé : ' + fmtTime(duration));
  }

  const fileName = () => (title.value.trim() || 'videogab-clip').replace(/[^\w\-àâäéèêëîïôöùûüç ]+/gi, '').replace(/\s+/g, '_') + '.webm';
  const download = (blob) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = fileName();
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };

  async function exportTrim() {
    if (!clip || exporting) return;
    const css = curCss();
    const full = trimStart <= 0.05 && trimEnd >= duration - 0.05;
    if (full && css === 'none') { download(clip.blob); say('Export direct du rush complet (sans perte).', 'ok'); return; }

    // Ré-enregistrement en temps réel (découpe et/ou filtre gravé via canvas)
    const cap = video.captureStream ? video.captureStream.bind(video) : video.mozCaptureStream?.bind(video);
    const canCanvas = !!HTMLCanvasElement.prototype.captureStream;
    if (typeof MediaRecorder === 'undefined' || (!cap && !canCanvas)) {
      download(clip.blob);
      say("Découpe/filtre impossible dans ce navigateur : le rush d'origine a été exporté à la place.", 'error');
      return;
    }
    exporting = true; prog.hidden = false; prog.value = 0;
    say('Export en cours (temps réel)…' + (css !== 'none' ? ' Filtre : ' + fSel.options[fSel.selectedIndex].text : ''));
    let drawTimer = null, canvasStream = null;
    try {
      video.pause(); video.muted = false;
      video.currentTime = trimStart;
      await new Promise((r) => video.addEventListener('seeked', r, { once: true }));
      let stream;
      if (css === 'none' && cap) stream = cap();
      else {
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth || 1280; canvas.height = video.videoHeight || 720;
        const ctx = canvas.getContext('2d');
        const draw = () => { ctx.filter = css; ctx.drawImage(video, 0, 0, canvas.width, canvas.height); };
        draw(); drawTimer = setInterval(draw, 1000 / 30);
        canvasStream = canvas.captureStream(30);
        stream = new MediaStream(canvasStream.getVideoTracks());
        if (cap) { try { cap().getAudioTracks().forEach((t) => stream.addTrack(t)); } catch (e) { console.warn('Audio non capturé :', e); } }
      }
      const mime = bestMimeType();
      const rec = new MediaRecorder(stream, mime && mime.startsWith('video/webm') ? { mimeType: mime } : undefined);
      const chunks = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      const done = new Promise((r) => (rec.onstop = r));
      const watch = setInterval(() => {
        prog.value = Math.min(100, ((video.currentTime - trimStart) / (trimEnd - trimStart)) * 100);
        if (video.currentTime >= trimEnd || video.ended) { video.pause(); clearInterval(watch); if (rec.state !== 'inactive') rec.stop(); }
      }, 50);
      rec.start(250);
      await video.play();
      await done;
      prog.value = 100;
      const out = new Blob(chunks, { type: 'video/webm' });
      lastExport = out;
      download(out);
      say('Export terminé (' + fmtTime(trimEnd - trimStart) + (css !== 'none' ? ', filtre gravé' : '') + ').', 'ok');
    } catch (e) {
      say('Échec de l’export : ' + e.message, 'error');
    } finally {
      if (drawTimer) clearInterval(drawTimer);
      if (canvasStream) canvasStream.getTracks().forEach((t) => t.stop());
      exporting = false; setTimeout(() => (prog.hidden = true), 1500);
    }
  }
  $('ed-export').onclick = exportTrim;
  $('ed-to-rs').onclick = () => {
    if (!clip) { say('Choisissez d’abord un rush.', 'error'); return; }
    onSendToSocial && onSendToSocial({ clipId: clip.id, title: title.value.trim() || clip.title, trimStart,
      trimEnd: trimEnd >= duration - 0.05 ? null : trimEnd });
  };

  return { setClipOptions, load, get lastExport() { return lastExport; }, get exporting() { return exporting; } };
}

Object.assign(VG, { createEditor });
})();
