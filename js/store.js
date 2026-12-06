// Local save layer. Data lives in localStorage (fast, works offline) and, when you're signed in,
// is mirrored to your own Supabase project by js/cloud/sync.js. Each account gets its own namespace,
// so two people signing in on the same browser never see each other's players.
import { defaultAttributes, calcOverall, TEMPLATES } from './data/attributes.js';
import { levelFromXp, ACHIEVEMENTS } from './data/levels.js';

let NS = ''; // '' = offline / this browser only; 'u_<userId>.' when signed in
const SYNCED = ['players', 'settings', 'stats', 'myplayer', 'profile', 'deleted'];
const K = (name) => `grade2k.${NS}${name}.v1`;
const KEYS = {
  get players() { return K('players'); },
  get settings() { return K('settings'); },
  get stats() { return K('stats'); },
  get me() { return K('myplayer'); },
  get profile() { return K('profile'); },
  get deleted() { return K('deleted'); },
};
export function setNamespace(userId) { NS = userId ? `u_${userId}.` : ''; }
export function getNamespace() { return NS; }

const listeners = new Set();
/** Subscribe to any saved change (used by cloud sync). Returns an unsubscribe function. */
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch { return fallback; }
}
function write(key, value, { silent = false } = {}) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    if (!silent) listeners.forEach(fn => { try { fn(key); } catch (e) { console.error(e); } });
    return true;
  } catch (e) {
    alert('Could not save — browser storage is full. Try removing a few player photos.');
    return false;
  }
}

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// ---------- Players ----------
export function newPlayer() {
  return {
    id: null,
    name: '',
    nickname: '',
    number: 0,
    position: 'SG',
    heightIn: 74,
    wingspanIn: 76,
    weightLb: 175,
    hand: 'Right',
    appearance: {
      skin: '#c68642', hairStyle: 'short', hairColor: '#1b1b1b',
      jersey: '#1d4ed8', jerseyAccent: '#ffffff', shoes: '#f8fafc', accessory: 'none',
    },
    photo: null,
    archetypeOverride: '',
    attributes: defaultAttributes(60),
  };
}

export function getPlayers() { return read(KEYS.players, []); }
export function getPlayer(id) { return getPlayers().find(p => p.id === id) || null; }

export function savePlayer(p) {
  const players = getPlayers();
  const now = Date.now();
  if (!p.id) { p.id = uid(); p.createdAt = now; }
  p.updatedAt = now;
  p.overall = calcOverall(p.attributes, p.position); // cached for sorting; always recomputed on save
  const i = players.findIndex(x => x.id === p.id);
  if (i >= 0) players[i] = p; else players.push(p);
  return write(KEYS.players, players) ? p : null;
}

export function duplicatePlayer(id) {
  const src = getPlayer(id);
  if (!src) return null;
  const copy = structuredClone(src);
  copy.id = null;
  copy.name = `${src.name} (Copy)`;
  if (copy.nickname?.trim()) copy.nickname = `${src.nickname} (Copy)`;
  return savePlayer(copy);
}

export function deletePlayer(id) {
  const del = read(KEYS.deleted, {}); del[id] = Date.now(); write(KEYS.deleted, del, { silent: true });
  write(KEYS.players, getPlayers().filter(p => p.id !== id));
  const stats = getAllStats(); delete stats[id]; write(KEYS.stats, stats);
  if (getMyPlayerId() === id) setMyPlayerId(null);
}

export function addDemoPlayers() {
  const mk = (name, nickname, number, position, heightIn, wingspanIn, weightLb, tpl, look) => {
    const p = newPlayer();
    Object.assign(p, { name, nickname, number, position, heightIn, wingspanIn, weightLb });
    p.attributes = TEMPLATES[tpl]();
    Object.assign(p.appearance, look);
    return savePlayer(p);
  };
  mk('Demo Splash', 'Splash', 3, 'SG', 75, 78, 180, 'Shooter', { skin: '#8d5524', jersey: '#0ea5e9', hairStyle: 'fade' });
  mk('Demo Rocket', 'Rocket', 1, 'PG', 70, 73, 160, 'Slasher', { skin: '#f1c27d', jersey: '#ef4444', hairStyle: 'curly', hairColor: '#4a2c17' });
  mk('Demo Tower', 'Tower', 34, 'C', 83, 88, 250, 'Big Man', { skin: '#5c3a21', jersey: '#16a34a', hairStyle: 'bald', accessory: 'headband' });
}

// ---------- MyPLAYER ----------
export function getMyPlayerId() { return read(KEYS.me, null); }
export function setMyPlayerId(id) { write(KEYS.me, id); }

// ---------- Practice stats ----------
export const EMPTY_STATS = () => ({
  sessions: 0, pts: 0, fgm: 0, fga: 0, tpm: 0, tpa: 0, ftm: 0, fta: 0,
  greens: 0, dunks: 0, layups: 0, bestStreak: 0, seconds: 0,
  reb: 0, stl: 0, blk: 0, games: 0, wins: 0,
});
export function getAllStats() { return read(KEYS.stats, {}); }
export function getStats(id) { return { ...EMPTY_STATS(), ...(getAllStats()[id] || {}) }; }
export function updateStats(id, fn) {
  const all = getAllStats();
  const s = { ...EMPTY_STATS(), ...(all[id] || {}) };
  fn(s);
  all[id] = s;
  write(KEYS.stats, all);
}
export function resetAllStats() { write(KEYS.stats, {}); }

// ---------- Settings ----------
export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || '');
export const DEFAULT_KEYBINDS = {
  forward: 'KeyW', back: 'KeyS', left: 'KeyA', right: 'KeyD',
  sprint: 'ShiftLeft', jump: 'Space', shoot: 'KeyE', finish: 'KeyG',
  defend: 'KeyH', steal: 'KeyR', freeThrow: 'KeyY', camera: 'KeyN', help: 'KeyJ',
  shiftLock: IS_MAC ? 'MetaLeft' : 'ControlLeft', // ⌘ on Mac, Ctrl on Windows
  cross: 'KeyZ', hesi: 'KeyX', stepback: 'KeyC', spin: 'KeyV', btb: 'KeyF', btl: 'KeyB',
  euro: 'KeyQ', // euro step (with the ball)
  dspin: 'KeyT', // spin dribble (keeps the dribble going)
};
// v3 control layout: these keys are set for everyone once (the rest keep any custom binding)
const V3_ACTIONS = ['shoot', 'sprint', 'shiftLock', 'cross', 'hesi', 'stepback', 'spin', 'btb', 'btl', 'finish', 'camera'];
export const KEYBIND_LABELS = {
  forward: 'Move forward', back: 'Move back', left: 'Move left', right: 'Move right',
  jump: 'Jump / contest / rebound (ball loose)', shoot: 'Shoot (hold & release) — hold it at the rim to dunk', finish: 'Layup / floater (near rim)',
  defend: 'Defensive stance — hands out, slows the ball handler (hold, on defense)', steal: 'Steal (defense) / Post up (hold, with the ball)', dspin: 'Spin dribble (keeps dribbling the whole way)',
  cross: 'Crossover', euro: 'Euro step (with the ball)', btl: 'Between the legs', btb: 'Behind the back', spin: 'Spin move · set a screen (without the ball)', hesi: 'Hesitation', stepback: 'Step-back', freeThrow: 'Pass (team games) / free-throw line (Shootaround)', camera: 'Switch camera', help: 'Show / hide controls', shiftLock: 'Shift lock on/off (camera locks behind you, mouse aims)',
};
export const DEFAULT_SETTINGS = {
  keybinds: { ...DEFAULT_KEYBINDS },
  volume: 0.7,
  shadows: true,
  quality: 'high',          // high | low
  cameraDistance: 'default', // close | default | far
  showShotDetails: true,    // show make % next to timing feedback
  showControls: true,
  mouseSens: 1,             // shift-lock mouse sensitivity
  announcer: true,          // spoken play-by-play in team games / MyCareer
  announcerVolume: 0.9,
};
export function getSettings() {
  const s = read(KEYS.settings, {});
  // v2: shooting moved from left click to holding E (layup/dunk-only moved from E to F)
  if (!s.bindsV2 && s.keybinds) {
    if (s.keybinds.shoot === 'Mouse0') s.keybinds.shoot = 'KeyE';
    if (s.keybinds.finish === 'KeyE') s.keybinds.finish = 'KeyF';
  }
  s.bindsV2 = true;
  // v3: Z cross · X hesi · C step-back · V spin · F behind-the-back · ⌘/Ctrl shift lock
  if (!s.bindsV3 && s.keybinds) {
    for (const a of V3_ACTIONS) s.keybinds[a] = DEFAULT_KEYBINDS[a];
    const taken = new Set(V3_ACTIONS.map(a => DEFAULT_KEYBINDS[a]));
    for (const [a, code] of Object.entries(s.keybinds)) if (!V3_ACTIONS.includes(a) && taken.has(code)) s.keybinds[a] = DEFAULT_KEYBINDS[a];
  }
  s.bindsV3 = true;
  // v4: defensive stance moved from Q to H (show / hide controls moved from H to J)
  if (!s.bindsV4 && s.keybinds) {
    if (!s.keybinds.defend || s.keybinds.defend === 'KeyQ') s.keybinds.defend = 'KeyH';
    if (!s.keybinds.help || s.keybinds.help === 'KeyH') s.keybinds.help = 'KeyJ';
  }
  s.bindsV4 = true;
  // v5: the spin dribble takes T; quick pass / free-throw spot moves from T to Y
  if (!s.bindsV5 && s.keybinds) {
    if (!s.keybinds.freeThrow || s.keybinds.freeThrow === 'KeyT') s.keybinds.freeThrow = 'KeyY';
    if (!s.keybinds.dspin) s.keybinds.dspin = Object.values(s.keybinds).includes('KeyT') ? null : 'KeyT';
    if (!s.keybinds.dspin) delete s.keybinds.dspin;
  }
  s.bindsV5 = true;
  return { ...DEFAULT_SETTINGS, ...s, keybinds: { ...DEFAULT_KEYBINDS, ...(s.keybinds || {}) } };
}
export function saveSettings(s) { write(KEYS.settings, s); }

// ---------- Backup ----------
export function exportAll() {
  return JSON.stringify({
    app: 'grade2k', version: 1, exportedAt: new Date().toISOString(),
    players: getPlayers(), stats: getAllStats(), settings: getSettings(), me: getMyPlayerId(), profile: getProfile(),
  }, null, 2);
}
export function importAll(text) {
  const data = JSON.parse(text);
  if (data.app !== 'grade2k' || !Array.isArray(data.players)) throw new Error('Not a Grade 2K backup file');
  write(KEYS.players, data.players);
  write(KEYS.stats, data.stats || {});
  if (data.settings) write(KEYS.settings, data.settings);
  write(KEYS.me, data.me ?? null);
  if (data.profile) write(KEYS.profile, data.profile);
}
export function clearAll() { SYNCED.forEach(n => localStorage.removeItem(K(n))); listeners.forEach(fn => fn('clear')); }

// ---------- Profile, XP and session history ----------
const EMPTY_PROFILE = () => ({ displayName: '', xp: 0, createdAt: Date.now(), sessions: [], achievements: {} });
export function getProfile() { return { ...EMPTY_PROFILE(), ...read(KEYS.profile, {}) }; }
export function saveProfile(p) { p.updatedAt = Date.now(); write(KEYS.profile, p); }

// ---------- Per-player progression ----------
// Every player has their own level, XP, jump-shot form, form upgrades and finishing packages.
// Stored in the (private, synced) profile under prog[playerId]; each player starts at level 1.
const EMPTY_PROG = () => ({ xp: 0, shotForm: null, formUpgrades: {}, layupPkg: null, dunkPkg: null });
export function getProg(playerId) { return { ...EMPTY_PROG(), ...((getProfile().prog || {})[playerId] || {}) }; }
export function saveProg(playerId, prog) {
  if (!playerId || playerId === 'rookie') return;
  const p = getProfile();
  p.prog = { ...(p.prog || {}), [playerId]: { ...prog, updatedAt: Date.now() } };
  saveProfile(p);
}
/** Overwrite my players' ratings/position with the server's official ones (no-op if they already match). */
export function setOfficialRatings(rows) {
  const players = getPlayers();
  let changed = false;
  for (const r of rows) {
    const p = players.find(x => x.id === r.id);
    if (!p) continue;
    if (JSON.stringify(p.attributes) !== JSON.stringify(r.attributes) || p.position !== r.position) {
      p.attributes = { ...p.attributes, ...r.attributes }; p.position = r.position;
      p.overall = calcOverall(p.attributes, p.position); changed = true;
    }
  }
  if (changed) write(KEYS.players, players, { silent: true });
  return changed;
}
export const playerLevel = (playerId) => levelFromXp(getProg(playerId).xp).level;

/** Add XP to a player (and to the account total, used for achievements). Returns that player's levels before/after. */
export function addXp(amount, playerId) {
  const p = getProfile();
  p.xp = Math.max(0, Math.round(p.xp + amount));
  saveProfile(p);
  if (!playerId || playerId === 'rookie') return { before: 1, after: 1, xp: 0 };
  const g = getProg(playerId);
  const before = levelFromXp(g.xp).level;
  g.xp = Math.max(0, Math.round(g.xp + amount));
  saveProg(playerId, g);
  return { before, after: levelFromXp(g.xp).level, xp: g.xp };
}

/** Lifetime totals across every player, plus profile level (for achievements and the profile page). */
export function lifetimeTotals() {
  const all = getAllStats();
  const t = { ...EMPTY_STATS() };
  for (const s of Object.values(all)) for (const k of Object.keys(t)) t[k] = k === 'bestStreak' ? Math.max(t[k], s[k] || 0) : t[k] + (s[k] || 0);
  const prof = getProfile();
  for (const s of prof.sessions || []) if (s.rookie) for (const k of ['pts', 'fgm', 'fga', 'tpm', 'tpa', 'ftm', 'fta', 'greens', 'dunks']) t[k] += s[k] || 0;
  t.level = levelFromXp(prof.xp).level;
  return t;
}

/** Unlock any newly earned achievements; returns the new ones. */
export function checkAchievements() {
  const p = getProfile();
  const t = lifetimeTotals();
  const fresh = ACHIEVEMENTS.filter(a => !p.achievements[a.id] && a.test(t));
  if (fresh.length) { fresh.forEach(a => { p.achievements[a.id] = Date.now(); }); saveProfile(p); }
  return fresh;
}

export function logSession(entry) {
  const p = getProfile();
  p.sessions = [{ at: Date.now(), ...entry }, ...(p.sessions || [])].slice(0, 40);
  saveProfile(p);
}

// ---------- Whole save (for cloud sync) ----------
export function getSaveBlob() {
  return {
    app: 'grade2k', version: 2,
    players: getPlayers(), settings: read(KEYS.settings, {}), stats: getAllStats(),
    myplayer: getMyPlayerId(), profile: getProfile(), deleted: read(KEYS.deleted, {}),
  };
}
/** Replace local data with a save (no change events, so sync doesn't echo it back). */
export function applySaveBlob(b) {
  write(KEYS.players, b.players || [], { silent: true });
  write(KEYS.settings, b.settings || {}, { silent: true });
  write(KEYS.stats, b.stats || {}, { silent: true });
  write(KEYS.me, b.myplayer ?? null, { silent: true });
  write(KEYS.profile, b.profile || EMPTY_PROFILE(), { silent: true });
  write(KEYS.deleted, b.deleted || {}, { silent: true });
}
/** Does this namespace have anything worth keeping? */
export function hasLocalData() { return getPlayers().length > 0 || getProfile().xp > 0; }
/** Read another namespace's save without switching to it (used to import offline players into an account). */
export function peekSave(userId) {
  const prev = NS; setNamespace(userId); const b = getSaveBlob(); NS = prev; return b;
}

// ---------- Helpers ----------
export const fmtHeight = (inches) => `${Math.floor(inches / 12)}'${inches % 12}"`;
export const displayName = (p) => p.nickname?.trim() || p.name?.trim() || 'Unnamed';
