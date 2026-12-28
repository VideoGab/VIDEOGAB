(function () {
'use strict';
const VG = (window.VideoGab = window.VideoGab || {});
// Synchro en ligne VIDEOGAB (Supabase) — clé publique « publishable » uniquement
const SUPABASE_URL = 'https://rspvawxjrdunuiajhwwn.supabase.co';
const SUPABASE_KEY = 'sb_publishable_aAu-GhnPhlALxRdbDrV-hg_AExBqDmw';
const BUCKET = 'family-videos';
const MAX_SIZE = 50 * 1024 * 1024;
const CONFIRM_MSG = 'Compte créé ! Vérifie ta boîte mail pour confirmer ton adresse, puis connecte-toi et entre le code familial.';

let sb = null;
let session = null;
let member = null; // ligne family_members de l'utilisateur connecté
const listeners = new Set();
const urlCache = new Map(); // video_path -> { url, exp }

function available() { return !!sb; }

function init() {
  try {
    if (window.supabase && typeof window.supabase.createClient === 'function') {
      sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
    } else {
      console.info('[VIDEOGAB v0.7] Supabase indisponible (hors ligne ?) : mode local uniquement.');
    }
  } catch (e) { sb = null; console.warn('[VIDEOGAB v0.7] Init Supabase impossible :', e); }
  return sb;
}

const emit = () => { const st = state(); listeners.forEach((fn) => { try { fn(st); } catch (e) { console.error(e); } }); };
const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const state = () => ({ available: available(), session, user: session ? session.user : null, member, isMember: !!member });

function frError(e) {
  const m = (e && (e.message || e.error_description)) || String(e || '');
  if (/Invalid login credentials/i.test(m)) return 'Email ou mot de passe incorrect.';
  if (/Email not confirmed/i.test(m)) return "Adresse email non confirmée : vérifie ta boîte mail.";
  if (/already registered|already exists/i.test(m)) return 'Un compte existe déjà avec cet email : utilise « Se connecter ».';
  if (/Password should be/i.test(m)) return 'Mot de passe trop court (6 caractères minimum).';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Connexion au serveur impossible (hors ligne ?).';
  if (/Code familial incorrect/i.test(m)) return 'Code familial incorrect.';
  if (/prénom doit/i.test(m)) return 'Le prénom doit contenir entre 2 et 30 caractères.';
  if (/row-level security|permission denied/i.test(m)) return "Accès refusé : vérifie que tu fais bien partie de la famille.";
  if (/exceeded the maximum allowed size|Payload too large/i.test(m)) return 'Vidéo trop volumineuse (50 Mo maximum).';
  if (/mime type/i.test(m)) return 'Format vidéo non accepté (webm, mp4 ou mov).';
  return m;
}
const fail = (e) => { throw new Error(frError(e)); };

async function loadMember() {
  member = null;
  if (!sb || !session) return null;
  const { data, error } = await sb.from('family_members').select('*').eq('user_id', session.user.id).maybeSingle();
  if (error) { console.warn('[VIDEOGAB v0.7] Lecture du profil famille :', error.message); return null; }
  member = data || null;
  return member;
}

async function start() {
  if (!init()) { emit(); return state(); }
  try {
    const { data } = await sb.auth.getSession();
    session = data ? data.session : null;
    await loadMember();
  } catch (e) { console.warn('[VIDEOGAB v0.7] Session :', e); }
  sb.auth.onAuthStateChange((event, s) => {
    session = s;
    // Éviter un appel Supabase dans le callback (verrou interne) : différé
    setTimeout(async () => { try { await loadMember(); } catch (e) { /* ignoré */ } emit(); }, 0);
  });
  emit();
  return state();
}

async function signIn(email, password) {
  if (!sb) fail(new Error('Synchro en ligne indisponible (hors ligne ?).'));
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) fail(error);
  session = data.session;
  await loadMember();
  emit();
  return { member, needsJoin: !member };
}

async function joinRpc(displayName, color, familyCode) {
  const { data, error } = await sb.rpc('join_family', { p_code: familyCode, p_display_name: displayName, p_color: color });
  if (error) fail(error);
  member = Array.isArray(data) ? data[0] : data;
  emit();
  return member;
}

async function signUpAndJoin(email, password, displayName, color, familyCode) {
  if (!sb) fail(new Error('Synchro en ligne indisponible (hors ligne ?).'));
  const name = String(displayName || '').trim();
  if (name.length < 2 || name.length > 30) throw new Error('Le prénom doit contenir entre 2 et 30 caractères.');
  const { data, error } = await sb.auth.signUp({ email, password });
  if (error) fail(error);
  if (data.user && !data.session) return { needsConfirm: true, message: CONFIRM_MSG };
  session = data.session;
  // Mémorise le profil choisi pour le cas où join_family échouerait (ex. code mal tapé)
  try { sessionStorage.setItem('videogab-pending-join', JSON.stringify({ displayName: name, color })); } catch (e) { /* ignoré */ }
  const m = await joinRpc(name, color, familyCode);
  try { sessionStorage.removeItem('videogab-pending-join'); } catch (e) { /* ignoré */ }
  return { member: m };
}

async function completeFamilyJoin(displayName, color, familyCode) {
  if (!sb || !session) throw new Error('Connecte-toi d’abord.');
  const m = await joinRpc(String(displayName || '').trim(), color, familyCode);
  try { sessionStorage.removeItem('videogab-pending-join'); } catch (e) { /* ignoré */ }
  return m;
}

async function signOut() {
  if (sb) { try { await sb.auth.signOut(); } catch (e) { console.warn(e); } }
  session = null; member = null; urlCache.clear();
  emit();
}

function requireMember() {
  if (!sb) throw new Error('Synchro en ligne indisponible (hors ligne ?).');
  if (!session) throw new Error('Connecte-toi pour utiliser la synchro famille.');
  if (!member) throw new Error('Finalise ton accès famille (prénom + code familial).');
}

async function listMembers() {
  requireMember();
  const { data, error } = await sb.from('family_members').select('*').order('created_at');
  if (error) fail(error);
  return data || [];
}

async function signedUrl(path) {
  const c = urlCache.get(path);
  if (c && c.exp > Date.now()) return c.url;
  const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(path, 3600);
  if (error || !data) { console.warn('[VIDEOGAB v0.7] URL signée :', error && error.message); return ''; }
  urlCache.set(path, { url: data.signedUrl, exp: Date.now() + 50 * 60 * 1000 });
  return data.signedUrl;
}

async function listCloudPosts(feed, members) {
  requireMember();
  const [{ data: posts, error }, mem] = await Promise.all([
    sb.from('family_posts').select('*').eq('feed', feed).order('created_at', { ascending: false }),
    members ? Promise.resolve(members) : listMembers(),
  ]);
  if (error) fail(error);
  const ids = (posts || []).map((p) => p.id);
  let likes = [], comments = [];
  if (ids.length) {
    const [l, c] = await Promise.all([
      sb.from('family_likes').select('post_id,user_id').in('post_id', ids),
      sb.from('family_comments').select('*').in('post_id', ids).order('created_at'),
    ]);
    if (l.error) fail(l.error);
    if (c.error) fail(c.error);
    likes = l.data || []; comments = c.data || [];
  }
  const byId = new Map(mem.map((m) => [m.user_id, m]));
  // Posts déjà présents dans le RS Familial (même vidéo + même auteur)
  let famKeys = new Set();
  if (feed !== 'famille' && posts.length) {
    const { data: fam } = await sb.from('family_posts').select('video_path,author_id').eq('feed', 'famille');
    famKeys = new Set((fam || []).map((p) => p.author_id + '|' + p.video_path));
  }
  return Promise.all(posts.map(async (p) => ({
    ...p,
    author: byId.get(p.author_id) || null,
    likes: likes.filter((l) => l.post_id === p.id).map((l) => l.user_id),
    comments: comments.filter((c) => c.post_id === p.id).map((c) => ({ ...c, author: byId.get(c.author_id) || null })),
    inFamily: feed === 'famille' || famKeys.has(p.author_id + '|' + p.video_path),
    videoUrl: await signedUrl(p.video_path),
  })));
}

const baseMime = (t) => String(t || 'video/webm').split(';')[0].trim() || 'video/webm';
const extFor = (m) => (m === 'video/mp4' ? 'mp4' : m === 'video/quicktime' ? 'mov' : 'webm');

async function publishCloudPost({ blob, mimeType, title, caption, tags, feeds, trimStart, trimEnd }) {
  requireMember();
  if (!blob || !blob.size) throw new Error('Vidéo introuvable.');
  if (blob.size > MAX_SIZE) throw new Error('Vidéo trop volumineuse (' + (blob.size / 1048576).toFixed(1) + ' Mo) : 50 Mo maximum.');
  const dest = [...new Set((feeds || []).map((f) => (f === 'famille' ? 'famille' : member.user_id)))];
  if (!dest.length) throw new Error('Choisis au moins une destination.');
  const mime = baseMime(mimeType || blob.type);
  const rand = Math.random().toString(36).slice(2, 10);
  const path = member.user_id + '/' + Date.now() + '-' + rand + '.' + extFor(mime);
  const up = await sb.storage.from(BUCKET).upload(path, blob, { contentType: mime, upsert: false });
  if (up.error) fail(up.error);
  const rows = dest.map((feed) => ({
    author_id: member.user_id, feed, title: title || 'Sans titre', caption: caption || '', tags: tags || '',
    video_path: path, trim_start: +trimStart || 0, trim_end: trimEnd == null || trimEnd === '' ? null : +trimEnd,
  }));
  const { data, error } = await sb.from('family_posts').insert(rows).select();
  if (error) { await sb.storage.from(BUCKET).remove([path]).catch(() => {}); fail(error); }
  return data;
}

async function shareCloudPostToFamily(post) {
  requireMember();
  if (post.author_id !== member.user_id) throw new Error('Seul l’auteur peut partager ce post sur le RS Familial.');
  const { data: ex } = await sb.from('family_posts').select('id').eq('feed', 'famille').eq('author_id', post.author_id).eq('video_path', post.video_path).limit(1);
  if (ex && ex.length) return ex[0];
  const { data, error } = await sb.from('family_posts').insert({
    author_id: post.author_id, feed: 'famille', title: post.title, caption: post.caption || '', tags: post.tags || '',
    video_path: post.video_path, trim_start: post.trim_start || 0, trim_end: post.trim_end ?? null,
  }).select().single();
  if (error) fail(error);
  return data;
}

async function deleteCloudPost(post) {
  requireMember();
  const { error } = await sb.from('family_posts').delete().eq('id', post.id);
  if (error) fail(error);
  const { data: refs } = await sb.from('family_posts').select('id').eq('video_path', post.video_path).limit(1);
  if (!refs || !refs.length) {
    urlCache.delete(post.video_path);
    const r = await sb.storage.from(BUCKET).remove([post.video_path]);
    if (r.error) console.warn('[VIDEOGAB v0.7] Suppression vidéo :', r.error.message);
  }
}

async function toggleCloudLike(postId, liked) {
  requireMember();
  if (liked) {
    const { error } = await sb.from('family_likes').delete().eq('post_id', postId).eq('user_id', member.user_id);
    if (error) fail(error);
  } else {
    const { error } = await sb.from('family_likes').insert({ post_id: postId, user_id: member.user_id });
    if (error && !/duplicate/i.test(error.message)) fail(error);
  }
}

async function addCloudComment(postId, body) {
  requireMember();
  body = String(body || '').trim();
  if (!body) return null;
  const { data, error } = await sb.from('family_comments').insert({ post_id: postId, author_id: member.user_id, body }).select().single();
  if (error) fail(error);
  return data;
}

async function deleteCloudComment(commentId) {
  requireMember();
  const { error } = await sb.from('family_comments').delete().eq('id', commentId);
  if (error) fail(error);
}

Object.assign(VG, { cloud: { start, state, onChange, available, signIn, signUpAndJoin, completeFamilyJoin, signOut,
  listMembers, listCloudPosts, publishCloudPost, shareCloudPostToFamily, deleteCloudPost, toggleCloudLike,
  addCloudComment, deleteCloudComment, CONFIRM_MSG,
  // Réutilisation du même client par le Studio musique
  client: () => sb, frError, BUCKET, MAX_SIZE } });
})();
