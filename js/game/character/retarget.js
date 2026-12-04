// Mixamo bodies driven by Grade 2K's own animation system.
//
// The game's procedural skeleton keeps doing ALL the animation exactly as before — every dribble move,
// shot, pass, layup, dunk, the foot IK and the hand-on-ball IK. It just becomes invisible. Every frame a
// realistic Mixamo character copies that skeleton: each Mixamo bone takes the same world rotation (corrected
// for the different rest pose) and the same world position as the matching game bone. Because the hands and
// feet land exactly where the game's own hands and feet are, the ball stays in sync with the dribble the same
// way it always has — and each player's own height and wingspan (bone positions) carry over.
// Optionally the player's own head (face, hair, skin) sits on the Mixamo body so everyone still looks like
// themselves.
import * as THREE from 'three';

const norm = (n) => String(n || '').replace(/^mixamorig\d*[:_]?/i, '').replace(/^.*:/, '');
// game bone -> Mixamo bone
export const MAP = {
  hips: 'Hips', spine: 'Spine', chest: 'Spine2', neck: 'Neck', head: 'Head',
  clavL: 'LeftShoulder', upperL: 'LeftArm', foreL: 'LeftForeArm', handL: 'LeftHand',
  clavR: 'RightShoulder', upperR: 'RightArm', foreR: 'RightForeArm', handR: 'RightHand',
  thighL: 'LeftUpLeg', shinL: 'LeftLeg', footL: 'LeftFoot', thighR: 'RightUpLeg', shinR: 'RightLeg', footR: 'RightFoot',
};
// limbs get re-aimed into the game's rest pose (arms down at the sides); [mixamo child used for the direction, game child]
const AIM = {
  clavL: ['LeftArm', 'upperL'], upperL: ['LeftForeArm', 'foreL'], foreL: ['LeftHand', 'handL'], handL: ['LeftHandMiddle1', null],
  clavR: ['RightArm', 'upperR'], upperR: ['RightForeArm', 'foreR'], foreR: ['RightHand', 'handR'], handR: ['RightHandMiddle1', null],
  thighL: ['LeftLeg', 'shinL'], shinL: ['LeftFoot', 'footL'], thighR: ['RightLeg', 'shinR'], shinR: ['RightFoot', 'footR'],
};
const ORDER = ['hips', 'spine', 'chest', 'neck', 'head', 'clavL', 'upperL', 'foreL', 'handL', 'clavR', 'upperR', 'foreR', 'handR', 'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR'];

const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();

/**
 * How much thicker each body part is than the Mixamo model, from the player's build:
 * bulk (weight for their height) fills out the torso and legs, strength builds the arms, shoulders and chest.
 * dims.bulk / dims.mus run about -0.5 (very light / weak) … 1 (very heavy / very strong).
 */
export function girth(g, d) {
  const b = d?.bulk ?? 0, m = d?.mus ?? 0;
  switch (g) {
    case 'hips': return 1 + 0.38 * b + 0.04 * m;
    case 'spine': return 1 + 0.45 * b + 0.08 * m;
    case 'chest': return 1 + 0.28 * b + 0.18 * m;
    case 'neck': return 1 + 0.16 * b + 0.14 * m;
    case 'upperL': case 'upperR': return 1 + 0.22 * b + 0.32 * m;
    case 'foreL': case 'foreR': return 1 + 0.1 * b + 0.22 * m;
    case 'thighL': case 'thighR': return 1 + 0.32 * b + 0.12 * m;
    case 'shinL': case 'shinR': return 1 + 0.12 * b + 0.08 * m;
    default: return 1;
  }
}

/** Does this model have a Mixamo-style skeleton we can drive? */
export function isMixamoRig(model) {
  const names = new Set(); model.traverse(o => { if (o.isBone) names.add(norm(o.name)); });
  return ['Hips', 'Spine', 'LeftArm', 'LeftForeArm', 'LeftHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'Head'].every(n => names.has(n));
}

/** Point `bone` so the direction bone→child equals `dir` (world), with the smallest rotation. */
function aimBone(bone, child, dir) {
  bone.updateWorldMatrix(true, false); child.updateWorldMatrix(true, false);
  bone.getWorldPosition(_a); child.getWorldPosition(_b);
  const cur = _b.sub(_a).normalize();
  _q.setFromUnitVectors(cur, dir);
  bone.getWorldQuaternion(_q2);
  const want = _q.multiply(_q2);                                // desired world rotation
  bone.parent.getWorldQuaternion(_q3).invert();
  bone.quaternion.copy(_q3.multiply(want));
  bone.updateWorldMatrix(false, true);
}

/**
 * Put a Mixamo body on a game character.
 * @param char      result of buildCharacter() (its skeleton keeps animating; its meshes get hidden)
 * @param template  a loaded Mixamo model (Object3D with a SkinnedMesh) — cloned per player
 * @param opts      { keepHead: show the player's own face/hair, colors: { skin, jersey, shorts, shoes }, shadows }
 */
export class MixamoBody {
  constructor(char, template, clone, opts = {}) {
    this.char = char; this.opts = opts;
    const model = this.model = clone(template);
    this.object = new THREE.Group(); this.object.name = 'mixamo-body'; this.object.add(model);
    this.bones = {};
    model.traverse(o => {
      if (o.isBone) { const n = norm(o.name); if (!this.bones[n]) this.bones[n] = o; }
      if (o.isMesh || o.isSkinnedMesh) { o.castShadow = !!opts.shadows; o.receiveShadow = !!opts.shadows; o.frustumCulled = false; }
    });
    this._colorize(opts.colors || {});

    // ---- size the Mixamo body to the player (uniform scale so the hips line up), then capture its rest pose ----
    const gb = char.bones;
    char.root.updateMatrixWorld(true);
    // measure the rest height from the skeleton (feet → top of head); file bounding boxes can't be trusted
    this.object.updateMatrixWorld(true);
    const wy = (n) => this.bones[n] ? this.bones[n].getWorldPosition(new THREE.Vector3()).y : null;
    const top = wy('HeadTop_End') ?? (wy('Head') + (wy('Head') - wy('Neck')) * 2.2);
    const bottom = Math.min(wy('LeftToeBase') ?? wy('LeftFoot'), wy('RightToeBase') ?? wy('RightFoot')) - (wy('LeftFoot') - (wy('LeftToeBase') ?? wy('LeftFoot'))) * 0.6;
    const mh = Math.max(0.01, top - bottom);
    const k = (char.dims.H * 0.985) / mh;
    model.scale.multiplyScalar(k);
    this.object.updateMatrixWorld(true);
    model.position.y -= (wy('LeftFoot') - char.dims.ankleY) / model.parent.scale.y;
    this.object.updateMatrixWorld(true);

    // ---- pose the Mixamo skeleton into the game's rest pose (arms down at the sides) and remember it ----
    const gw = (n) => gb[n].getWorldPosition(new THREE.Vector3());
    for (const g of ORDER) {
      const mb = this.bones[MAP[g]]; if (!mb || !AIM[g]) continue;
      const [mChildName, gChild] = AIM[g];
      const mc = this.bones[mChildName]; if (!mc) continue;
      const dir = gChild ? gw(gChild).sub(gw(g)).normalize() : new THREE.Vector3(0, -1, 0);
      aimBone(mb, mc, dir);
    }
    this.object.updateMatrixWorld(true);
    // the game skeleton's rest world rotations (root not rotated yet) and the Mixamo bones' aligned rest rotations
    this.align = {}; this.scale = {};
    for (const g of ORDER) {
      const mb = this.bones[MAP[g]]; if (!mb) continue;
      const qg = gb[g].getWorldQuaternion(new THREE.Quaternion());
      const qm = mb.getWorldQuaternion(new THREE.Quaternion());
      this.align[g] = qg.invert().multiply(qm);                  // offset: game rest → Mixamo rest
      mb.matrixWorld.decompose(_p, _q, _s);
      // weight and strength make the body thicker: scale each bone across (local X/Z), never along its length (Y)
      const w = girth(g, char.dims);
      this.scale[g] = _s.clone().multiply(new THREE.Vector3(w, 1, w));
    }
    // hide the game's own meshes (the skeleton keeps working); optionally keep the player's own head
    this.hidden = [];
    char.root.traverse(o => {
      if (!o.isMesh) return;
      let keep = false;
      if (opts.keepHead) for (let p = o.parent; p; p = p.parent) if (p === gb.head) { keep = true; break; }
      if (!keep) { o.visible = false; this.hidden.push(o); }
    });
    this.headBone = this.bones.Head;
  }

  /** Copy the game skeleton's pose onto the Mixamo body. Call after the animator has updated. */
  sync() {
    const gb = this.char.bones;
    if (!this.object.parent && this.char.root.parent) this.char.root.parent.add(this.object);
    this.char.root.updateMatrixWorld(true);
    for (const g of ORDER) {
      const mb = this.bones[MAP[g]]; if (!mb) continue;
      gb[g].matrixWorld.decompose(_p, _q, _s);
      _q.multiply(this.align[g]);                                 // game rotation + rest-pose correction
      const sc = (g === 'head' && this.opts.keepHead) ? _s.copy(this.scale[g]).multiplyScalar(0.001) : this.scale[g];
      _m.compose(_p, _q, sc);
      mb.parent.updateWorldMatrix(false, false);
      _m2.copy(mb.parent.matrixWorld).invert().multiply(_m);
      _m2.decompose(mb.position, mb.quaternion, mb.scale);
      mb.updateMatrixWorld(true);
    }
  }

  /** Team / skin colors on the Mixamo materials (by material name). */
  _colorize(c) {
    const tint = (m, col, amt = 1) => { if (!m || !col || !m.color) return; const t = new THREE.Color(col); m.color.lerp(t, amt); m.needsUpdate = true; };
    this.model.traverse(o => {
      if (!o.isMesh) return;
      o.material = Array.isArray(o.material) ? o.material.map(m => m.clone()) : o.material.clone();
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        const n = `${m.name} ${o.name}`.toLowerCase(), on = o.name.toLowerCase();
        if ('shininess' in m) m.shininess = Math.min(m.shininess, 30);
        // many Mixamo characters share one material across every piece: go by the piece's own name first
        if (/shirt|jersey|top|tank|torso|hoodie|jacket/.test(on)) { tint(m, c.jersey, m.map ? 0.75 : 1); continue; }
        if (/short|pant|trouser|jean|bottom/.test(on)) { tint(m, c.shorts || c.jersey, m.map ? 0.7 : 1); continue; }
        if (/shoe|sneaker|boot/.test(on)) { tint(m, c.shoes, m.map ? 0.55 : 1); continue; }
        if (/hair|lash|brow|eye/.test(on)) continue;
        if (/joint/.test(n)) tint(m, c.jersey, 1);                                    // X/Y Bot: joints = team color
        else if (/alpha_body|surface/.test(n)) tint(m, c.skin, 0.85);                 // X/Y Bot: body = skin tone
        else if (/skin|body|face|head|arm|hand/.test(n)) { if (!m.map) tint(m, c.skin, 0.8); }
        else if (/top|shirt|jersey|torso|tank|upper|cloth|hoodie|jacket/.test(n)) tint(m, c.jersey, m.map ? 0.65 : 1);
        else if (/bottom|short|pant|lower|trouser|jean/.test(n)) tint(m, c.shorts || c.jersey, m.map ? 0.55 : 1);
        else if (/shoe|sneaker|boot|foot/.test(n)) tint(m, c.shoes, m.map ? 0.5 : 1);
      }
    });
  }

  dispose() {
    for (const o of this.hidden) o.visible = true;
    this.object.parent?.remove(this.object);
    this.object.traverse(o => { if (o.isMesh) { const ms = Array.isArray(o.material) ? o.material : [o.material]; ms.forEach(m => m.dispose?.()); } });
  }
}
