// Connection to the ONE central Supabase project (see config.js) + accounts + the public game database.
// Security lives in the database (supabase/schema.sql): row-level security, server-side overall rating,
// and record_game() — the only way stats get saved.
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';

const MODE_KEY = 'grade2k.mode.v1';

/** Supabase only wants the bare project address (https://<ref>.supabase.co). */
export function normalizeUrl(u) {
  u = (u || '').trim();
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  try {
    const x = new URL(u);
    const m = x.pathname.match(/\/project\/([a-z0-9]{10,})/i);
    if (/(^|\.)supabase\.com$/i.test(x.hostname) && m) return `https://${m[1].toLowerCase()}.supabase.co`;
    return `https://${x.host}`;
  } catch { return u.replace(/\/+$/, ''); }
}
const URL_ = normalizeUrl(SUPABASE_URL);
const KEY_ = (SUPABASE_PUBLISHABLE_KEY || '').trim();
export const isConfigured = () => !!(URL_ && KEY_);

/** 'cloud' = signed in, 'offline' = guest (this browser only), null = not chosen yet (show login). */
export const getMode = () => localStorage.getItem(MODE_KEY);
export const setMode = (m) => (m ? localStorage.setItem(MODE_KEY, m) : localStorage.removeItem(MODE_KEY));

let client = null;
let testClient = null;
export function _useClientForTests(c) { testClient = c; client = null; }

export async function getClient() {
  if (testClient) return testClient;
  if (client) return client;
  if (!isConfigured()) throw new Error('Online accounts are not set up on this copy of the game yet.');
  const { createClient } = await import('@supabase/supabase-js');
  client = createClient(URL_, KEY_, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'grade2k.auth' } });
  return client;
}

export async function currentUser() {
  const c = await getClient();
  const { data } = await c.auth.getSession();
  return data?.session?.user || null;
}

const friendly = (e) => {
  const m = (e && (e.message || e.error_description || e.msg)) || String(e);
  if (/invalid login/i.test(m)) return 'Wrong email or password.';
  if (/email not confirmed/i.test(m)) return 'Check your email and click the confirm link first.';
  if (/already registered|already been registered/i.test(m)) return 'That email already has an account — sign in instead.';
  if (/failed to fetch|network/i.test(m)) return 'Could not reach the game server. Check your internet.';
  if (/rate limit|too many/i.test(m)) return 'Too many tries — wait a minute and try again.';
  return m;
};
const ensure = ({ data, error }) => { if (error) throw new Error(friendly(error)); return data; };
const home = () => location.origin + location.pathname;

// ---------------- accounts ----------------
export async function signIn(email, password) {
  const c = await getClient();
  return ensure(await c.auth.signInWithPassword({ email, password })).user;
}
/** Returns { user, needsConfirm } — the project may require clicking an email link first. */
export async function signUp(email, password, displayName) {
  const c = await getClient();
  const data = ensure(await c.auth.signUp({ email, password, options: { data: { display_name: displayName || '' }, emailRedirectTo: home() } }));
  return { user: data.user, needsConfirm: !data.session };
}
export async function resetPassword(email) {
  const c = await getClient();
  ensure(await c.auth.resetPasswordForEmail(email, { redirectTo: home() }));
}
export async function setNewPassword(password) {
  const c = await getClient();
  ensure(await c.auth.updateUser({ password }));
}
export async function signOut() {
  try { const c = await getClient(); await c.auth.signOut(); } catch { /* already signed out */ }
}

// ---------------- private save ----------------
export async function loadSave(userId) {
  const c = await getClient();
  const data = ensure(await c.from('saves').select('data, updated_at').eq('user_id', userId).maybeSingle());
  return data ? data.data : null;
}
export async function storeSave(userId, blob) {
  const c = await getClient();
  ensure(await c.from('saves').upsert({ user_id: userId, data: blob, updated_at: new Date().toISOString() }));
}

// ---------------- public profile + players ----------------
export async function setDisplayName(userId, name) {
  const c = await getClient();
  ensure(await c.from('profiles').update({ display_name: name.slice(0, 24) || 'Player', updated_at: new Date().toISOString() }).eq('id', userId));
}
export async function getMyProfileRow(userId) {
  const c = await getClient();
  return ensure(await c.from('profiles').select('*').eq('id', userId).maybeSingle());
}
/** Public copy of a player build (no photo — photos stay private). */
let noLevelColumn = false;
export async function publishPlayers(rows) {
  if (!rows.length) return;
  const c = await getClient();
  if (noLevelColumn) rows = rows.map(({ level, ...r }) => r);
  const res = await c.from('players').upsert(rows);
  // the 'level' column needs supabase/player-levels.sql; until it's run, save players without it
  if (res.error && /level/i.test(res.error.message || '') && !noLevelColumn) { noLevelColumn = true; return publishPlayers(rows); }
  ensure(res);
}
export async function unpublishPlayers(ids) {
  if (!ids.length) return;
  const c = await getClient();
  ensure(await c.from('players').delete().in('id', ids));
}
export async function myPublishedIds(userId) {
  const c = await getClient();
  return (ensure(await c.from('players').select('id').eq('user_id', userId)) || []).map(r => r.id);
}

// ---------------- games (server-validated) ----------------
export async function recordGame(payload) {
  const c = await getClient();
  return ensure(await c.rpc('record_game', { p: payload }));
}

// ---------------- global database / leaderboards ----------------
const CARD_COLS = 'id,user_id,name,nickname,number,position,height_in,wingspan_in,weight_lb,hand,archetype,appearance,badges,overall,owner,games,wins,losses,sessions,pts,reb,ast,stl,blk,fgm,fga,tpm,tpa,ftm,fta,greens,dunks,best_pts,best_reb,best_ast,best_stl,best_blk,best_tpm';
export async function leaderboard(stat, limit = 50) {
  const c = await getClient();
  return ensure(await c.from('player_cards').select(CARD_COLS).order(stat, { ascending: false }).order('overall', { ascending: false }).limit(limit)) || [];
}
export async function searchPlayers(q, limit = 60) {
  const c = await getClient();
  let query = c.from('player_cards').select(CARD_COLS).order('overall', { ascending: false }).limit(limit);
  const s = (q || '').trim().replace(/[%,()*]/g, '');
  if (s) query = query.or(`name.ilike.%${s}%,nickname.ilike.%${s}%,owner.ilike.%${s}%,archetype.ilike.%${s}%,position.ilike.${s}`);
  return ensure(await query) || [];
}
export async function playersOf(userId) {
  const c = await getClient();
  return ensure(await c.from('player_cards').select(CARD_COLS + ',attributes').eq('user_id', userId).order('overall', { ascending: false })) || [];
}
export async function playerCard(id) {
  const c = await getClient();
  return ensure(await c.from('player_cards').select(CARD_COLS + ',attributes').eq('id', id).maybeSingle());
}
export async function recentGames({ playerId = null, userId = null, limit = 25 } = {}) {
  const c = await getClient();
  let q = c.from('games').select('*').order('created_at', { ascending: false }).limit(limit);
  if (playerId) q = q.eq('player_id', playerId);
  if (userId) q = q.eq('user_id', userId);
  return ensure(await q) || [];
}
export async function globalTotals() {
  const c = await getClient();
  return ensure(await c.rpc('global_totals'));
}

// ---------------- play log (who played, with which player, which mode) ----------------
/** Note that this account started a game. Fire-and-forget: never throws, guests are skipped. */
export async function logPlay({ playerId = null, playerName = '', mode, opponent = '', matchKey = null, team = null }) {
  try {
    if (getMode() !== 'cloud' || !isConfigured() || !mode) return;
    const c = await getClient();
    await c.rpc('log_play', { p: { player_id: playerId, player_name: playerName, mode, opponent, match_key: matchKey, team } });
  } catch {}
}
/** Admin: the last `days` days of the play log, with each account's name and email. */
export async function adminPlayLog(days = 30) {
  const c = await getClient();
  return ensure(await c.rpc('admin_play_log', { p_days: days })) || [];
}

// ---------------- MyCareer player assignments ----------------
/** The official player assigned to me for MyCareer: { id } · null = none · undefined = couldn't check (not set up / offline). */
export async function myAssignedPlayer() {
  try {
    if (getMode() !== 'cloud' || !isConfigured()) return undefined;
    const c = await getClient();
    const { data, error } = await c.rpc('my_assigned_player');
    if (error) return undefined;
    return data ? { id: data } : null;
  } catch { return undefined; }
}
/** Admin: every assignment { user_id, player_id }. */
export async function adminAssignments() {
  const c = await getClient();
  return ensure(await c.from('player_assignments').select('user_id,player_id')) || [];
}
/** Admin: give an account its MyCareer star (playerId null = take it away). */
export async function adminAssignPlayer(userId, playerId) {
  const c = await getClient();
  return ensure(await c.rpc('admin_assign_player', { p_user: userId, p_player: playerId || null }));
}

// ---------------- admin ----------------
export async function isAdmin() {
  try { const c = await getClient(); const { data, error } = await c.rpc('is_admin'); return !error && data === true; }
  catch { return false; }
}
/** Admin: set any player's ratings/position (the server only allows this for admins). */
export async function adminUpdatePlayer(id, attributes, position) {
  const c = await getClient();
  const rows = ensure(await c.from('players').update({ attributes, position }).eq('id', id).select('id,overall'));
  if (!rows?.length) throw new Error('Not allowed (admins only)');
  return rows[0];
}
/** The official ratings of my players (what the server has). */
export async function myOfficialRatings(userId) {
  const c = await getClient();
  return ensure(await c.from('players').select('id,attributes,position').eq('user_id', userId)) || [];
}
/** The official (server) ratings for these players, used for everyone in an online game. */
export async function officialRatingsFor(ids) {
  const c = await getClient();
  if (!ids.length) return [];
  return ensure(await c.from('players').select('id,user_id,attributes,position').in('id', ids)) || [];
}
// ---------------- online matches (server-checked) ----------------
/** Tell the server I'm playing in this online match (so the host's result can count for me). */
export async function joinOnlineMatch(matchKey, playerId, team) {
  const c = await getClient();
  ensure(await c.rpc('join_online_match', { p_key: matchKey, p_player: playerId, p_team: team }));
}
/** Host: send the final result; the server checks it and updates everyone's career stats + leaderboards. */
export async function recordOnlineMatch(payload) {
  const c = await getClient();
  return ensure(await c.rpc('record_online_match', { p: payload }));
}
export async function adminAccounts() {
  const c = await getClient();
  return ensure(await c.rpc('admin_accounts')) || [];
}

// ---------------- 3D characters (admin uploads them on the Characters page; everyone downloads them) ----------------
// Needs supabase/characters.sql (the "characters" table + public "characters" storage bucket).
export async function listCharacters() {
  const c = await getClient();
  const rows = ensure(await c.from('characters').select('id,name,path,size_bytes,updated_at').order('created_at')) || [];
  return rows.map(r => ({
    id: r.id, name: r.name, path: r.path, size: r.size_bytes,
    // the version in the URL makes browsers fetch a replaced file instead of an old cached one
    url: `${c.storage.from('characters').getPublicUrl(r.path).data.publicUrl}?v=${Date.parse(r.updated_at) || 0}`,
  }));
}
export async function uploadCharacter(id, name, blob) {
  const c = await getClient();
  const path = `${id}.glb`;
  ensure(await c.storage.from('characters').upload(path, blob, { upsert: true, contentType: 'model/gltf-binary', cacheControl: '31536000' }));
  ensure(await c.from('characters').upsert({ id, name, path, size_bytes: blob.size, updated_at: new Date().toISOString() }));
}
export async function renameCharacter(id, name) {
  const c = await getClient();
  ensure(await c.from('characters').update({ name }).eq('id', id));
}
export async function deleteCharacter(id, path) {
  const c = await getClient();
  ensure(await c.storage.from('characters').remove([path || `${id}.glb`]));
  ensure(await c.from('characters').delete().eq('id', id));
}

// ---------------- King of the Court (supabase/kotc.sql) ----------------
/** Save a finished King of the Court game for the signed-in account. Returns { record, crowned }. */
export async function kotcRecordGame(p) {
  const c = await getClient();
  const { data, error } = await c.rpc('kotc_record_game', { p });
  if (error) throw new Error(/function .* does not exist|could not find the function|schema cache/i.test(error.message) ? 'King of the Court saving isn\'t switched on yet — run supabase/kotc.sql' : friendly(error));
  return data;
}
export async function kotcMyRecord(userId) {
  const c = await getClient();
  const { data, error } = await c.from('kotc_records').select('*').eq('user_id', userId).maybeSingle();
  if (error) { if (/relation .* does not exist|could not find the table|schema cache/i.test(error.message)) return null; throw new Error(friendly(error)); }
  return data;
}
export async function kotcMyGames(limit = 20) {
  const c = await getClient();
  const { data, error } = await c.from('kotc_games').select('*').order('created_at', { ascending: false }).limit(limit);
  if (error) return [];
  return data || [];
}
/** by: 'online' (online wins) | 'streak' (best CPU streak) | 'crowns' */
export async function kotcLeaderboard(by = 'online', limit = 50) {
  const c = await getClient();
  const order = by === 'online' ? ['online_wins', 'online_best_streak'] : by === 'crowns' ? ['crowned', 'cpu_best_streak'] : ['cpu_best_streak', 'cpu_wins'];
  let q = c.from('kotc_leaderboard').select('*');
  for (const o of order) q = q.order(o, { ascending: false });
  const { data, error } = await q.limit(limit);
  if (error) { if (/relation .* does not exist|could not find the table|schema cache/i.test(error.message)) return null; throw new Error(friendly(error)); }
  return data || [];
}
