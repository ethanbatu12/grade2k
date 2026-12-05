// Mixamo support: stores the FBX files you download from mixamo.com (in this browser's IndexedDB —
// they are several MB each, too big for the cloud save) and turns them into an animated player.
import * as THREE from 'three';

export const SLOTS = [
  { id: 'character', label: 'Character (with skin)', search: 'Characters tab → pick any character', required: true, skin: true },
  { id: 'idle', label: 'Idle', search: 'idle', required: true },
  { id: 'run', label: 'Run', search: 'running  (tick "In Place")', required: true },
  { id: 'walk', label: 'Walk', search: 'walking  (tick "In Place")' },
  { id: 'dribble', label: 'Dribble', search: 'dribble / basketball dribble' },
  { id: 'shot', label: 'Jump shot', search: 'jump shot / shooting / basketball shot' },
  { id: 'layup', label: 'Layup', search: 'layup' },
  { id: 'dunk', label: 'Dunk', search: 'dunk / slam dunk' },
  { id: 'jump', label: 'Jump', search: 'jump' },
  { id: 'defense', label: 'Defense', search: 'defense / defensive idle / sidestep' },
];

const DB = 'grade2k-assets', STORE = 'mixamo';
const ENABLED_KEY = 'grade2k.mixamo.enabled';
export const isMixamoEnabled = () => localStorage.getItem(ENABLED_KEY) === '1';
export const setMixamoEnabled = (v) => localStorage.setItem(ENABLED_KEY, v ? '1' : '0');

function db() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(out?.result ?? out);
    t.onerror = () => reject(t.error);
  });
}
export async function saveSlot(slot, file) {
  const buf = await file.arrayBuffer();
  await tx('readwrite', s => s.put({ name: file.name, size: file.size, at: Date.now(), buf }, slot));
}
export const removeSlot = (slot) => tx('readwrite', s => s.delete(slot));
export async function getAllSlots() {
  const d = await db();
  return new Promise((resolve, reject) => {
    const out = {};
    const t = d.transaction(STORE, 'readonly');
    const req = t.objectStore(STORE).openCursor();
    req.onsuccess = () => { const c = req.result; if (c) { out[c.key] = c.value; c.continue(); } };
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
  });
}

let loaderP = null;
const getLoader = () => (loaderP ||= import('three/addons/loaders/FBXLoader.js').then(m => new m.FBXLoader()));

/** Mixamo clips move the hips forward; we keep the bounce but remove the travel so the game moves the player. */
function stripRootMotion(clip) {
  for (const tr of clip.tracks) {
    if (!/hips\.position$/i.test(tr.name)) continue;
    const v = tr.values, x0 = v[0], z0 = v[2];
    for (let i = 0; i < v.length; i += 3) { v[i] = x0; v[i + 2] = z0; }
  }
  return clip;
}

/** Parse the stored files into a ready-to-use animated character, or null if there's no character file. */
export async function loadMixamoCharacter(heightM, { shadows = true, files = null } = {}) {
  files = files || await getAllSlots();
  if (!files.character) return null;
  const loader = await getLoader();
  const model = loader.parse(files.character.buf, '');
  const box = new THREE.Box3().setFromObject(model);
  const h = Math.max(0.01, box.max.y - box.min.y);
  model.scale.multiplyScalar(heightM / h);
  model.traverse(o => {
    if (o.isMesh) {
      o.castShadow = shadows; o.receiveShadow = shadows; o.frustumCulled = false;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach(m => { if (m && 'shininess' in m) m.shininess = Math.min(m.shininess, 30); });
    }
  });
  const clips = {};
  for (const s of SLOTS) {
    if (s.id === 'character' || !files[s.id]) continue;
    try {
      const obj = loader.parse(files[s.id].buf, '');
      if (obj.animations?.[0]) clips[s.id] = stripRootMotion(obj.animations[0]);
    } catch (e) { console.warn(`Mixamo ${s.id} failed to load`, e); }
  }
  if (!clips.idle && model.animations?.[0]) clips.idle = stripRootMotion(model.animations[0]);
  return new MixamoPlayer(model, clips);
}

const ONE_SHOT = { shot: 1.0, layup: 0.9, dunk: 1.0, jump: 0.9 }; // seconds each one-shot clip is squeezed into

export class MixamoPlayer {
  constructor(model, clips) {
    this.root = new THREE.Group();
    this.root.add(model);
    this.model = model;
    this.mixer = new THREE.AnimationMixer(model);
    this.actions = {};
    for (const [k, clip] of Object.entries(clips)) {
      const a = this.mixer.clipAction(clip);
      if (ONE_SHOT[k]) { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; a.timeScale = clip.duration / ONE_SHOT[k]; }
      this.actions[k] = a;
    }
    this.state = null;
    this.speed = 0;
    this.clipNames = Object.keys(clips);
  }
  pick(actor) {
    const has = (k) => !!this.actions[k];
    const act = actor.action;
    if (act) {
      if (act.type === 'jumpshot' || act.type === 'freethrow') return has('shot') ? 'shot' : has('jump') ? 'jump' : 'idle';
      if (act.type === 'layup') return has('layup') ? 'layup' : has('shot') ? 'shot' : has('jump') ? 'jump' : 'idle';
      if (act.type === 'dunk') return has('dunk') ? 'dunk' : has('jump') ? 'jump' : 'idle';
    }
    if (!actor.onGround) return has('jump') ? 'jump' : 'idle';
    if (actor.defending && has('defense')) return 'defense';
    if (this.speed > 3.2) return has('run') ? 'run' : has('walk') ? 'walk' : 'idle';
    if (this.speed > 0.4) return has('walk') ? 'walk' : has('run') ? 'run' : 'idle';
    return actor.hasBall && has('dribble') ? 'dribble' : 'idle';
  }
  update(actor, ball, dt) {
    this.root.position.set(actor.pos.x, actor.pos.y, actor.pos.z);
    this.root.rotation.set(0, actor.facing, 0);
    this.speed += (Math.hypot(actor.vel.x, actor.vel.z) - this.speed) * Math.min(1, dt * 10);
    const next = this.pick(actor);
    // restart one-shots when a new action begins
    const actKey = actor.action ? `${actor.action.type}` : null;
    if (next !== this.state || (ONE_SHOT[next] && actKey && actKey !== this.lastAct)) {
      const nA = this.actions[next], oA = this.actions[this.state];
      if (nA) { nA.reset(); nA.setEffectiveWeight(1); nA.fadeIn(0.18).play(); }
      if (oA && oA !== nA) oA.fadeOut(0.18);
      this.state = next;
    }
    this.lastAct = actKey;
    const a = this.actions[this.state];
    if (a && !ONE_SHOT[this.state]) {
      a.timeScale = this.state === 'run' ? Math.max(0.6, Math.min(1.6, this.speed / 4.5))
        : this.state === 'walk' ? Math.max(0.6, Math.min(1.6, this.speed / 1.4)) : 1;
    }
    this.mixer.update(dt);
  }
  dispose() {
    this.mixer.stopAllAction();
    this.root.traverse(o => { o.geometry?.dispose?.(); const m = o.material; (Array.isArray(m) ? m : m ? [m] : []).forEach(x => { x.map?.dispose?.(); x.dispose?.(); }); });
  }
}

// ---------------- Mixamo bodies driven by the game's own animations (see character/retarget.js) ----------------
// mode: 'off' | 'me' (only your player — to test) | 'all' (every player). Everyone gets 'all' by default:
// the game ships its own Mixamo characters (assets/mixamo/), so every friend sees the same bodies.
const MODE_KEY = 'grade2k.mixamo.body2';
// The game's built-in Mixamo characters. Each player always gets the same one (picked from their id), so
// everyone looks a bit different and every friend sees the same body on the same player.
// To add one: put its .glb in assets/mixamo/ and add a line here. `id` never changes (players save it).
// Characters the admin uploads on the Characters page (stored in Supabase) are added to this list for everyone.
const BUILT_IN = [
  { id: 'ch38', name: 'Default (built-in)', url: 'assets/mixamo/character.glb' },
];
export const CHARACTERS = [...BUILT_IN];
const CLOUD_KEY = 'grade2k.characters';
const setCloud = (list) => { CHARACTERS.splice(BUILT_IN.length, Infinity, ...list.filter(c => c && c.id && c.url && !BUILT_IN.some(b => b.id === c.id)).map(c => ({ ...c, cloud: true }))); };
try { setCloud(JSON.parse(localStorage.getItem(CLOUD_KEY) || '[]')); } catch {}   // last known list, right away
let cloudLoad = null;
/** Fetch the uploaded characters (once per page load unless fresh). Never throws; resolves to CHARACTERS. */
export function loadCloudCharacters(fresh = false) {
  if (cloudLoad && !fresh) return cloudLoad;
  cloudLoad = (async () => {
    try {
      const { isConfigured, listCharacters } = await import('../cloud/cloud.js');
      if (!isConfigured()) return CHARACTERS;
      const list = await Promise.race([listCharacters(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 5000))]);
      setCloud(list);
      try { localStorage.setItem(CLOUD_KEY, JSON.stringify(list)); } catch {}
    } catch (e) { console.warn('characters', e.message || e); }
    return CHARACTERS;
  })();
  return cloudLoad;
}
/** Characters page: try out a file before it's uploaded (only this browser). */
export function addTempCharacter(id, name, url) { removeTempCharacter(id); CHARACTERS.push({ id, name, url, temp: true }); }
export function removeTempCharacter(id) { const i = CHARACTERS.findIndex(c => c.id === id && c.temp); if (i >= 0) CHARACTERS.splice(i, 1); }
export const SHARED_CHARACTER_URL = CHARACTERS[0].url;
export const mixamoBodyMode = () => localStorage.getItem(MODE_KEY) || 'all';
export const setMixamoBodyMode = (m) => localStorage.setItem(MODE_KEY, m);
// the character's own realistic face by default; the old game-made head only if someone turns it back on
export const keepOwnHeads = () => localStorage.getItem(MODE_KEY + '.head2') === '1';
export const setKeepOwnHeads = (v) => localStorage.setItem(MODE_KEY + '.head2', v ? '1' : '0');
let cloneFn = null;
const templates = new Map();   // key -> loaded model
const loading = new Map();     // key -> promise
const hash = (s) => { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
/** Which built-in character a player gets (same answer on every computer). */
export const characterInfo = (player) => {
  const pick = player?.appearance?.mixamo;           // chosen in the player editor (a character id), or automatic
  const byId = CHARACTERS.find(c => c.id === pick);
  if (byId) return byId;
  if (Number.isInteger(pick) && CHARACTERS[pick]) return CHARACTERS[pick];
  // automatic: only the game's built-in characters — an uploaded character only shows up on players it's assigned to
  return BUILT_IN[hash(player?.baseId || player?.id || player?.name || '') % BUILT_IN.length];
};
export const characterFor = (player) => characterInfo(player).url;
const picked = (player) => !!player?.appearance?.mixamo && CHARACTERS.some(c => c.id === player.appearance.mixamo);
async function loadModel(key, src) {
  if (templates.has(key)) return templates.get(key);
  if (loading.has(key)) return loading.get(key);
  const p = (async () => {
    cloneFn ||= (await import('three/addons/utils/SkeletonUtils.js')).clone;
    const { isMixamoRig } = await import('./character/retarget.js');
    let model;
    if (src.buf) model = (await getLoader()).parse(src.buf, '');
    else model = (await new (await import('three/addons/loaders/GLTFLoader.js')).GLTFLoader().loadAsync(src.url)).scene;
    if (!isMixamoRig(model)) throw new Error("That character doesn't have a Mixamo skeleton (download it from mixamo.com as FBX Binary, T-pose)");
    templates.set(key, model);
    return model;
  })();
  loading.set(key, p);
  try { return await p; } finally { loading.delete(key); }
}
async function uploaded() { const f = await getAllSlots().catch(() => ({})); return f.character || null; }
/**
 * Get Mixamo bodies ready. A character you uploaded on the Mixamo page (this browser only) is used for
 * everyone; otherwise the game's built-in characters. Returns something truthy when bodies are on.
 */
export async function prepareMixamoBody({ url = null, force = false, players = null } = {}) {
  if (!url && mixamoBodyMode() === 'off' && !force) return null;
  await loadCloudCharacters();   // so every computer agrees on who looks like whom
  try {
    if (url) return await loadModel(url, { url });
    const up = await uploaded();
    if (up && !players?.some(p => picked(p))) return await loadModel(`slot:${up.at}`, up);
    const urls = players ? [...new Set(players.map(characterFor))] : [CHARACTERS[0].url];
    const ms = await Promise.all(urls.map(u => loadModel(u, { url: u }).catch(e => { console.warn('Mixamo character', u, e); return null; })));
    return ms.find(Boolean) || null;
  } catch (e) { console.warn('Mixamo character', e); if (force) throw e; return null; }
}
/** Start downloading the built-in characters in the background so the first game doesn't wait for them. */
export function preloadMixamoBody() {
  if (mixamoBodyMode() === 'off') return;
  // the default body + the list of uploaded ones (each game downloads the characters it actually needs)
  (async () => { await loadCloudCharacters(); await loadModel(CHARACTERS[0].url, { url: CHARACTERS[0].url }).catch(() => {}); })();
}
/** Give a game character a Mixamo body (if Mixamo bodies are on for this player). */
export async function attachMixamoBody(char, player, { mine = false, shadows = true } = {}) {
  const mode = mixamoBodyMode();
  // a character you assigned to a player always shows; "my player only" just keeps the automatic ones off
  if (mode === 'off' || (mode === 'me' && !mine && !picked(player))) return null;
  // a character picked for this player (player editor / Characters page) beats a "try my own" upload
  const up = picked(player) ? null : await uploaded();
  const u = characterFor(player);
  const template = up ? (templates.get(`slot:${up.at}`) || await loadModel(`slot:${up.at}`, up).catch(() => null)) : (templates.get(u) || await loadModel(u, { url: u }).catch(() => null));
  if (!template) return null;
  const { MixamoBody } = await import('./character/retarget.js');
  const ap = player.appearance || {};
  char.mixamoBody = new MixamoBody(char, template, cloneFn, { keepHead: keepOwnHeads(), shadows, colors: { skin: ap.skin, jersey: ap.jersey, shorts: ap.jersey, shoes: ap.shoes } });
  return char.mixamoBody;
}
