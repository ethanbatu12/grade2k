// Friends, online status and game invites — all on the shared Supabase project (see supabase/friends.sql).
//  - friends / requests / invites come from server functions that only return what you're allowed to see
//  - live updates: Supabase Realtime "postgres_changes" (Realtime applies the same Row Level Security)
//  - online status: this tab updates your user_presence row every ~25 s and whenever you move between
//    menu / lobby / game; a row that stops updating counts as offline after 90 s (closed tab, lost wifi…).
//    Closing the tab also sends a last "offline" right away when the browser allows it.
import { getClient, isConfigured } from './cloud.js';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';
import { currentRoom } from '../net/room.js';

const HEARTBEAT_MS = 25000;
let me = null, channel = null, beat = null, poll = null, token = null, refreshT = null, lastPresence = '';
let state = { friends: [], requests: [], invites: [], loaded: false, error: null };
const listeners = new Set();

export const getSocial = () => state;
export const socialUser = () => me;
/** Subscribe to changes: fn(state, event?) where event = { type: 'request' | 'invite' | 'inviteAnswer' | 'friendAdded', ... } */
export function onSocial(fn) { listeners.add(fn); try { fn(state); } catch (e) { console.error(e); } return () => listeners.delete(fn); }
const notify = (ev) => listeners.forEach(fn => { try { fn(state, ev); } catch (e) { console.error(e); } });

async function rpc(name, args) {
  const c = await getClient();
  const { data, error } = await c.rpc(name, args);
  if (error) {
    if (/function .* does not exist|could not find the function/i.test(error.message || '')) throw new Error('Friends aren\'t switched on yet — the game owner needs to run supabase/friends.sql');
    throw new Error(error.message || 'Something went wrong');
  }
  return data;
}

// ---------------- status ----------------
export const STATUS_LABEL = { online: 'Online', lobby: 'In Lobby', game: 'In Game', offline: 'Offline' };
/** Where am I? (menu = online, lobby = in a room, game = playing) */
function myStatus() {
  const h = location.hash || '#/';
  const room = currentRoom();
  if (/^#\/online\/play/.test(h) || /^#\/game\//.test(h)) return { status: 'game', room_code: room && /^#\/online\/play/.test(h) ? room.code : null, mode: room?.game?.mode || null };
  const m = h.match(/^#\/room\/([A-Za-z0-9]{4,6})$/);
  if (m) return { status: 'lobby', room_code: m[1].toUpperCase(), mode: room?.host?.()?.cfg?.mode || null };
  return { status: 'online', room_code: null, mode: null };
}
async function pushPresence(force = false) {
  if (!me) return;
  const s = myStatus(), key = JSON.stringify(s);
  if (!force && key === lastPresence) return;
  lastPresence = key;
  try {
    const c = await getClient();
    const { data } = await c.auth.getSession();
    token = data?.session?.access_token || token;
    const { error } = await c.from('user_presence').upsert({ user_id: me.id, ...s });
    if (error) throw error;
  } catch (e) { lastPresence = ''; console.warn('presence', e.message || e); }
}
/** Last-gasp "offline" when the tab closes (keepalive request survives the page going away). */
function sendOffline() {
  if (!me || !token) return;
  try {
    fetch(`${SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/user_presence?user_id=eq.${me.id}`, {
      method: 'PATCH', keepalive: true,
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ status: 'offline' }),
    });
  } catch {}
}
const onHash = () => setTimeout(() => pushPresence(), 300);
const onHide = () => sendOffline();
const onShow = () => { if (document.visibilityState === 'visible') { lastPresence = ''; pushPresence(true); refresh(); } };

// ---------------- data ----------------
export async function refresh() {
  if (!me) return state;
  try {
    const [friends, requests, invites] = await Promise.all([rpc('my_friends'), rpc('my_friend_requests'), rpc('my_game_invites')]);
    state = { friends: friends || [], requests: requests || [], invites: invites || [], loaded: true, error: null };
  } catch (e) { state = { ...state, loaded: true, error: e.message }; }
  notify();
  return state;
}
const soon = () => { clearTimeout(refreshT); refreshT = setTimeout(refresh, 250); };

function subscribe(c) {
  const id = me.id;
  channel = c.channel(`g2k-social-${id}`);
  const watch = (table, filter, fn) => channel.on('postgres_changes', { event: '*', schema: 'public', table, ...(filter ? { filter } : {}) }, fn);
  watch('friend_requests', `to_user=eq.${id}`, async (p) => {
    await refresh();
    if (p.eventType === 'INSERT' && p.new?.status === 'pending') notify({ type: 'request', id: p.new.id, from: p.new.from_user, name: state.requests.find(r => r.id === p.new.id)?.other_name || 'Someone' });
  });
  watch('friend_requests', `from_user=eq.${id}`, async (p) => {
    await refresh();
    if (p.eventType === 'UPDATE' && p.new?.status === 'accepted') notify({ type: 'friendAdded', id: p.new.to_user, name: state.friends.find(f => f.friend_id === p.new.to_user)?.display_name || 'Your friend' });
  });
  watch('friendships', `user_id=eq.${id}`, soon);
  watch('user_presence', null, soon);
  watch('game_invites', `to_user=eq.${id}`, async (p) => {
    await refresh();
    if (p.eventType === 'INSERT' && p.new?.status === 'pending') {
      const inv = state.invites.find(i => i.id === p.new.id);
      if (inv) notify({ type: 'invite', invite: inv });
    }
    if (p.eventType === 'UPDATE' && p.new?.status === 'cancelled') notify({ type: 'inviteGone', id: p.new.id });
  });
  watch('game_invites', `from_user=eq.${id}`, (p) => {
    if (p.eventType === 'UPDATE' && ['accepted', 'declined'].includes(p.new?.status)) {
      notify({ type: 'inviteAnswer', status: p.new.status, name: state.friends.find(f => f.friend_id === p.new.to_user)?.display_name || 'Your friend', code: p.new.room_code });
    }
  });
  channel.subscribe((s) => { if (s === 'SUBSCRIBED') refresh(); });
}

/** Turn on friends for a signed-in account (called by sync when you sign in). */
export async function startSocial(user) {
  if (!isConfigured() || !user) return;
  if (me?.id === user.id && channel) return;
  stopSocial(false);
  me = user;
  const c = await getClient();
  subscribe(c);
  pushPresence(true);
  beat = setInterval(() => pushPresence(true), HEARTBEAT_MS);
  poll = setInterval(refresh, 30000); // also ages out friends who went quiet (offline after 90 s)
  window.addEventListener('hashchange', onHash);
  window.addEventListener('pagehide', onHide);
  document.addEventListener('visibilitychange', onShow);
  refresh();
}
export function stopSocial(sayOffline = true) {
  if (sayOffline) sendOffline();
  clearInterval(beat); clearInterval(poll); clearTimeout(refreshT);
  window.removeEventListener('hashchange', onHash);
  window.removeEventListener('pagehide', onHide);
  document.removeEventListener('visibilitychange', onShow);
  if (channel) getClient().then(c => c.removeChannel(channel)).catch(() => {});
  channel = null; me = null; lastPresence = '';
  state = { friends: [], requests: [], invites: [], loaded: false, error: null };
  notify();
}

// ---------------- actions ----------------
export async function sendFriendRequest(userId) { const r = await rpc('send_friend_request', { p_to: userId }); refresh(); return r; }
export async function respondFriendRequest(id, accept) { await rpc('respond_friend_request', { p_id: id, p_accept: accept }); await refresh(); }
export async function cancelFriendRequest(id) { await rpc('cancel_friend_request', { p_id: id }); await refresh(); }
export async function removeFriend(userId) { await rpc('remove_friend', { p_other: userId }); await refresh(); }
export async function sendGameInvite(userId, code, mode) { return rpc('send_game_invite', { p_to: userId, p_code: code, p_mode: mode }); }
/** Returns { room_code, mode } when accepted. */
export async function respondGameInvite(id, accept) {
  const rows = await rpc('respond_game_invite', { p_id: id, p_accept: accept });
  state = { ...state, invites: state.invites.filter(i => i.id !== id) }; notify();
  return Array.isArray(rows) ? rows[0] : rows;
}
export function dismissInvite(id) { state = { ...state, invites: state.invites.filter(i => i.id !== id) }; notify(); }

/** Find accounts by username. */
export async function searchUsers(q) {
  const s = String(q || '').trim().replace(/[%,()*\\]/g, '');
  if (s.length < 2) return [];
  const c = await getClient();
  const { data, error } = await c.from('profiles').select('id,display_name').ilike('display_name', `%${s}%`).order('display_name').limit(25);
  if (error) throw new Error(error.message);
  return (data || []).filter(r => r.id !== me?.id);
}
/** Someone's public profile: name, their players (builds + career stats), and status if you're friends. */
export async function userProfile(userId) {
  const c = await getClient();
  const [{ data: prof, error }, { data: players }] = await Promise.all([
    c.from('profiles').select('id,display_name,created_at').eq('id', userId).maybeSingle(),
    c.from('player_cards').select('*').eq('user_id', userId).order('overall', { ascending: false }),
  ]);
  if (error) throw new Error(error.message);
  let status = null;
  if (me) status = await rpc('status_of', { p_user: userId }).catch(() => null);
  return { profile: prof, players: players || [], status };
}

/** Relationship with someone: 'me' | 'friend' | 'sent' | 'received' | 'none' */
export function relationTo(userId) {
  if (me && userId === me.id) return 'me';
  if (state.friends.some(f => f.friend_id === userId)) return 'friend';
  const r = state.requests.find(x => x.from_user === userId || x.to_user === userId);
  if (r) return r.incoming ? 'received' : 'sent';
  return 'none';
}
