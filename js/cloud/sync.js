// Keeps this device and your account in step:
//  - private save (settings, forms, packages, photos, practice data) → `saves` (only you can read it)
//  - your players' builds (no photos) → public `players` table, for the global database/leaderboards
//  - your display name → public `profiles`
// Game results are NOT synced from here: they go through record_game() on the server (see game.js).
import { loadSave, storeSave, publishPlayers, unpublishPlayers, myPublishedIds, setDisplayName, getMyProfileRow, isAdmin, myOfficialRatings } from './cloud.js';
import { setNamespace, getSaveBlob, applySaveBlob, onChange, peekSave, hasLocalData, getPlayers, getProfile, playerLevel, setOfficialRatings } from '../store.js';
import { getArchetype } from '../data/archetypes.js';
import { getBadges } from '../data/badges.js';

let user = null;
let unsub = null;
let timer = null;
let retry = null;
let status = 'off';
let published = new Map();   // playerId -> updatedAt we last published
let publishedName = null;
let pushing = null;
const statusListeners = new Set();
export const getSyncStatus = () => status;
export const getSyncUser = () => user;
let admin = false;
/** Only the admin account (ethanbatu) can set ratings — everyone else, signed in or not, is locked
 *  (the server enforces it for saved players, and online games use the server's ratings). */
export const ratingsLocked = () => !admin;
export const syncIsAdmin = () => !!user && admin;
/** Only the admin account (ethanbatu) can create players; everyone else plays as the official players. */
export const canCreatePlayers = () => !!user && admin;

/** Pull the server's ratings for my players into this device (the admin may have changed them). */
async function pullOfficialRatings() {
  if (!user) return;
  const rows = await myOfficialRatings(user.id).catch(() => []);
  if (rows.length) setOfficialRatings(rows);
}
export function onSyncStatus(fn) { statusListeners.add(fn); fn(status); return () => statusListeners.delete(fn); }
const setStatus = (s) => { status = s; statusListeners.forEach(fn => { try { fn(s); } catch {} }); };

/** Merge two saves. Newest edit wins per player; stats keep the bigger tally; XP keeps the max. */
export function mergeSaves(a = {}, b = {}) {
  const deleted = { ...(a.deleted || {}) };
  for (const [id, t] of Object.entries(b.deleted || {})) deleted[id] = Math.max(deleted[id] || 0, t);
  const byId = new Map();
  for (const p of [...(a.players || []), ...(b.players || [])]) {
    const cur = byId.get(p.id);
    if (!cur || (p.updatedAt || 0) > (cur.updatedAt || 0)) byId.set(p.id, p);
  }
  const players = [...byId.values()].filter(p => !(deleted[p.id] && deleted[p.id] >= (p.updatedAt || 0)));
  const size = (s) => (s?.fga || 0) + (s?.fta || 0) + (s?.sessions || 0) + (s?.games || 0);
  const stats = {};
  for (const id of new Set([...Object.keys(a.stats || {}), ...Object.keys(b.stats || {})])) {
    if (deleted[id]) continue;
    const x = a.stats?.[id], y = b.stats?.[id];
    stats[id] = size(x) >= size(y) ? x : y;
  }
  const pa = a.profile || {}, pb = b.profile || {};
  const sessions = [...(pa.sessions || []), ...(pb.sessions || [])]
    .filter((s, i, arr) => arr.findIndex(t => t.at === s.at) === i)
    .sort((x, y) => y.at - x.at).slice(0, 40);
  const newer = (pa.updatedAt || 0) >= (pb.updatedAt || 0) ? pa : pb;
  const profile = {
    ...pb, ...pa, ...newer,
    xp: Math.max(pa.xp || 0, pb.xp || 0),
    createdAt: Math.min(pa.createdAt || Infinity, pb.createdAt || Infinity, Date.now()),
    sessions,
    achievements: { ...(pb.achievements || {}), ...(pa.achievements || {}) },
    // per-player levels: keep the copy with more XP (ties: the newer one)
    prog: Object.fromEntries([...new Set([...Object.keys(pa.prog || {}), ...Object.keys(pb.prog || {})])].map(id => {
      const x = pa.prog?.[id], y = pb.prog?.[id];
      if (!x || !y) return [id, x || y];
      return [id, (x.xp || 0) > (y.xp || 0) || ((x.xp || 0) === (y.xp || 0) && (x.updatedAt || 0) >= (y.updatedAt || 0)) ? x : y];
    })),
    updatedAt: Math.max(pa.updatedAt || 0, pb.updatedAt || 0),
  };
  const ids = new Set(players.map(p => p.id));
  const myplayer = [a.myplayer, b.myplayer].find(id => id && ids.has(id)) || null;
  return {
    app: 'grade2k', version: 3, players, stats, profile, deleted, myplayer,
    settings: Object.keys(a.settings || {}).length ? a.settings : (b.settings || {}),
  };
}

/** Public row for a player — never includes the photo. */
export function publicRow(p) {
  const { photo, ...rest } = p;
  return {
    id: p.id, name: (p.name || '').slice(0, 40), nickname: (p.nickname || '').slice(0, 24), number: p.number | 0,
    position: p.position, height_in: p.heightIn | 0, wingspan_in: (p.wingspanIn || p.heightIn) | 0, weight_lb: p.weightLb | 0,
    hand: p.hand === 'Left' ? 'Left' : 'Right', archetype: getArchetype(rest).name,
    attributes: p.attributes, appearance: { ...(p.appearance || {}) },
    badges: getBadges(rest).map(b => ({ id: b.badge.id, name: b.badge.name, tier: b.tier.id })),
    level: Math.max(1, Math.min(99, playerLevel(p.id) | 0)),
  };
}

async function upload() {
  if (!user) return;
  clearTimeout(timer); timer = null;
  setStatus('saving');
  const run = (async () => {
    await storeSave(user.id, getSaveBlob());
    await publishChanges();
    if (!admin) await pullOfficialRatings();
  })();
  pushing = run;
  try {
    await run;
    setStatus('saved');
  } catch (e) {
    console.warn('Cloud save failed, will retry', e);
    setStatus(navigator.onLine === false ? 'offline' : 'error');
    clearTimeout(retry);
    retry = setTimeout(() => upload(), 15000);
  } finally { if (pushing === run) pushing = null; }
}

async function publishChanges() {
  const players = getPlayers();
  // republish a player when they're edited or level up
  const sig = (p) => `${p.updatedAt || 0}:${playerLevel(p.id)}`;
  const changed = players.filter(p => published.get(p.id) !== sig(p));
  if (changed.length) {
    await publishPlayers(changed.map(publicRow));
    changed.forEach(p => published.set(p.id, sig(p)));
  }
  const local = new Set(players.map(p => p.id));
  const gone = [...published.keys()].filter(id => !local.has(id));
  if (gone.length) { await unpublishPlayers(gone); gone.forEach(id => published.delete(id)); }
  const name = (getProfile().displayName || '').trim();
  if (name && name !== publishedName) { await setDisplayName(user.id, name); publishedName = name; }
}

const schedule = () => { if (!user) return; setStatus('pending'); clearTimeout(timer); timer = setTimeout(upload, 1500); };

/** Make sure everything (esp. a new player) is online before recording a game with it. */
export async function flushNow() {
  if (!user) return;
  if (timer || status === 'error' || status === 'pending') await upload();
  else if (pushing) await pushing.catch(() => {});
  else await publishChanges();
}

/**
 * Start syncing for a signed-in user. `askImport(count)` may return true to copy this browser's
 * guest players into the account (only asked when the account has nothing yet).
 */
export async function startSync(u, { askImport } = {}) {
  stopSync(true);
  user = u;
  setNamespace(u.id);
  setStatus('loading');
  // friends + online status (supabase/friends.sql)
  import('./friends.js').then(m => m.startSocial(u)).catch(e => console.warn('friends', e));
  let remote = null, ids = [];
  try {
    [remote, ids] = await Promise.all([loadSave(u.id), myPublishedIds(u.id)]);
    const row = await getMyProfileRow(u.id).catch(() => null);
    publishedName = row?.display_name || null;
  } catch (e) { console.warn('Cloud load failed — using this device\'s copy', e); setStatus('error'); }
  published = new Map(ids.map(id => [id, -1])); // -1 = "online, but republish once to be safe"
  let local = getSaveBlob();
  if (askImport) {
    // players made on this computer as a guest (or under an older account) that this account doesn't have yet
    const have = new Set([...(local.players || []), ...(remote?.players || [])].map(p => p.id));
    const declinedKey = `grade2k.importDeclined.${u.id}`;
    let declined = [];
    try { declined = JSON.parse(localStorage.getItem(declinedKey) || '[]'); } catch {}
    const sources = [peekSave(null), ...Object.keys(localStorage)
      .map(k => k.match(/^grade2k\.u_(.+)\.players\.v1$/)).filter(m => m && m[1] !== u.id).map(m => peekSave(m[1]))];
    let other = {};
    for (const src of sources) other = mergeSaves(other, src);
    const fresh = (other.players || []).filter(p => !have.has(p.id) && !declined.includes(p.id));
    setNamespace(u.id);
    if (fresh.length) {
      if (await askImport(fresh.length)) local = mergeSaves(local, other);
      else localStorage.setItem(declinedKey, JSON.stringify([...declined, ...fresh.map(p => p.id)]));
    }
  }
  const merged = remote ? mergeSaves(local, remote) : local;
  if (merged.profile && !merged.profile.displayName) merged.profile.displayName = publishedName || u.user_metadata?.display_name || (u.email || '').split('@')[0];
  applySaveBlob(merged);
  admin = await isAdmin().catch(() => false);
  // the admin's Create buttons appear once we know: redraw the menu-type pages
  if (admin && /^#?\/?(db|play|online|myplayer|stats)?$/.test(location.hash)) window.dispatchEvent(new HashChangeEvent('hashchange'));
  unsub = onChange(schedule);
  window.addEventListener('online', upload);
  window.addEventListener('pagehide', flush);
  if (status !== 'error') await upload();
}

export function flush() { if (user && timer) upload(); }

export function stopSync(keepSocial = false) {
  if (!keepSocial && user) import('./friends.js').then(m => m.stopSocial()).catch(() => {});
  if (unsub) unsub();
  unsub = null;
  clearTimeout(timer); clearTimeout(retry);
  window.removeEventListener('online', upload);
  window.removeEventListener('pagehide', flush);
  user = null; admin = false; published = new Map(); publishedName = null;
  setStatus('off');
}
