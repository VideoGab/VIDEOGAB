(function () {
'use strict';
const VG = (window.VideoGab = window.VideoGab || {});
// Réseaux sociaux SIMULÉS 100 % locaux (3 RS perso + RS familial) — aucune requête réseau
const { listPosts, savePost, deletePost, getPost, getClip, clipURL, uid, fmtDate, escapeHTML, getUser, getActiveUser, feedLabel } = VG;
const cloud = VG.cloud;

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
  let cloudMode = false; // true quand connecté ET membre de la famille
  let members = [];
  let cloudPosts = [];
  const cloudSay = (t, cls = '') => { const m = $('cloud-msg'); if (m) { m.textContent = t; m.className = 'msg ' + cls; } };
  const rsSay = (t, cls = '') => { const m = $('rs-msg'); if (m) { m.textContent = t; m.className = 'msg ' + cls; } };

  const me = () => getActiveUser();
  const destFeeds = () => { const u = me(), out = []; if (f.perso.checked) out.push(u.id); if (f.fam.checked) out.push('famille'); return out; };
  const draft = () => ({ id: f.id.value || null, clipId: clipSel.value, title: f.title.value.trim(), caption: f.caption.value.trim(),
    tags: parseTags(f.tags.value), trimStart: +f.ts.value || 0, trimEnd: f.te.value ? +f.te.value : null, authorId: me().id, feeds: destFeeds() });

  const cloudAuthor = (m) => m ? { name: m.display_name, handle: m.handle, color: m.color, initials: (m.display_name || '?').slice(0, 2) } : null;

  function renderIdentity() {
    const cm = cloudMode && cloud.state().member;
    const u = cm ? cloudAuthor(cm) : me();
    $('rs-as').innerHTML = avatar(u) + ' <strong>' + escapeHTML(u.name) + '</strong> <span class="handle">' + escapeHTML(u.handle) + '</span>' + (cm ? ' <span class="feed-badge fam">☁️ en ligne</span>' : '');
    $('rs-dest-perso-label').textContent = 'Mon RS personnel (RS de ' + u.name + ')';
    tabs.querySelectorAll('button').forEach((b) => {
      b.classList.toggle('active', b.dataset.feed === currentFeed);
      b.setAttribute('aria-pressed', b.dataset.feed === currentFeed);
    });
  }

  let pv = 0;
  async function renderPreview() {
    const n = ++pv;
    const d = draft();
    if (cloudMode) d.feeds = [f.perso.checked ? 'perso' : null, f.fam.checked ? 'famille' : null].filter(Boolean);
    let html = await postHTML(d, { preview: true });
    if (cloudMode) {
      html = html.replace('RS de perso', 'RS de ' + escapeHTML(cloud.state().member.display_name));
      const cm = cloudAuthor(cloud.state().member);
      html = html.replace(/<span class="avatar"[^>]*>[^<]*<\/span>/, avatar(cm)).replace(/<strong>[^<]*<\/strong> <span class="handle">[^<]*<\/span>/, '<strong>' + escapeHTML(cm.name) + '</strong> <span class="handle">' + escapeHTML(cm.handle) + '</span>');
    }
    if (n !== pv) return;
    preview.innerHTML = html; wireVideos(preview);
  }
  function renderCloudTabs() {
    const meId = cloud.state().member.user_id;
    tabs.innerHTML = '<button type="button" data-feed="famille">🏠 RS Familial (en ligne)</button>' +
      members.map((m) => '<button type="button" data-feed="' + m.user_id + '">👤 RS de ' + escapeHTML(m.display_name) + (m.user_id === meId ? ' (moi)' : '') + '</button>').join('');
  }
  function renderLocalTabs() {
    tabs.innerHTML = '<button type="button" data-feed="famille">🏠 RS Familial (commun)</button>' +
      VG.USERS.map((u) => '<button type="button" data-feed="' + u.id + '">👤 RS de ' + escapeHTML(u.name) + '</button>').join('');
  }
  const cloudFeedLabel = (fd) => fd === 'famille' ? 'RS Familial' : 'RS de ' + ((members.find((m) => m.user_id === fd) || {}).display_name || '…');

  function cloudPostHTML(p) {
    const meId = cloud.state().member.user_id;
    const a = cloudAuthor(p.author);
    const vid = p.videoUrl ? '<video controls playsinline preload="metadata" src="' + escapeHTML(p.videoUrl) + '" data-s="' + (p.trim_start || 0) + '" data-e="' + (p.trim_end || '') + '"></video>'
      : '<p class="empty">Vidéo indisponible</p>';
    const liked = p.likes.includes(meId);
    const likers = p.likes.map((id) => (members.find((m) => m.user_id === id) || {}).display_name || '').filter(Boolean).join(', ');
    const mine = p.author_id === meId;
    const tags = String(p.tags || '').split(/\s+/).filter(Boolean).join(' ');
    return '<article class="post cloud-post" data-id="' + p.id + '">' +
      '<div class="head">' + avatar(a) + '<span><strong>' + escapeHTML(a ? a.name : 'Membre') + '</strong> <span class="handle">' + escapeHTML(a ? a.handle : '') + '</span><br>' +
      fmtDate(p.created_at) + '</span><span class="spacer"></span><span class="feed-badge ' + (p.feed === 'famille' ? 'fam' : '') + '">' + escapeHTML(cloudFeedLabel(p.feed)) + '</span></div>' +
      '<strong>' + escapeHTML(p.title || 'Sans titre') + '</strong>' + vid +
      '<p>' + escapeHTML(p.caption || '') + '</p><div class="tags">' + escapeHTML(tags) + '</div>' +
      '<div class="row actions">' +
      '<button class="btn small like' + (liked ? ' on' : '') + '" data-cact="like" title="' + escapeHTML(likers) + '">' + (liked ? '❤️' : '🤍') + ' J\'aime · ' + p.likes.length + '</button>' +
      (mine && p.feed !== 'famille' && !p.inFamily ? '<button class="btn small" data-cact="share">🏠 Partager sur le RS Familial</button>' : '') +
      (mine ? '<button class="btn small danger" data-cact="del">Supprimer</button>' : '') +
      '</div><div class="comments"><ul>' + p.comments.map((c) => {
        const cu = cloudAuthor(c.author);
        return '<li>' + avatar(cu) + '<div><strong>' + escapeHTML(cu ? cu.name : 'Membre') + '</strong> <span class="handle">' + fmtDate(c.created_at) + '</span><br>' + escapeHTML(c.body) +
          (c.author_id === meId ? ' <button class="link" data-cact="delc" data-cid="' + c.id + '">supprimer</button>' : '') + '</div></li>';
      }).join('') + '</ul>' +
      '<form class="comment-form"><input type="text" name="c" maxlength="500" placeholder="Commenter en tant que ' + escapeHTML(cloud.state().member.display_name) + '…" aria-label="Commentaire"><button class="btn small" type="submit">Envoyer</button></form></div></article>';
  }

  async function renderCloudFeed() {
    renderIdentity();
    try {
      members = await cloud.listMembers();
      if (currentFeed !== 'famille' && !members.some((m) => m.user_id === currentFeed)) currentFeed = 'famille';
      renderCloudTabs(); renderIdentity();
      $('rs-feed-title').textContent = currentFeed === 'famille' ? '🏠 RS Familial (en ligne)' : '👤 ' + cloudFeedLabel(currentFeed) + ' (en ligne)';
      cloudPosts = await cloud.listCloudPosts(currentFeed, members);
      feed.innerHTML = cloudPosts.length ? cloudPosts.map(cloudPostHTML).join('') : '<p class="empty">Aucune publication dans ce fil pour l’instant.</p>';
      wireVideos(feed);
    } catch (e) { feed.innerHTML = '<p class="msg error">' + escapeHTML(e.message) + '</p>'; }
  }

  async function renderFeed() {
    if (cloudMode) return renderCloudFeed();
    if (!tabs.querySelector('[data-feed="mathieu"]')) { renderLocalTabs(); if (!['famille', 'mathieu', 'gabriel', 'gautier'].includes(currentFeed)) currentFeed = 'famille'; }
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
    if (cloudMode && !d.id) {
      if (!f.perso.checked && !f.fam.checked) { alert('Choisissez au moins une destination (RS personnel et/ou RS Familial).'); return; }
      const clip = await getClip(d.clipId);
      if (!clip) { alert('Vidéo introuvable.'); return; }
      const feeds = []; if (f.perso.checked) feeds.push('perso'); if (f.fam.checked) feeds.push('famille');
      const btn = $('rs-publish'); btn.disabled = true; rsSay('☁️ Envoi de la vidéo en ligne…');
      try {
        await cloud.publishCloudPost({ blob: clip.blob, mimeType: clip.mimeType, title: d.title || clip.title, caption: d.caption, tags: d.tags.join(' '),
          feeds, trimStart: d.trimStart, trimEnd: d.trimEnd });
        currentFeed = feeds.includes('famille') ? 'famille' : cloud.state().member.user_id;
        resetDraft(); rsSay('☁️ Publié en ligne : visible par toute la famille connectée.', 'ok');
        await renderFeed();
      } catch (e) { rsSay('Échec de la publication en ligne : ' + e.message, 'error'); }
      finally { btn.disabled = false; }
      return;
    }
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
    if (cloudMode) {
      e.preventDefault();
      const text = fm.c.value.trim(); if (!text) return;
      try { await cloud.addCloudComment(fm.closest('.post').dataset.id, text); await renderFeed(); } catch (err) { rsSay(err.message, 'error'); }
      return;
    }
    e.preventDefault();
    const text = fm.c.value.trim(); if (!text) return;
    const p = await getPost(fm.closest('.post').dataset.id); if (!p) return;
    p.comments.push({ id: uid(), authorId: me().id, text, createdAt: Date.now() });
    await savePost(p); renderFeed();
  });
  feed.addEventListener('click', async (e) => {
    const cb = e.target.closest('button[data-cact]');
    if (cloudMode && cb) {
      const p = cloudPosts.find((x) => x.id === cb.closest('.post').dataset.id); if (!p) return;
      const act = cb.dataset.cact; cb.disabled = true;
      try {
        if (act === 'like') await cloud.toggleCloudLike(p.id, p.likes.includes(cloud.state().member.user_id));
        else if (act === 'share') await cloud.shareCloudPostToFamily(p);
        else if (act === 'del') { if (!confirm('Supprimer cette publication en ligne ?')) { cb.disabled = false; return; } await cloud.deleteCloudPost(p); }
        else if (act === 'delc') await cloud.deleteCloudComment(cb.dataset.cid);
        await renderFeed();
      } catch (err) { rsSay(err.message, 'error'); cb.disabled = false; }
      return;
    }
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

  // ---------- Carte « Synchro Famille (en ligne) » ----------
  const COLORS = [['#3b82f6', 'Bleu'], ['#10b981', 'Vert'], ['#f59e0b', 'Ambre'], ['#ef4444', 'Rouge'], ['#a855f7', 'Violet'], ['#ec4899', 'Rose']];
  function colorPicker(name) {
    return '<div class="colors" role="radiogroup" aria-label="Couleur de la pastille">' + COLORS.map(([c, l], i) =>
      '<label class="color-opt" title="' + l + '"><input type="radio" name="' + name + '" value="' + c + '"' + (i === 1 ? ' checked' : '') + '><span style="background:' + c + '"></span></label>').join('') + '</div>';
  }
  const picked = (name) => { const el = document.querySelector('input[name="' + name + '"]:checked'); return el ? el.value : '#10b981'; };

  function renderCloudCard() {
    const box = $('cloud-card'); if (!box) return;
    if (!cloud) return;
    const st = cloud.state();
    if (!st.available) {
      box.innerHTML = '<h2>☁️ Synchro Famille (en ligne)</h2><p class="msg">Synchro en ligne indisponible (hors ligne ou service bloqué). Les RS simulés locaux restent utilisables.</p>';
      return;
    }
    if (!st.session) {
      box.innerHTML = '<h2>☁️ Synchro Famille (en ligne)</h2>' +
        '<div class="feed-tabs" id="cloud-tabs"><button type="button" data-ctab="login" class="active">Se connecter</button><button type="button" data-ctab="join">Rejoindre la famille (nouveau membre)</button></div>' +
        '<form id="cloud-login" class="cloud-form"><label>Email <input type="email" name="email" required autocomplete="username"></label>' +
        '<label>Mot de passe <input type="password" name="password" required autocomplete="current-password"></label><button class="btn primary" type="submit">Se connecter</button></form>' +
        '<form id="cloud-join" class="cloud-form" hidden><label>Prénom <input type="text" name="name" required minlength="2" maxlength="30"></label>' +
        '<label>Couleur de la pastille</label>' + colorPicker('join-color') +
        '<label>Email <input type="email" name="email" required autocomplete="username"></label>' +
        '<label>Mot de passe <input type="password" name="password" required minlength="6" autocomplete="new-password"></label>' +
        '<label>Code familial <input type="text" name="code" required inputmode="numeric" autocomplete="off"></label>' +
        '<button class="btn primary" type="submit">Créer mon compte et rejoindre</button></form>' +
        '<p id="cloud-msg" class="msg" role="status" aria-live="polite"></p>' +
        '<p class="hint">Sans connexion, les RS simulés locaux (Mathieu, Gabriel, Gautier) restent utilisables hors ligne.</p>';
      $('cloud-tabs').onclick = (e) => {
        const b = e.target.closest('button[data-ctab]'); if (!b) return;
        $('cloud-tabs').querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
        $('cloud-login').hidden = b.dataset.ctab !== 'login'; $('cloud-join').hidden = b.dataset.ctab !== 'join';
      };
      $('cloud-login').onsubmit = async (e) => {
        e.preventDefault(); const fm = e.target; cloudSay('Connexion…');
        try { const r = await cloud.signIn(fm.email.value.trim(), fm.password.value); if (r.needsJoin) cloudSay('Connecté. Finalise ton accès famille ci-dessous.'); }
        catch (err) { cloudSay(err.message, 'error'); }
      };
      $('cloud-join').onsubmit = async (e) => {
        e.preventDefault(); const fm = e.target; cloudSay('Création du compte…');
        try {
          const r = await cloud.signUpAndJoin(fm.email.value.trim(), fm.password.value, fm.name.value, picked('join-color'), fm.code.value.trim());
          if (r.needsConfirm) cloudSay(r.message, 'ok'); else cloudSay('Bienvenue dans la famille, ' + r.member.display_name + ' !', 'ok');
        } catch (err) { cloudSay(err.message, 'error'); }
      };
      return;
    }
    if (!st.member) {
      let pend = {}; try { pend = JSON.parse(sessionStorage.getItem('videogab-pending-join') || '{}'); } catch (e) { /* ignoré */ }
      box.innerHTML = '<h2>☁️ Synchro Famille (en ligne)</h2><p>Connecté en tant que <strong>' + escapeHTML(st.user.email || '') + '</strong>.</p>' +
        '<form id="cloud-finish" class="cloud-form"><h3>Finaliser l’accès famille (Prénom + Code familial)</h3>' +
        '<label>Prénom <input type="text" name="name" required minlength="2" maxlength="30" value="' + escapeHTML(pend.displayName || '') + '"></label>' +
        '<label>Couleur de la pastille</label>' + colorPicker('finish-color') +
        '<label>Code familial <input type="text" name="code" required inputmode="numeric" autocomplete="off"></label>' +
        '<div class="row buttons"><button class="btn primary" type="submit">Rejoindre la famille</button><button class="btn" type="button" id="cloud-logout">Déconnexion</button></div></form>' +
        '<p id="cloud-msg" class="msg" role="status" aria-live="polite"></p>';
      $('cloud-finish').onsubmit = async (e) => {
        e.preventDefault(); const fm = e.target; cloudSay('Vérification…');
        try { const m = await cloud.completeFamilyJoin(fm.name.value, picked('finish-color'), fm.code.value.trim()); cloudSay('Bienvenue, ' + m.display_name + ' !', 'ok'); }
        catch (err) { cloudSay(err.message, 'error'); }
      };
      $('cloud-logout').onclick = () => cloud.signOut();
      return;
    }
    const m = st.member;
    box.innerHTML = '<div class="cloud-bar">' + avatar(cloudAuthor(m)) + '<span>☁️ Connecté : <strong>' + escapeHTML(m.display_name) + '</strong> · Synchro en ligne active</span><span class="spacer"></span>' +
      '<button type="button" class="btn small" id="cloud-refresh">🔄 Actualiser</button><button type="button" class="btn small" id="cloud-logout">Déconnexion</button></div>' +
      '<p id="cloud-msg" class="msg" role="status" aria-live="polite"></p>';
    $('cloud-refresh').onclick = async () => { cloudSay('Actualisation…'); await renderFeed(); cloudSay('Fil à jour.', 'ok'); };
    $('cloud-logout').onclick = () => cloud.signOut();
  }

  async function onCloudChange() {
    const st = cloud.state();
    const was = cloudMode;
    cloudMode = !!(st.session && st.member);
    if (cloudMode !== was) currentFeed = 'famille';
    renderCloudCard();
    renderPreview();
    await renderFeed();
  }
  if (cloud) { cloud.onChange(() => { onCloudChange().catch((e) => console.warn(e)); }); renderCloudCard(); }

  return { setClipOptions, loadDraft, renderFeed, onUserChange, onCloudChange };
}

Object.assign(VG, { createSocial });
})();
