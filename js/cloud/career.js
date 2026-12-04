// Saving for MyCareer, highlights and the announcer's lines (supabase/mycareer.sql).
// Signed in: everything is saved to your account (works on any computer); this device keeps a copy too.
// Guest: saved in this browser only.
import { getClient, getMode, isConfigured } from './cloud.js';
import { getSyncUser } from './sync.js';

const LKEY = (k) => `grade2k.${k}.${getSyncUser()?.id || 'guest'}`;
const lread = (k, d) => { try { return JSON.parse(localStorage.getItem(LKEY(k))) ?? d; } catch { return d; } };
const lwrite = (k, v) => { try { localStorage.setItem(LKEY(k), JSON.stringify(v)); return true; } catch { return false; } };
const online = () => isConfigured() && getMode() === 'cloud' && !!getSyncUser();
const missing = (e) => /relation .* does not exist|could not find the table|schema cache/i.test(e?.message || '');
/** Signed-in players: right after a page load the account takes a moment to connect — wait for it (max ~4 s). */
async function ready() {
  if (getMode() !== 'cloud' || !isConfigured()) return;
  for (let i = 0; i < 40 && !getSyncUser(); i++) await new Promise(r => setTimeout(r, 100));
}
const NOT_SET_UP = 'MyCareer saving isn\'t switched on yet — the game owner needs to run supabase/mycareer.sql';

// ---------------- careers ----------------
export async function listCareers() {
  await ready();
  const local = lread('careers', {});
  if (!online()) return Object.values(local).sort((a, b) => b.updatedAt - a.updatedAt);
  try {
    const c = await getClient();
    const { data, error } = await c.from('careers').select('id,data,updated_at').order('updated_at', { ascending: false });
    if (error) throw error;
    const merged = { ...local };
    for (const r of data || []) { const d = r.data; if (!merged[d.id] || (d.updatedAt || 0) >= (merged[d.id].updatedAt || 0)) merged[d.id] = d; }
    lwrite('careers', merged);
    return Object.values(merged).sort((a, b) => b.updatedAt - a.updatedAt);
  } catch (e) { if (!missing(e)) console.warn('careers', e); return Object.values(local).sort((a, b) => b.updatedAt - a.updatedAt); }
}
export async function getCareer(id) { return (await listCareers()).find(c => c.id === id) || null; }
let saveChain = Promise.resolve();
export function saveCareer(career) {
  career.updatedAt = Date.now();
  const all = lread('careers', {}); all[career.id] = career; lwrite('careers', all);
  if (!online()) return Promise.resolve('local');
  saveChain = saveChain.then(async () => {
    const c = await getClient();
    const { error } = await c.from('careers').upsert({ id: career.id, player_id: career.playerId, data: career });
    if (error) throw new Error(missing(error) ? NOT_SET_UP : error.message);
    return 'cloud';
  });
  return saveChain.catch(e => { console.warn('save career', e); saveChain = Promise.resolve(); throw e; });
}
export async function deleteCareer(id) {
  const all = lread('careers', {}); delete all[id]; lwrite('careers', all);
  if (online()) { const c = await getClient(); await c.from('careers').delete().eq('id', id); }
}
export const activeCareerId = () => lread('activeCareer', null);
export const setActiveCareer = (id) => lwrite('activeCareer', id);

/** Everyone's careers, ranked (supabase function career_leaderboard). */
export async function careerLeaderboard(by = 'titles') {
  if (!isConfigured()) return Object.assign([], { error: 'The online leaderboard needs the online version of the game.' });
  try {
    const c = await getClient();
    const { data, error } = await c.rpc('career_leaderboard', { p_by: by });
    if (error) throw error;
    return data || [];
  } catch (e) {
    return Object.assign([], { error: /function .* does not exist|could not find the function/i.test(e.message || '') ? 'The leaderboard isn\'t switched on yet — the game owner needs to run supabase/mycareer-leaderboard.sql' : e.message });
  }
}

// ---------------- highlights ----------------
/** Save a highlight (with its replay data). Returns where it went. */
export async function saveHighlight(h) {
  const meta = { ...h }; delete meta.replay;
  const list = lread('highlights', []); list.unshift(meta); lwrite('highlights', list.slice(0, 300));
  // the replay itself: this device keeps the newest ones; your account keeps all of them
  const reps = lread('replays', {}); reps[h.id] = h.replay;
  const keep = list.slice(0, 40).map(x => x.id); for (const k of Object.keys(reps)) if (!keep.includes(k) && !list.find(x => x.id === k && x.favorite)) delete reps[k];
  if (!lwrite('replays', reps)) { const slim = {}; for (const k of keep.slice(0, 10)) if (reps[k]) slim[k] = reps[k]; lwrite('replays', slim); }
  if (!online()) return 'local';
  const c = await getClient();
  const { error } = await c.from('highlights').insert({ id: h.id, career_id: h.careerId || null, title: h.title.slice(0, 80), info: meta, replay: h.replay, favorite: !!h.favorite });
  if (error) throw new Error(missing(error) ? NOT_SET_UP : error.message);
  return 'cloud';
}
export async function listHighlights({ careerId = null, favorites = false } = {}) {
  await ready();
  let list = lread('highlights', []);
  if (online()) {
    try {
      const c = await getClient();
      let q = c.from('highlights').select('id,info,favorite,shared,created_at').eq('user_id', getSyncUser().id).order('created_at', { ascending: false }).limit(300);
      const { data, error } = await q;
      if (error) throw error;
      const byId = new Map(list.map(x => [x.id, x]));
      for (const r of data || []) byId.set(r.id, { ...r.info, id: r.id, favorite: r.favorite, shared: r.shared });
      list = [...byId.values()].sort((a, b) => (b.at || 0) - (a.at || 0));
      lwrite('highlights', list.slice(0, 300));
    } catch (e) { if (!missing(e)) console.warn('highlights', e); }
  }
  if (careerId) list = list.filter(x => x.careerId === careerId);
  if (favorites) list = list.filter(x => x.favorite);
  return list;
}
/** A highlight with its replay (yours, or one a friend shared with you). */
export async function getHighlight(id) {
  await ready();
  const meta = lread('highlights', []).find(x => x.id === id);
  const rep = lread('replays', {})[id];
  if (meta && rep) return { ...meta, replay: rep };
  if (!isConfigured()) return null;
  const c = await getClient();
  const { data, error } = await c.from('highlights').select('id,info,replay,favorite,shared,user_id').eq('id', id).maybeSingle();
  if (error) throw new Error(missing(error) ? NOT_SET_UP : error.message);
  if (!data) return null;
  return { ...data.info, id: data.id, favorite: data.favorite, shared: data.shared, replay: data.replay, mine: data.user_id === getSyncUser()?.id };
}
export async function updateHighlight(id, patch) {
  const list = lread('highlights', []); const i = list.findIndex(x => x.id === id);
  if (i >= 0) { list[i] = { ...list[i], ...patch }; lwrite('highlights', list); }
  if (online()) {
    const c = await getClient();
    const { error } = await c.from('highlights').update(patch).eq('id', id);
    if (error) throw new Error(missing(error) ? NOT_SET_UP : error.message);
  }
}
export async function deleteHighlight(id) {
  lwrite('highlights', lread('highlights', []).filter(x => x.id !== id));
  const reps = lread('replays', {}); delete reps[id]; lwrite('replays', reps);
  if (online()) { const c = await getClient(); await c.from('highlights').delete().eq('id', id); }
}

// ---------------- announcer lines (everyone reads; only the admin can save) ----------------
let linesCache = null;
export async function loadAnnouncerLines(fresh = false) {
  if (linesCache && !fresh) return linesCache;
  try { linesCache = JSON.parse(localStorage.getItem('grade2k.announcer.v1')) || {}; } catch { linesCache = {}; }
  if (!isConfigured()) return linesCache;
  try {
    const c = await getClient();
    const { data, error } = await c.from('announcer_lines').select('player_id,data');
    if (error) throw error;
    linesCache = Object.fromEntries((data || []).map(r => [r.player_id, r.data]));
    try { localStorage.setItem('grade2k.announcer.v1', JSON.stringify(linesCache)); } catch {}
  } catch (e) { if (!missing(e)) console.warn('announcer lines', e); }
  return linesCache;
}
export const cachedAnnouncerLines = () => linesCache || (() => { try { return JSON.parse(localStorage.getItem('grade2k.announcer.v1')) || {}; } catch { return {}; } })();
export async function saveAnnouncerLines(playerId, data) {
  const c = await getClient();
  const { data: rows, error } = await c.from('announcer_lines').upsert({ player_id: playerId, data, updated_at: new Date().toISOString() }).select('player_id');
  if (error) throw new Error(missing(error) ? NOT_SET_UP : /row-level security/i.test(error.message) ? 'Only the admin can change announcer lines' : error.message);
  if (!rows?.length) throw new Error('Only the admin can change announcer lines');
  linesCache = { ...(linesCache || {}), [playerId]: data };
  try { localStorage.setItem('grade2k.announcer.v1', JSON.stringify(linesCache)); } catch {}
}
