// Online rooms over Supabase Realtime (your existing Supabase project — no extra server).
// A room is a realtime channel named after its code. Presence = who's in the lobby (name, team, ready,
// player build). Broadcast messages carry the lobby settings, the start signal, players' controls to the
// host, and the host's game state back to everyone.
import { getClient } from '../cloud/cloud.js';

export const MODES = { '1v1': 1, '2v2': 2, '3v3': 3, '5v5': 5 };
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const newCode = () => Array.from({ length: 5 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
export const cleanCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);

/** A stable id for this browser tab (two tabs = two different players). */
export function clientId() {
  let id = sessionStorage.getItem('grade2k.cid');
  if (!id) { id = 'c' + Math.random().toString(36).slice(2, 10); sessionStorage.setItem('grade2k.cid', id); }
  return id;
}

let current = null; // the room this tab is in (kept across screens: lobby → game → lobby)
export const currentRoom = () => current;

/**
 * Join (or create) a room. `me` = { name, userId, team, ready, host, build, playerId, joinedAt }.
 * Returns a room object: { code, cid, members(), on(event, fn), send(event, payload), setMe(patch), leave() }.
 */
export async function joinRoom(code, me) {
  if (current && current.code === code) return current;
  if (current) await current.leave();
  const c = await getClient();
  const cid = clientId();
  const ch = c.channel(`g2k-room-${code}`, { config: { broadcast: { self: false, ack: false }, presence: { key: cid } } });
  const handlers = new Map();
  const emit = (ev, payload) => (handlers.get(ev) || []).forEach(fn => { try { fn(payload); } catch (e) { console.error(e); } });
  let state = {};
  ch.on('presence', { event: 'sync' }, () => { state = ch.presenceState(); emit('members', members()); });
  for (const ev of ['lobby', 'start', 'input', 'snap', 'end', 'left', 'kick', 'chat']) ch.on('broadcast', { event: ev }, ({ payload }) => emit(ev, payload));
  const members = () => Object.entries(state).map(([key, metas]) => ({ cid: key, ...(metas[metas.length - 1] || {}) }))
    .sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0));
  let mine = { ...me, cid, joinedAt: me.joinedAt || Date.now() };
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Could not reach the online server — check your internet')), 12000);
    ch.subscribe((status) => {
      if (status === 'SUBSCRIBED') { clearTimeout(t); resolve(); }
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') { clearTimeout(t); reject(new Error('Online rooms are not available right now')); }
    });
  });
  await ch.track(mine);
  const room = {
    code, cid,
    members,
    me: () => mine,
    on(ev, fn) { if (!handlers.has(ev)) handlers.set(ev, []); handlers.get(ev).push(fn); return () => handlers.set(ev, handlers.get(ev).filter(f => f !== fn)); },
    off(ev) { handlers.delete(ev); },
    send(ev, payload) { return ch.send({ type: 'broadcast', event: ev, payload }); },
    async setMe(patch) { mine = { ...mine, ...patch }; await ch.track(mine); },
    host() { const ms = members(); return ms.find(m => m.host) || null; },
    isHost() { return !!mine.host; },
    game: null,               // filled in when the match starts: { roster, mode, config, matchKey }
    leaveGame() { /* stays in the room (back to the lobby) */ },
    async leave() {
      try { if (mine.host) await room.send('left', { host: true }); } catch {}
      try { await ch.untrack(); } catch {}
      try { await c.removeChannel(ch); } catch {}
      if (current === room) current = null;
    },
  };
  current = room;
  return room;
}
