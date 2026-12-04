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
// the game ships its own Mixamo character (assets/mixamo/character.glb), so every friend sees the same bodies.
const MODE_KEY = 'grade2k.mixamo.body2';
export const SHARED_CHARACTER_URL = 'assets/mixamo/character.glb';
export const mixamoBodyMode = () => localStorage.getItem(MODE_KEY) || 'all';
export const setMixamoBodyMode = (m) => localStorage.setItem(MODE_KEY, m);
export const keepOwnHeads = () => localStorage.getItem(MODE_KEY + '.head') !== '0';
export const setKeepOwnHeads = (v) => localStorage.setItem(MODE_KEY + '.head', v ? '1' : '0');
let template = null, templateKey = null, cloneFn = null, loading = null;
/**
 * Load the Mixamo character once; later calls reuse it. A character you uploaded on the Mixamo page (this
 * browser only) wins; otherwise everyone gets the game's own shared character.
 */
export async function prepareMixamoBody({ url = null, force = false } = {}) {
  if (!url && mixamoBodyMode() === 'off' && !force) return null;
  const files = url ? {} : await getAllSlots().catch(() => ({}));
  const key = url || (files.character ? `slot:${files.character.at}` : 'shared');
  if (template && templateKey === key) return template;
  if (loading?.key === key) return loading.p;
  const p = (async () => {
    cloneFn ||= (await import('three/addons/utils/SkeletonUtils.js')).clone;
    const { isMixamoRig } = await import('./character/retarget.js');
    let model;
    if (files.character) model = (await getLoader()).parse(files.character.buf, '');
    else {
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
      model = (await new GLTFLoader().loadAsync(url || SHARED_CHARACTER_URL)).scene;
    }
    if (!isMixamoRig(model)) throw new Error("That character doesn't have a Mixamo skeleton (download it from mixamo.com as FBX Binary, T-pose)");
    template = model; templateKey = key;
    return template;
  })();
  loading = { key, p };
  try { return await p; } catch (e) { console.warn('Mixamo character', e); if (force) throw e; return template; } finally { if (loading?.p === p) loading = null; }
}
/** Start downloading the shared character in the background so the first game doesn't wait for it. */
export function preloadMixamoBody() { if (mixamoBodyMode() !== 'off') prepareMixamoBody().catch(() => {}); }
/** Give a game character a Mixamo body (if Mixamo bodies are on for this player and a character is loaded). */
export async function attachMixamoBody(char, player, { mine = false, shadows = true } = {}) {
  const mode = mixamoBodyMode();
  if (!template || mode === 'off' || (mode === 'me' && !mine)) return null;
  const { MixamoBody } = await import('./character/retarget.js');
  const ap = player.appearance || {};
  char.mixamoBody = new MixamoBody(char, template, cloneFn, { keepHead: keepOwnHeads(), shadows, colors: { skin: ap.skin, jersey: ap.jersey, shorts: ap.jersey, shoes: ap.shoes } });
  return char.mixamoBody;
}
