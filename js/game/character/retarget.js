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

// Bone names: Mixamo's ("mixamorig:LeftArm"), plus the other common rigs mapped onto them — Unreal / MakeHuman
// game rigs, Character Creator, VRoid / VRM, Blender Rigify and simple Blender rigs, Daz and SMPL (used by many
// AI human generators) — so a character from most tools can be driven without re-rigging.
const ALIAS = {};
// three.js drops . : / [ ] from node names when it loads a file ("upper_arm.L" -> "upper_armL"), so register both
const put = (n, mix) => { const k = n.toLowerCase(); ALIAS[k] = mix; ALIAS[k.replace(/[.:/[\]]/g, '')] = mix; };
const al = (mix, ...names) => { for (const n of names) put(n, mix); };
const both = (mixBase, ...pats) => { for (const [l, r] of pats) { put(l, 'Left' + mixBase); put(r, 'Right' + mixBase); } };
al('Hips', 'pelvis', 'hip', 'hips', 'root_hips', 'cc_base_hip', 'j_bip_c_hips', 'def-spine', 'b_hips');
al('Spine', 'spine_01', 'spine1', 'spine', 'cc_base_waist', 'j_bip_c_spine', 'abdomenlower', 'def-spine.001', 'b_spine', 'spine.001');
al('Spine1', 'spine_02', 'spine2', 'cc_base_spine01', 'j_bip_c_chest', 'abdomenupper', 'def-spine.002', 'b_spine1', 'spine.002', 'chest');
al('Spine2', 'spine_03', 'spine3', 'cc_base_spine02', 'j_bip_c_upperchest', 'chestupper', 'chestlower', 'def-spine.003', 'b_spine2', 'spine.003', 'upperchest', 'upper_chest');
al('Neck', 'neck_01', 'neck', 'cc_base_necktwist01', 'j_bip_c_neck', 'necklower', 'def-spine.004', 'b_neck', 'spine.004');
al('Head', 'head', 'cc_base_head', 'j_bip_c_head', 'def-spine.006', 'b_head', 'spine.006');
al('HeadTop_End', 'head_end', 'headtop', 'head_top', 'j_bip_c_head_end', 'head_end_end');
both('Shoulder', ['clavicle_l', 'clavicle_r'], ['cc_base_l_clavicle', 'cc_base_r_clavicle'], ['j_bip_l_shoulder', 'j_bip_r_shoulder'], ['def-shoulder.l', 'def-shoulder.r'],
  ['shoulder.l', 'shoulder.r'], ['lcollar', 'rcollar'], ['left_collar', 'right_collar'], ['b_l_shoulder', 'b_r_shoulder'], ['l_clavicle', 'r_clavicle'], ['clavicle.l', 'clavicle.r']);
both('Arm', ['upperarm_l', 'upperarm_r'], ['cc_base_l_upperarm', 'cc_base_r_upperarm'], ['j_bip_l_upperarm', 'j_bip_r_upperarm'], ['def-upper_arm.l', 'def-upper_arm.r'],
  ['upper_arm.l', 'upper_arm.r'], ['lshldrbend', 'rshldrbend'], ['left_shoulder', 'right_shoulder'], ['b_l_arm', 'b_r_arm'], ['l_upperarm', 'r_upperarm'], ['upperarm.l', 'upperarm.r'], ['arm.l', 'arm.r']);
both('ForeArm', ['lowerarm_l', 'lowerarm_r'], ['cc_base_l_forearm', 'cc_base_r_forearm'], ['j_bip_l_lowerarm', 'j_bip_r_lowerarm'], ['def-forearm.l', 'def-forearm.r'],
  ['forearm.l', 'forearm.r'], ['lforearmbend', 'rforearmbend'], ['left_elbow', 'right_elbow'], ['b_l_forearm', 'b_r_forearm'], ['l_forearm', 'r_forearm'], ['lowerarm.l', 'lowerarm.r']);
both('Hand', ['hand_l', 'hand_r'], ['cc_base_l_hand', 'cc_base_r_hand'], ['j_bip_l_hand', 'j_bip_r_hand'], ['def-hand.l', 'def-hand.r'],
  ['hand.l', 'hand.r'], ['lhand', 'rhand'], ['left_wrist', 'right_wrist'], ['b_l_hand', 'b_r_hand'], ['l_hand', 'r_hand']);
both('HandMiddle1', ['middle_01_l', 'middle_01_r'], ['cc_base_l_mid1', 'cc_base_r_mid1'], ['j_bip_l_middle1', 'j_bip_r_middle1'], ['def-f_middle.01.l', 'def-f_middle.01.r'],
  ['f_middle.01.l', 'f_middle.01.r'], ['lmid1', 'rmid1'], ['left_middle1', 'right_middle1'], ['b_l_middle1', 'b_r_middle1'], ['middle1.l', 'middle1.r']);
both('UpLeg', ['thigh_l', 'thigh_r'], ['cc_base_l_thigh', 'cc_base_r_thigh'], ['j_bip_l_upperleg', 'j_bip_r_upperleg'], ['def-thigh.l', 'def-thigh.r'],
  ['thigh.l', 'thigh.r'], ['lthighbend', 'rthighbend'], ['left_hip', 'right_hip'], ['b_l_upleg', 'b_r_upleg'], ['l_thigh', 'r_thigh'], ['upperleg.l', 'upperleg.r'], ['upper_leg.l', 'upper_leg.r']);
both('Leg', ['calf_l', 'calf_r'], ['cc_base_l_calf', 'cc_base_r_calf'], ['j_bip_l_lowerleg', 'j_bip_r_lowerleg'], ['def-shin.l', 'def-shin.r'],
  ['shin.l', 'shin.r'], ['lshin', 'rshin'], ['left_knee', 'right_knee'], ['b_l_leg', 'b_r_leg'], ['l_calf', 'r_calf'], ['lowerleg.l', 'lowerleg.r'], ['lower_leg.l', 'lower_leg.r'], ['calf.l', 'calf.r']);
both('Foot', ['foot_l', 'foot_r'], ['cc_base_l_foot', 'cc_base_r_foot'], ['j_bip_l_foot', 'j_bip_r_foot'], ['def-foot.l', 'def-foot.r'],
  ['foot.l', 'foot.r'], ['lfoot', 'rfoot'], ['left_ankle', 'right_ankle'], ['b_l_foot', 'b_r_foot'], ['l_foot', 'r_foot']);
both('ToeBase', ['ball_l', 'ball_r'], ['cc_base_l_toebase', 'cc_base_r_toebase'], ['j_bip_l_toebase', 'j_bip_r_toebase'], ['def-toe.l', 'def-toe.r'],
  ['toe.l', 'toe.r'], ['ltoe', 'rtoe'], ['left_foot', 'right_foot'], ['b_l_toe', 'b_r_toe'], ['l_toe', 'r_toe'], ['toes.l', 'toes.r']);
const MIXAMO = new Set(['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head', 'HeadTop_End',
  ...['Shoulder', 'Arm', 'ForeArm', 'Hand', 'HandMiddle1', 'UpLeg', 'Leg', 'Foot', 'ToeBase'].flatMap(b => ['Left' + b, 'Right' + b])]);
// strip "mixamorig5:" / "Armature|" / "rig:" prefixes, then map other rigs' names onto Mixamo's
const norm = (n) => {
  const s = String(n || '').replace(/^mixamorig\d*[:_]?/i, '').replace(/^.*[:|]/, '');
  if (MIXAMO.has(s)) return s;                       // already a Mixamo name (exact case: Mixamo's Spine1 ≠ SMPL's spine1)
  return ALIAS[s.toLowerCase()] || s;
};
export const boneName = norm;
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

    // ---- face the same way as the game (+z forward, character's left = +x, y up): some tools export
    // characters lying down (z-up) or facing backwards ----
    const wp = (n) => this.bones[n]?.getWorldPosition(new THREE.Vector3());
    this.object.updateMatrixWorld(true);
    if (wp('Head') && wp('Hips') && wp('Head').y < wp('Hips').y + 0.05 * Math.abs(wp('Head').distanceTo(wp('Hips')))) {
      const d = wp('Head').sub(wp('Hips'));                       // which way is "up" in the file?
      if (Math.abs(d.z) > Math.abs(d.x)) model.rotateOnWorldAxis(new THREE.Vector3(1, 0, 0), d.z > 0 ? -Math.PI / 2 : Math.PI / 2);
      else model.rotateOnWorldAxis(new THREE.Vector3(0, 0, 1), d.x > 0 ? Math.PI / 2 : -Math.PI / 2);
      this.object.updateMatrixWorld(true);
    }
    if (wp('LeftUpLeg') && wp('RightUpLeg') && wp('LeftUpLeg').x < wp('RightUpLeg').x) { model.rotateOnWorldAxis(new THREE.Vector3(0, 1, 0), Math.PI); this.object.updateMatrixWorld(true); }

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
