// Get a character file (Ara 3D Gen, Mixamo, Character Creator, VRoid, …) ready for the game, in the browser:
//   1. load it (.glb / .gltf / .fbx)
//   2. check its skeleton can be driven by the game (bone names are matched across common rigs, see retarget.js)
//   3. shrink it: textures down to 2048 (color) / 1024 (the rest), old-style materials → standard ones,
//      animations dropped (the game makes all the movement itself)
//   4. write one compact .glb that every friend downloads
import * as THREE from 'three';
import { boneName } from './retarget.js';

const NEEDED = ['Hips', 'Spine', 'Head', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand',
  'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot'];
const NICE = ['Neck', 'Spine2', 'LeftShoulder', 'RightShoulder', 'LeftToeBase', 'RightToeBase', 'HeadTop_End'];

/** Load a File into a three.js scene. */
export async function loadCharacterFile(file) {
  const buf = await file.arrayBuffer();
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (ext === 'fbx') {
    const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
    const scene = new FBXLoader().parse(buf, '');
    await texturesReady(scene);          // FBX textures (embedded) finish decoding a moment later
    return { scene, animations: [] };
  }
  if (ext === 'glb' || ext === 'gltf') {
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    const g = await new Promise((res, rej) => new GLTFLoader().parse(buf, '', res, rej));
    return { scene: g.scene, animations: g.animations || [] };
  }
  throw new Error('Use a .glb, .gltf or .fbx file');
}

/** Wait (up to ~10 s) until every texture in the scene has its picture loaded. */
async function texturesReady(scene, ms = 10000) {
  const texs = new Set();
  scene.traverse(o => { if (o.isMesh) for (const m of [].concat(o.material)) for (const k of ['map', 'normalMap', 'emissiveMap', 'alphaMap', 'bumpMap', 'specularMap']) if (m[k]) texs.add(m[k]); });
  const ready = (t) => { const i = t.image; return !!i && (i.width > 0 || i.naturalWidth > 0) && (i.complete !== false); };
  const end = performance.now() + ms;
  while ([...texs].some(t => !ready(t)) && performance.now() < end) await new Promise(r => setTimeout(r, 100));
  // a texture whose file wasn't in the export: drop it (otherwise it would export as nothing / break)
  scene.traverse(o => { if (o.isMesh) for (const m of [].concat(o.material)) for (const k of ['map', 'normalMap', 'emissiveMap', 'alphaMap', 'bumpMap', 'specularMap']) if (m[k] && !ready(m[k])) { m[k] = null; m.needsUpdate = true; } });
}

/** What's in it, and can the game drive it? */
export function inspectCharacter(scene) {
  const bones = new Map(), raw = [];
  let tris = 0, meshes = 0, skinned = 0, maxTex = 0;
  const mats = new Set(), texs = new Set();
  scene.updateMatrixWorld(true);
  scene.traverse(o => {
    if (o.isBone) { raw.push(o.name); const n = boneName(o.name); if (!bones.has(n)) bones.set(n, o.name); }
    if (o.isMesh) {
      meshes++; if (o.isSkinnedMesh) skinned++;
      const g = o.geometry; tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
      for (const m of [].concat(o.material)) {
        mats.add(m);
        for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'specularMap', 'bumpMap', 'alphaMap']) {
          const t = m[k]; if (t?.image) { texs.add(t); maxTex = Math.max(maxTex, t.image.width || 0, t.image.height || 0); }
        }
      }
    }
  });
  const missing = NEEDED.filter(n => !bones.has(n));
  const missingNice = NICE.filter(n => !bones.has(n));
  const box = new THREE.Box3().setFromObject(scene), size = box.getSize(new THREE.Vector3());
  const problems = [];
  if (!raw.length) problems.push('It has no skeleton. Export it rigged (with bones) — or upload it to mixamo.com to auto-rig it first.');
  else if (missing.length) problems.push(`The game couldn't find these bones: ${missing.join(', ')}. Run it through mixamo.com's auto-rigger, then download it as FBX (T-pose, no animation).`);
  if (!skinned) problems.push('Its body isn\'t attached to the skeleton (no skinned mesh) — export it rigged.');
  return {
    ok: !problems.length, problems, missingNice,
    rig: raw.some(n => /mixamorig/i.test(n)) ? 'Mixamo' : raw.length ? 'other (matched by bone names)' : 'none',
    bones: raw.length, matched: NEEDED.length - missing.length, needed: NEEDED.length,
    tris: Math.round(tris), meshes, materials: mats.size, textures: texs.size, maxTex,
    height: +Math.max(size.x, size.y, size.z).toFixed(2),
  };
}

// ---- shrinking ----
const hasAlpha = (img) => {
  try {
    const c = document.createElement('canvas'); const w = c.width = Math.min(64, img.width), h = c.height = Math.min(64, img.height);
    const g = c.getContext('2d'); g.drawImage(img, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data; for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return true;
  } catch {}
  return false;
};
function shrinkTexture(t, max, keepAlpha) {
  const img = t.image; if (!img || !img.width) return t;
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const w = Math.max(4, Math.round(img.width * k)), h = Math.max(4, Math.round(img.height * k));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d').drawImage(img, 0, 0, w, h);
  const out = t.clone(); out.image = c; out.needsUpdate = true;
  out.userData = { ...(t.userData || {}), mimeType: keepAlpha ? 'image/png' : 'image/jpeg' };
  return out;
}
function toStandard(m) {
  if (m.isMeshStandardMaterial) return m;
  const s = new THREE.MeshStandardMaterial({
    name: m.name, color: m.color?.clone() ?? new THREE.Color(1, 1, 1), map: m.map || null, normalMap: m.normalMap || null,
    transparent: m.transparent, opacity: m.opacity ?? 1, alphaTest: m.alphaTest || 0, side: m.side,
    roughness: 0.75, metalness: 0, emissive: m.emissive?.clone?.() ?? new THREE.Color(0), emissiveMap: m.emissiveMap || null,
  });
  if (m.alphaMap) s.alphaMap = m.alphaMap;
  return s;
}

/**
 * Shrink and re-export as one .glb. Returns { blob, before, after }.
 * maxColor = largest color texture side (2048), maxOther = normal / other maps (1024).
 */
export async function packCharacter(scene, { maxColor = 2048, maxOther = 1024, onStep = () => {} } = {}) {
  onStep('Trimming the model…');
  // facial expression shapes (blinks, jaw open…) are a full copy of the body each — the game doesn't use them;
  // and many exports repeat each corner for every triangle — share them (often 3-5x fewer points)
  const { mergeVertices } = await import('three/addons/utils/BufferGeometryUtils.js');
  scene.traverse(o => {
    if (!o.isMesh) return;
    let g = o.geometry;
    if (Object.keys(g.morphAttributes || {}).length) { g = g.clone(); g.morphAttributes = {}; g.morphTargetsRelative = false; o.morphTargetInfluences = undefined; o.morphTargetDictionary = undefined; }
    for (const k of Object.keys(g.attributes)) if (/^(color|uv[1-9]|_)/i.test(k) && k !== 'color') g.deleteAttribute(k);
    if (!g.index) { try { g = mergeVertices(g, 1e-4); } catch {} }
    o.geometry = g;
  });
  await texturesReady(scene);
  onStep('Shrinking textures…');
  const done = new Map();
  const shrink = (t, max, alpha) => { if (!t) return t; const key = t.uuid + ':' + max; if (!done.has(key)) done.set(key, shrinkTexture(t, max, alpha)); return done.get(key); };
  scene.traverse(o => {
    if (!o.isMesh) return;
    o.material = [].concat(o.material).map(m0 => {
      const m = toStandard(m0);
      const alpha = !!(m.map && (m.transparent || m.alphaTest > 0) && hasAlpha(m.map.image));
      if (m.map) m.map = shrink(m.map, maxColor, alpha);
      if (m.normalMap) m.normalMap = shrink(m.normalMap, maxOther, false);
      if (m.emissiveMap) m.emissiveMap = shrink(m.emissiveMap, maxOther, false);
      if (m.alphaMap) m.alphaMap = shrink(m.alphaMap, maxOther, false);
      // maps that cost a lot and barely show at game distance
      m.roughnessMap = null; m.metalnessMap = null; m.aoMap = null;
      m.needsUpdate = true;
      return m;
    });
    if (o.material.length === 1) o.material = o.material[0];
    o.castShadow = o.receiveShadow = true;
  });
  // drop anything that isn't the character: cameras, lights, empty helpers stay harmless; animations go
  onStep('Writing the game file…');
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
  const out = await new GLTFExporter().parseAsync(scene, { binary: true, animations: [], onlyVisible: false, maxTextureSize: maxColor });
  return new Blob([out], { type: 'model/gltf-binary' });
}

/** A short id from a name: "Tall Guy #2" -> "tall-guy-2". */
export const slugify = (name) => String(name || '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 36) || 'character';
