// The game owner's players ("official players"): everyone sees them in the Player Database and can play
// against them. Read-only — they come from the public players table, so only the owner (and the admin
// rating tools) can change them. Cached in localStorage so the game can look one up without waiting.
import { OWNER_USER_ID } from './config.js';
import { isConfigured } from './cloud.js';

const KEY = 'grade2k.official.v1';
let cache = null;
const read = () => { if (cache) return cache; try { cache = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { cache = null; } return cache; };

export const toBuild = (r) => ({
  id: r.id, official: true, owner: r.owner || '', level: r.level || 1,
  name: r.name || '', nickname: r.nickname || '', number: r.number ?? 0, position: r.position,
  heightIn: r.height_in, wingspanIn: r.wingspan_in || r.height_in, weightLb: r.weight_lb, hand: r.hand || 'Right',
  attributes: { ...(r.attributes || {}) }, appearance: { ...(r.appearance || {}) },
});

/** The owner's players (cached; pass fresh=true to refetch). Never throws. */
export async function loadOfficialPlayers(fresh = false) {
  if (!fresh && read()) return cache;
  if (!OWNER_USER_ID || !isConfigured()) return [];
  try {
    const { getClient } = await import('./cloud.js');
    const c = await getClient();
    const { data, error } = await c.from('player_cards').select('*').eq('user_id', OWNER_USER_ID).order('overall', { ascending: false });
    if (error) throw error;
    cache = (data || []).map(toBuild);
    try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch {}
    return cache;
  } catch (e) { console.warn('official players', e); return read() || []; }
}
/** Already-loaded official player by id (or null). */
export const getOfficialPlayer = (id) => (read() || []).find(p => p.id === id) || null;
/** A player you can play as: one of yours, or one of the owner's (read-only). */
export async function anyPlayer(id) {
  const { getPlayer } = await import('../store.js');
  return getPlayer(id) || getOfficialPlayer(id);
}
