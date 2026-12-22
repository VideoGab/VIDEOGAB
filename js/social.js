(function () {
'use strict';
const VG = (window.VideoGab = window.VideoGab || {});
// Réseaux sociaux SIMULÉS 100 % locaux (3 RS perso + RS familial) — aucune requête réseau
const { listPosts, savePost, deletePost, getPost, getClip, clipURL, uid, fmtDate, escapeHTML, getUser, getActiveUser, feedLabel } = VG;

const $ = (id) => document.getElementById(id);
const parseTags = (s) => [...new Set(String(s || '').split(/[\s,]+/).filter(Boolean).map((t) => '#' + t.replace(/^#+/, '')))];
const avatar = (u) => '<span class="avatar" style="background:' + (u ? u.color : '#64748b') + '">' + escapeHTML(u ? u.initials : '?') + '</span>';

function bindTrim(video, start, end) {
  start = +start || 0;
  video.addEventListener('loadedmetadata', () => { video.currentTime = start; }, { once: true });
  video.addEventListener('play', () => { if (video.currentTime < start || (end && video.currentTime >= end)) video.currentTime = start; });
  if (end) video.addEventListener('timeupdate', () => { if (video.currentTime >= end) video.pause(); });
}
const wireVideos = (root) => root.querySelectorAll('video').forEach((v) => bindTrim(v, v.dataset.s, v.dataset.e ? +v.dataset.e : null));

async function postHTML(p, { preview = false, me, sharedGroups } = {}) {
  const clip = p.clipId ? await getClip(p.clipId) : null;
  const author = getUser(p.authorId);
  const vid = clip ? '<video controls playsinline preload="metadata" src="' + clipURL(clip) + '" data-s="' + (p.trimStart || 0) + '" data-e="' + (p.trimEnd || '') + '"></video>'
    : '<p class="empty">Vidéo introuvable (rush supprimé ?)</p>';
  const feeds = preview ? p.feeds : [p.feed];
  const badges = (feeds || []).map((f) => '<span class="feed-badge ' + (f === 'famille' ? 'fam' : '') + '">' + escapeHTML(feedLabel(f)) + '</span>').join(' ');
  let html = '<article class="post" data-id="' + (p.id || '') + '">' +
    '<div class="head">' + avatar(author) + '<span><strong>' + escapeHTML(author ? author.name : 'Inconnu') + '</strong> <span class="handle">' + escapeHTML(author ? author.handle : '') + '</span><br>' +
    (preview ? 'brouillon' : fmtDate(p.createdAt)) + '</span><span class="spacer"></span>' + badges + '</div>' +
    '<strong>' + escapeHTML(p.title || 'Sans titre') + '</strong>' + vid +
    '<p>' + escapeHTML(p.caption || '') + '</p>' +
    '<div class="tags">' + escapeHTML((p.tags || []).join(' ')) + '</div>';
  if (!preview) {
    const liked = p.likes.includes(me.id);
    const likers = p.likes.map((id) => (getUser(id) || {}).name || id).join(', ');
    const canShare = p.feed !== 'famille' && !sharedGroups.has(p.groupId);
    const mine = p.authorId === me.id;
    html += '<div class="row actions">' +
      '<button class="btn small like' + (liked ? ' on' : '') + '" data-act="like" title="' + escapeHTML(likers) + '">' + (liked ? '❤️' : '🤍') + ' J\'aime · ' + p.likes.length + '</button>' +
      (canShare ? '<button class="btn small" data-act="share">🏠 Partager sur le RS Familial</button>' : '') +
      (mine ? '<button class="btn small" data-act="edit">Modifier</button><button class="btn small danger" data-act="del">Supprimer</button>' : '') +
      '</div>' +
      '<div class="comments"><ul>' + p.comments.map((c) => {
        const u = getUser(c.authorId);
        return '<li>' + avatar(u) + '<div><strong>' + escapeHTML(u ? u.name : '?') + '</strong> <span class="handle">' + fmtDate(c.createdAt) + '</span><br>' + escapeHTML(c.text) +
          (c.authorId === me.id ? ' <button class="link" data-act="delc" data-cid="' + c.id + '">supprimer</button>' : '') + '</div></li>';
      }).join('') + '</ul>' +
      '<form class="comment-form"><input type="text" name="c" maxlength="500" placeholder="Commenter en tant que ' + escapeHTML(me.name) + '…" aria-label="Commentaire"><button class="btn small" type="submit">Envoyer</button></form></div>';
  }
  return html + '</article>';
}

function createSocial() {
  const form = $('rs-form'), clipSel = $('rs-clip'), feed = $('rs-feed'), preview = $('rs-preview'), tabs = $('rs-feeds');
  const f = { id: $('rs-edit-id'), title: $('rs-title'), caption: $('rs-caption'), tags: $('rs-tags'), ts: $('rs-trim-start'), te: $('rs-trim-end'),
    perso: $('rs-dest-perso'), fam: $('rs-dest-famille') };
  let currentFeed = 'famille';

  const me = () => getActiveUser();
  const destFeeds = () => { const u = me(), out = []; if (f.perso.checked) out.push(u.id); if (f.fam.checked) out.push('famille'); return out; };
  const draft = () => ({ id: f.id.value || null, clipId: clipSel.value, title: f.title.value.trim(), caption: f.caption.value.trim(),
    tags: parseTags(f.tags.value), trimStart: +f.ts.value || 0, trimEnd: f.te.value ? +f.te.value : null, authorId: me().id, feeds: destFeeds() });

  function renderIdentity() {
    const u = me();
    $('rs-as').innerHTML = avatar(u) + ' <strong>' + escapeHTML(u.name) + '</strong> <span class="handle">' + escapeHTML(u.handle) + '</span>';
    $('rs-dest-perso-label').textContent = 'Mon RS personnel (RS de ' + u.name + ')';
    tabs.querySelectorAll('button').forEach((b) => {
      b.classList.toggle('active', b.dataset.feed === currentFeed);
      b.setAttribute('aria-pressed', b.dataset.feed === currentFeed);
    });
  }

  let pv = 0;
  async function renderPreview() {
    const n = ++pv; const html = await postHTML(draft(), { preview: true });
    if (n !== pv) return;
    preview.innerHTML = html; wireVideos(preview);
  }
  async function renderFeed() {
    renderIdentity();
    const all = await listPosts();
    const sharedGroups = new Set(all.filter((p) => p.feed === 'famille').map((p) => p.groupId));
    const posts = all.filter((p) => p.feed === currentFeed);
    $('rs-feed-title').textContent = currentFeed === 'famille' ? '🏠 RS Familial (commun)' : '👤 ' + feedLabel(currentFeed);
    feed.innerHTML = posts.length ? (await Promise.all(posts.map((p) => postHTML(p, { me: me(), sharedGroups })))).join('')
      : '<p class="empty">Aucune publication dans ce fil pour l’instant.</p>';
    wireVideos(feed);
  }
  function resetDraft() {
    form.reset(); f.id.value = ''; f.ts.value = '0'; f.te.value = '';
    f.perso.disabled = f.fam.disabled = false;
    $('rs-publish').textContent = 'Publier'; renderPreview();
  }

  tabs.onclick = (e) => { const b = e.target.closest('button[data-feed]'); if (!b) return; currentFeed = b.dataset.feed; renderFeed(); };
  let tmr;
  form.addEventListener('input', () => { clearTimeout(tmr); tmr = setTimeout(renderPreview, 250); });
  form.addEventListener('change', () => renderPreview());
  clipSel.addEventListener('change', () => { f.ts.value = '0'; f.te.value = ''; });
  $('rs-reset').onclick = resetDraft;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const d = draft();
    if (!d.clipId) { alert('Choisissez une vidéo.'); return; }
    if (d.id) {
      const old = await getPost(d.id);
      if (old) await savePost({ ...old, clipId: d.clipId, title: d.title, caption: d.caption, tags: d.tags, trimStart: d.trimStart, trimEnd: d.trimEnd });
    } else {
      if (!d.feeds.length) { alert('Choisissez au moins une destination (RS personnel et/ou RS Familial).'); return; }
      const groupId = uid(), createdAt = Date.now();
      for (const fd of d.feeds) {
        await savePost({ id: uid(), groupId, clipId: d.clipId, title: d.title, caption: d.caption, tags: d.tags, trimStart: d.trimStart, trimEnd: d.trimEnd,
          authorId: d.authorId, feed: fd, likes: [], comments: [], createdAt });
      }
      if (!d.feeds.includes(currentFeed)) currentFeed = d.feeds[0];
    }
    resetDraft(); renderFeed();
  };

  feed.addEventListener('submit', async (e) => {
    const fm = e.target.closest('.comment-form'); if (!fm) return;
    e.preventDefault();
    const text = fm.c.value.trim(); if (!text) return;
    const p = await getPost(fm.closest('.post').dataset.id); if (!p) return;
    p.comments.push({ id: uid(), authorId: me().id, text, createdAt: Date.now() });
    await savePost(p); renderFeed();
  });
  feed.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]'); if (!btn) return;
    const id = btn.closest('.post').dataset.id;
    const p = await getPost(id); if (!p) return;
    const act = btn.dataset.act, u = me();
    if (act === 'like') {
      p.likes = p.likes.includes(u.id) ? p.likes.filter((x) => x !== u.id) : [...p.likes, u.id];
      await savePost(p);
    } else if (act === 'share') {
      await savePost({ ...p, id: uid(), feed: 'famille', likes: [], comments: [], sharedBy: u.id, createdAt: Date.now() });
    } else if (act === 'delc') {
      p.comments = p.comments.filter((c) => c.id !== btn.dataset.cid); await savePost(p);
    } else if (act === 'del') {
      if (!confirm('Supprimer cette publication simulée ?')) return;
      await deletePost(id);
    } else if (act === 'edit') {
      f.id.value = p.id; clipSel.value = p.clipId; f.title.value = p.title; f.caption.value = p.caption;
      f.tags.value = (p.tags || []).join(' '); f.ts.value = p.trimStart || 0; f.te.value = p.trimEnd ?? '';
      f.perso.disabled = f.fam.disabled = true;
      $('rs-publish').textContent = 'Enregistrer la modification'; renderPreview(); form.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    renderFeed();
  });

  function setClipOptions(clips) {
    const cur = clipSel.value;
    clipSel.innerHTML = clips.length ? clips.map((c) => '<option value="' + c.id + '">' + escapeHTML(c.title) + ' — ' + escapeHTML((getUser(c.authorId) || {}).name || '') + '</option>').join('') : '<option value="">Aucun rush</option>';
    if (clips.some((c) => c.id === cur)) clipSel.value = cur;
    renderPreview();
  }
  function loadDraft({ clipId, title, trimStart, trimEnd }) {
    resetDraft(); clipSel.value = clipId; f.title.value = title || '';
    f.ts.value = trimStart || 0; f.te.value = trimEnd ?? ''; renderPreview();
  }
  function onUserChange() { renderPreview(); renderFeed(); }

  return { setClipOptions, loadDraft, renderFeed, onUserChange };
}

Object.assign(VG, { createSocial });
})();
