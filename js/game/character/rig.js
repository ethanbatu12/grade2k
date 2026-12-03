// Builds a skinned humanoid basketball player from a saved player's body + appearance.
// Skeleton (19 bones) + one continuous skinned body + skinned uniform + rigid head, hands and shoes.
import * as THREE from 'three';
import { SkinBuilder, smooth, gauss } from './builder.js';
import { skinMaterial, faceMaterial, eyeMaterial, hairMaterial, jerseyMaterial, shortsMaterial, sockMaterial, shoeMaterials, darken } from './materials.js';

export const BONES = ['hips', 'spine', 'chest', 'neck', 'head',
  'clavL', 'upperL', 'foreL', 'handL', 'clavR', 'upperR', 'foreR', 'handR',
  'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR'];
const I = Object.fromEntries(BONES.map((b, i) => [b, i]));
const PARENT = { spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck', clavL: 'chest', upperL: 'clavL', foreL: 'upperL', handL: 'foreL', clavR: 'chest', upperR: 'clavR', foreR: 'upperR', handR: 'foreR', thighL: 'hips', shinL: 'thighL', footL: 'shinL', thighR: 'hips', shinR: 'thighR', footR: 'shinR' };

export function measure(p) {
  const H = p.heightIn * 0.0254;
  const W = (p.wingspanIn || p.heightIn) * 0.0254;
  const bmi = (p.weightLb || 180) * 703 / (p.heightIn * p.heightIn);
  const bulk = Math.max(-0.5, Math.min(1, (bmi - 23) / 7));
  const mus = Math.max(-0.5, Math.min(1, ((p.attributes?.strength ?? 60) - 55) / 40));
  const sh = 0.105 * H;
  const hand = 0.105 * H;
  const arm = Math.max(0.28 * H, W / 2 - sh - hand);
  const hx = 0.09 * H;
  return {
    H, W, bulk, mus, sh, hx, hand,
    L1: arm * 0.52, L2: arm * 0.48,
    hipY: 0.52 * H, kneeY: 0.285 * H, ankleY: 0.045 * H, shY: 0.80 * H,
    T: 0.235 * H, S: 0.24 * H,
    headY: 0.865 * H, headC: 0.9335 * H,
  };
}

export function buildCharacter(p, { shadows = true, detail = 'high' } = {}) {
  const d = measure(p);
  const { H } = d;
  const ap = p.appearance || {};
  const seg = detail === 'high' ? 28 : 18;

  // ---------- skeleton (bind pose: standing, arms straight down, facing +z) ----------
  const world = {
    hips: [0, 0.545 * H, 0], spine: [0, 0.60 * H, 0], chest: [0, 0.70 * H, 0], neck: [0, 0.825 * H, 0.004 * H], head: [0, d.headY, 0.008 * H],
    clavL: [0.02 * H, d.shY, 0], upperL: [d.sh, d.shY, 0], foreL: [d.sh, d.shY - d.L1, 0], handL: [d.sh, d.shY - d.L1 - d.L2, 0],
    clavR: [-0.02 * H, d.shY, 0], upperR: [-d.sh, d.shY, 0], foreR: [-d.sh, d.shY - d.L1, 0], handR: [-d.sh, d.shY - d.L1 - d.L2, 0],
    thighL: [d.hx, d.hipY, 0], shinL: [d.hx, d.kneeY, 0], footL: [d.hx, d.ankleY, 0],
    thighR: [-d.hx, d.hipY, 0], shinR: [-d.hx, d.kneeY, 0], footR: [-d.hx, d.ankleY, 0],
  };
  const bones = {};
  for (const name of BONES) {
    const b = new THREE.Bone(); b.name = name;
    const w = world[name], pw = PARENT[name] ? world[PARENT[name]] : [0, 0, 0];
    b.position.set(w[0] - pw[0], w[1] - pw[1], w[2] - pw[2]);
    bones[name] = b;
    if (PARENT[name]) bones[PARENT[name]].add(b);
  }
  const root = new THREE.Group();
  root.add(bones.hips);
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(BONES.map(n => bones[n])); // bind inverses from the pose above

  const k = 1 + 0.12 * d.bulk;            // girth
  const mArm = 1 + 0.12 * d.mus + 0.06 * d.bulk;
  const mChest = 1 + 0.05 * d.mus;
  const w1 = (b) => [[I[b], 1]];
  const w2 = (a, wa, b) => [[I[a], wa], [I[b], 1 - wa]];
  const boxy = (n) => (th) => 1 / Math.pow(Math.pow(Math.abs(Math.cos(th)), n) + Math.pow(Math.abs(Math.sin(th)), n), 1 / n);

  // ---------- body ----------
  const body = new SkinBuilder();
  const torsoSpec = [
    // y,    rx,    rz,   weights
    [0.455, 0.078, 0.066, w1('hips')],
    [0.49, 0.096, 0.080, w1('hips')],
    [0.53, 0.100, 0.081, w2('hips', 0.85, 'spine')],
    [0.57, 0.095, 0.074, w2('hips', 0.35, 'spine')],
    [0.61, 0.089, 0.069, w1('spine')],
    [0.65, 0.094, 0.071, w2('spine', 0.55, 'chest')],
    [0.69, 0.103, 0.077, w2('chest', 0.85, 'spine')],
    [0.73, 0.112, 0.082, w1('chest')],
    [0.765, 0.118, 0.081, w1('chest')],
    [0.795, 0.114, 0.073, w1('chest')],
    [0.812, 0.094, 0.064, w2('chest', 0.75, 'neck')],
    [0.828, 0.052, 0.049, w2('neck', 0.6, 'chest')],
    [0.848, 0.037, 0.04, w1('neck')],
    [0.875, 0.035, 0.038, w2('neck', 0.4, 'head')],
  ];
  const torsoRings = torsoSpec.map(([y, rx, rz, w]) => {
    const chest = y > 0.68 && y < 0.81 ? mChest : 1;
    const neck = y > 0.82;
    const underShorts = y < 0.565 ? 0.9 : 1;
    return { c: [0, y * H, (neck ? 0.006 : 0) * H], rx: rx * H * (neck ? 1 : k) * chest * underShorts, ry: rz * H * (neck ? 1 : k) * chest * underShorts, w, y };
  });
  const torsoMod = (th, r) => {
    const s = Math.sin(th);
    const yy = r.y;
    let m = yy > 0.6 && yy < 0.81 ? boxy(2.5)(th) : 1;
    if (yy > 0.71 && yy < 0.78 && s > 0) m *= 1 + 0.05 * (1 + d.mus) * Math.pow(s, 2) * (1 - 0.6 * Math.pow(Math.abs(Math.cos(th * 1)), 8)); // pecs
    if (yy > 0.72 && yy < 0.80 && s < 0) m *= 1 + 0.035 * Math.pow(-s, 1.5); // lats / shoulder blades
    if (yy > 0.47 && yy < 0.55 && s < 0) m *= 1 + 0.13 * Math.pow(-s, 2);   // glutes
    if (yy > 0.58 && yy < 0.66 && s > 0) m *= 0.97;                          // flat stomach
    return m;
  };
  body.tube(torsoRings, seg, { mod: torsoMod, capStart: true });

  const armRings = (side) => {
    const x = side * d.sh, up = side > 0 ? 'upperL' : 'upperR', fo = side > 0 ? 'foreL' : 'foreR', ha = side > 0 ? 'handL' : 'handR', cl = side > 0 ? 'clavL' : 'clavR';
    const y0 = d.shY, L1 = d.L1, L2 = d.L2;
    const spec = [
      [y0 + 0.032 * H, 0.030, [[I.chest, 0.6], [I[up], 0.4]], 0],
      [y0 + 0.014 * H, 0.046, [[I[up], 0.65], [I[cl], 0.2], [I.chest, 0.15]], -0.004],
      [y0 - 0.02 * H, 0.048, [[I[up], 0.9], [I[cl], 0.1]], -0.002],
      [y0 - 0.3 * L1, 0.044, w1(up), 0],
      [y0 - 0.55 * L1, 0.042, w1(up), 0],
      [y0 - 0.85 * L1, 0.034, [[I[up], 0.85], [I[fo], 0.15]], 0],
      [y0 - L1, 0.032, [[I[up], 0.5], [I[fo], 0.5]], 0],
      [y0 - L1 - 0.18 * L2, 0.036, [[I[fo], 0.9], [I[up], 0.1]], 0],
      [y0 - L1 - 0.45 * L2, 0.032, w1(fo), 0],
      [y0 - L1 - 0.85 * L2, 0.024, [[I[fo], 0.8], [I[ha], 0.2]], 0],
      [y0 - L1 - L2 - 0.004 * H, 0.021, [[I[ha], 0.6], [I[fo], 0.4]], 0],
    ];
    return spec.map(([y, r, w, xo], j) => ({ c: [x + side * xo * H, y, 0], rx: r * H * mArm * (j >= 7 ? 0.88 : 1), ry: r * H * mArm * (j >= 7 ? 1.12 : 1), w, j }));
  };
  const armMod = (th, r) => (r.j === 4 && Math.sin(th) > 0 ? 1 + 0.12 * (1 + d.mus) * Math.pow(Math.sin(th), 2) : 1) // biceps
    * (r.j === 4 && Math.sin(th) < 0 ? 1 + 0.06 * (1 + d.mus) * Math.pow(Math.sin(th), 2) : 1);                       // triceps
  for (const side of [1, -1]) body.tube(armRings(side), seg - 6, { mod: armMod });

  const legRings = (side) => {
    const x = side * d.hx, th = side > 0 ? 'thighL' : 'thighR', sn = side > 0 ? 'shinL' : 'shinR', ft = side > 0 ? 'footL' : 'footR';
    const T = d.T, S = d.S, hy = d.hipY, ky = d.kneeY;
    const spec = [
      [0.555 * H, 0.06, [[I.hips, 0.75], [I[th], 0.25]]],
      [hy, 0.081, [[I[th], 0.55], [I.hips, 0.45]]],
      [hy - 0.15 * T, 0.080, w1(th)],
      [hy - 0.45 * T, 0.072, w1(th)],
      [hy - 0.8 * T, 0.057, w1(th)],
      [hy - 0.95 * T, 0.049, [[I[th], 0.75], [I[sn], 0.25]]],
      [ky, 0.047, [[I[th], 0.5], [I[sn], 0.5]]],
      [ky - 0.08 * S, 0.047, [[I[sn], 0.85], [I[th], 0.15]]],
      [ky - 0.3 * S, 0.050, w1(sn)],
      [ky - 0.55 * S, 0.042, w1(sn)],
      [ky - 0.85 * S, 0.030, w1(sn)],
      [d.ankleY + 0.008 * H, 0.028, [[I[sn], 0.6], [I[ft], 0.4]]],
    ];
    return spec.map(([y, r, w], j) => ({ c: [x - side * (j === 0 ? 0.025 * H : j === 1 ? 0.006 * H : 0), y, 0], rx: r * H * k * (j < 3 ? 0.9 : 1), ry: r * H * k * (j > 6 ? 1.05 : 1) * (j < 3 ? 0.9 : 1), w, j }));
  };
  const legMod = (th, r) => {
    const s = Math.sin(th), c = Math.cos(th);
    if (r.j === 3 && s > 0) return 1 + 0.07 * (1 + d.mus) * s * s;           // quads
    if ((r.j === 8 || r.j === 9) && s < 0) return 1 + (r.j === 8 ? 0.2 : 0.1) * (1 + d.mus * 0.5) * s * s; // calves
    if (r.j === 7 && s > 0) return 1 + 0.06 * Math.pow(s, 4) - 0.02 * c * c;  // kneecap
    return 1;
  };
  for (const side of [1, -1]) body.tube(legRings(side), seg - 6, { mod: legMod });

  const skin = skinMaterial(ap.skin || '#c68642');
  const bodyMesh = new THREE.SkinnedMesh(body.build(), skin);

  // ---------- uniform ----------
  const jer = new SkinBuilder();
  const jRings = torsoRings.filter(r => r.y >= 0.49 && r.y <= 0.812).map((r, j, arr) => ({
    ...r, rx: r.rx * 1.07 + 0.006 * H, ry: r.ry * 1.08 + 0.008 * H, v: j / (arr.length - 1),
  }));
  // jersey is tucked into the shorts (ends at the hips, under the waistband)
  jRings.forEach((r, j) => { r.v = j / (jRings.length - 1); });
  const armholeFrom = jRings.findIndex(r => r.y >= 0.73);
  jer.tube(jRings, seg, {
    mod: torsoMod,
    skip: (th, j) => j >= armholeFrom && Math.abs(Math.cos(th)) > 0.8,
  });
  const jersey = new THREE.SkinnedMesh(jer.build(), jerseyMaterial(p));

  const sho = new SkinBuilder();
  sho.tube([
    { c: [0, 0.455 * H, 0], rx: 0.106 * H * k, ry: 0.088 * H * k, w: w1('hips'), v: 0.35 },
    { c: [0, 0.51 * H, 0], rx: 0.108 * H * k, ry: 0.089 * H * k, w: w1('hips'), v: 0.7 },
    { c: [0, 0.565 * H, 0], rx: 0.104 * H * k, ry: 0.085 * H * k, w: w2('hips', 0.8, 'spine'), v: 1 },
  ], seg, { capStart: true });
  for (const side of [1, -1]) {
    const th = side > 0 ? 'thighL' : 'thighR', sn = side > 0 ? 'shinL' : 'shinR';
    const x = side * d.hx * 1.05;
    sho.tube([
      { c: [x, 0.52 * H, 0], rx: 0.095 * H * k, ry: 0.095 * H * k, w: [[I.hips, 0.55], [I[th], 0.45]], v: 0.6 },
      { c: [x, 0.45 * H, 0], rx: 0.092 * H * k, ry: 0.092 * H * k, w: [[I[th], 0.75], [I.hips, 0.25]], v: 0.4 },
      { c: [x, 0.38 * H, 0.004 * H], rx: 0.088 * H * k, ry: 0.088 * H * k, w: w1(th), v: 0.2 },
      { c: [x, 0.33 * H, 0.008 * H], rx: 0.085 * H * k, ry: 0.085 * H * k, w: [[I[th], 0.92], [I[sn], 0.08]], v: 0.02 },
    ], seg - 4, { uOffset: 0 });
  }
  const shorts = new THREE.SkinnedMesh(sho.build(), shortsMaterial(p));

  const sk = new SkinBuilder();
  for (const side of [1, -1]) {
    const rings = legRings(side).filter(r => r.j >= 9).map(r => ({ ...r, rx: r.rx * 1.06, ry: r.ry * 1.06 }));
    sk.tube(rings, seg - 8, { mod: legMod });
  }
  const socks = new THREE.SkinnedMesh(sk.build(), sockMaterial('#f8fafc'));

  const skinned = [bodyMesh, jersey, shorts, socks];
  // arm sleeve accessory
  if (ap.accessory === 'sleeve' || ap.accessory === 'both') {
    const sl = new SkinBuilder();
    const side = p.hand === 'Left' ? 1 : -1;
    sl.tube(armRings(side).filter(r => r.j >= 3).map(r => ({ ...r, rx: r.rx * 1.05, ry: r.ry * 1.05 })), seg - 8, { mod: armMod });
    skinned.push(new THREE.SkinnedMesh(sl.build(), sockMaterial(ap.jerseyAccent || '#111827')));
  }
  for (const m of skinned) {
    m.bind(skeleton, new THREE.Matrix4());
    m.castShadow = shadows; m.receiveShadow = shadows;
    m.frustumCulled = false;
    root.add(m);
  }

  // ---------- rigid parts attached to bones ----------
  const attach = (boneName, mesh) => {
    const w = world[boneName];
    mesh.position.x -= w[0]; mesh.position.y -= w[1]; mesh.position.z -= w[2];
    mesh.castShadow = shadows;
    bones[boneName].add(mesh);
    return mesh;
  };

  // head + face + eyes + ears + brows + hair
  const headGroup = buildHead(d, ap, skin, seg);
  headGroup.position.set(0, d.headC, 0.008 * H);
  attach('head', headGroup);
  headGroup.traverse(o => { if (o.isMesh) o.castShadow = shadows; });

  // hands
  for (const side of [1, -1]) {
    const hand = buildHand(d, side, skin);
    hand.position.set(side * d.sh, d.shY - d.L1 - d.L2, 0);
    attach(side > 0 ? 'handL' : 'handR', hand);
  }
  // shoes
  const shoeMats = shoeMaterials(ap.shoes || '#f8fafc', darken(ap.jersey || '#1d4ed8', 0.9));
  for (const side of [1, -1]) {
    const shoe = buildShoe(d, shoeMats, seg);
    shoe.position.set(side * d.hx, d.ankleY, 0);
    attach(side > 0 ? 'footL' : 'footR', shoe);
    shoe.traverse(o => { if (o.isMesh) o.castShadow = shadows; });
  }

  return { root, bones, skeleton, dims: d, world };
}

// ---------------- head ----------------
function buildHead(d, ap, skinMat, seg) {
  const H = d.H;
  const rx = 0.048 * H, ry = 0.066 * H, rz = 0.058 * H;
  const g = new THREE.SphereGeometry(1, 56, 40);
  const pos = g.attributes.position;
  const v = new THREE.Vector3();
  const unit = [];
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    unit.push(v.clone());
    let { x, y, z } = v;
    const front = Math.max(0, z);
    // skull / jaw shape
    const jaw = smooth(-0.15, -0.95, y);
    x *= 1 - 0.26 * jaw;
    z *= 1 - 0.1 * jaw * (z < 0 ? 2.2 : 0);
    if (y < -0.55) y = -0.55 + (y + 0.55) * 0.85;
    if (z < 0 && y > -0.35) z *= 1.06;                       // back of skull
    x *= 1 - 0.07 * gauss(y - 0.1, 0.25) * (1 - Math.abs(z)); // temples
    // features (in the front half)
    let dz = 0;
    dz += 0.06 * gauss(y - 0.28, 0.07) * gauss(x, 0.45) * front;                         // brow ridge
    dz -= 0.07 * (gauss(x - 0.34, 0.11) + gauss(x + 0.34, 0.11)) * gauss(y - 0.12, 0.08) * front; // eye sockets
    dz += 0.05 * (gauss(x - 0.5, 0.14) + gauss(x + 0.5, 0.14)) * gauss(y + 0.02, 0.12) * front;   // cheekbones
    const nose = gauss(x, 0.07 + 0.06 * smooth(0.1, -0.25, y)) * smooth(0.22, 0.05, y) * smooth(-0.34, -0.2, y);
    dz += 0.26 * nose * (0.4 + 0.6 * smooth(0.15, -0.22, y)) * front;                   // nose bridge to tip
    dz += 0.06 * gauss(x, 0.22) * gauss(y + 0.43, 0.05) * front;                        // lips
    dz -= 0.02 * gauss(x, 0.25) * gauss(y + 0.47, 0.015) * front;                       // mouth line
    dz += 0.05 * gauss(x, 0.2) * gauss(y + 0.68, 0.08) * front;                         // chin
    z += dz;
    pos.setXYZ(i, x * rx, y * ry, z * rz);
  }
  g.computeVertexNormals();
  const group = new THREE.Group();
  const face = new THREE.Mesh(g, faceMaterial(ap.skin || '#c68642'));
  group.add(face);

  // ears
  const earGeo = new THREE.SphereGeometry(1, 16, 12);
  earGeo.scale(0.012 * H, 0.03 * H, 0.02 * H);
  for (const s of [1, -1]) {
    const ear = new THREE.Mesh(earGeo, skinMat);
    ear.position.set(s * rx * 0.94, 0.02 * H * 0.3, -0.004 * H);
    ear.rotation.y = s * 0.35;
    group.add(ear);
  }
  // eyes
  const eyeGeo = new THREE.SphereGeometry(0.0072 * H, 20, 14);
  const eMat = eyeMaterial(ap.eyes || '#3b2414');
  for (const s of [1, -1]) {
    const e = new THREE.Mesh(eyeGeo, eMat);
    e.position.set(s * 0.34 * rx, 0.12 * ry, rz * 0.8);
    group.add(e);
  }
  // eyebrows
  const browMat = hairMaterial(ap.hairColor || '#111');
  for (const s of [1, -1]) {
    const pts = [];
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      pts.push(new THREE.Vector3(s * (0.16 + 0.32 * t) * rx, (0.27 + 0.05 * Math.sin(t * Math.PI) - 0.03 * t) * ry, rz * (1.02 - 0.12 * t * t)));
    }
    const brow = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 8, 0.0028 * H, 5), browMat);
    brow.scale.set(1, 0.55, 1); brow.position.y = 0.27 * ry * 0.45;
    group.add(brow);
  }
  addHair(group, g, unit, ap, d);
  return group;
}

function addHair(group, headGeo, unit, ap, d) {
  const style = ap.hairStyle || 'short';
  if (style === 'bald') return;
  const H = d.H;
  const curly = style === 'curly' || style === 'afro';
  const mat = hairMaterial(ap.hairColor || '#111', curly);
  const pos = headGeo.attributes.position, nrm = headGeo.attributes.normal;
  // which vertices are scalp: above a hairline that dips toward the back of the head
  const hairline = (u) => {
    const back = Math.max(0, -u.z);
    const side = 1 - Math.abs(u.z);
    return 0.42 - 0.95 * back - 0.25 * side * (u.z > 0 ? 1 : 0.4);
  };
  const thick = { buzz: 0.002, fade: 0.006, short: 0.011, curly: 0.02, afro: 0.05, braids: 0.006, long: 0.012 }[style] ?? 0.01;
  const g = headGeo.clone();
  const p = g.attributes.position;
  const keep = new Uint8Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const u = unit[i];
    const hl = hairline(u);
    const inside = u.y > hl;
    keep[i] = inside ? 1 : 0;
    // fade: thick on top, thin on the sides
    let t = thick * H;
    if (style === 'fade') t *= smooth(0.2, 0.7, u.y) + 0.15;
    if (style === 'afro') t *= 0.4 + 0.9 * smooth(-0.2, 0.8, u.y) + 0.15 * Math.sin(u.x * 23) * Math.sin(u.z * 19);
    if (style === 'curly') t *= 1 + 0.25 * Math.sin(u.x * 31) * Math.sin(u.y * 27) * Math.sin(u.z * 29);
    const fadeEdge = smooth(hl, hl + 0.12, u.y);
    t = t * fadeEdge + 0.0015 * H;
    p.setXYZ(i, pos.getX(i) + nrm.getX(i) * t, pos.getY(i) + nrm.getY(i) * t, pos.getZ(i) + nrm.getZ(i) * t);
  }
  const idx = g.index.array, kept = [];
  for (let i = 0; i < idx.length; i += 3) if (keep[idx[i]] && keep[idx[i + 1]] && keep[idx[i + 2]]) kept.push(idx[i], idx[i + 1], idx[i + 2]);
  g.setIndex(kept);
  g.computeVertexNormals();
  const cap = new THREE.Mesh(g, mat);
  group.add(cap);

  if (style === 'braids') {
    // cornrows: raised rows front to back
    for (let k = -3; k <= 3; k++) {
      const pts = [];
      for (let i = 0; i <= 10; i++) {
        const a = -0.25 + (i / 10) * 1.45; // angle over the top from front to back
        const x = k * 0.11;
        const r = Math.sqrt(Math.max(0, 1 - x * x));
        pts.push(new THREE.Vector3(x * 0.05 * H * 1.03, Math.cos(a) * r * 0.066 * H * 1.03, Math.sin(Math.PI / 2 - a) * r * 0.057 * H * 1.06 * (a > Math.PI / 2 ? 1.06 : 1)));
      }
      group.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.0045 * H, 6), mat));
    }
    for (let k = -3; k <= 3; k++) { // braids hanging at the back
      const pts = [new THREE.Vector3(k * 0.006 * H, -0.01 * H, -0.058 * H), new THREE.Vector3(k * 0.008 * H, -0.05 * H, -0.06 * H), new THREE.Vector3(k * 0.009 * H, -0.09 * H, -0.05 * H)];
      group.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 10, 0.004 * H, 6), mat));
    }
  }
  if (style === 'long') {
    const back = new THREE.Mesh(new THREE.CylinderGeometry(0.05 * H, 0.045 * H, 0.09 * H, 20, 4, true, Math.PI * 0.55, Math.PI * 0.9), mat);
    back.position.set(0, -0.045 * H, -0.004 * H);
    back.material = mat.clone(); back.material.side = THREE.DoubleSide;
    group.add(back);
  }
}

// ---------------- hands ----------------
function buildHand(d, side, skinMat) {
  const H = d.H;
  const b = new SkinBuilder();
  const w = [[0, 1]];
  // palm: thin in x (palm faces the body), wide in z
  b.tube([
    { c: [0, 0, 0], rx: 0.011 * H, ry: 0.019 * H, w },
    { c: [-side * 0.001 * H, -0.03 * H, 0.001 * H], rx: 0.0125 * H, ry: 0.025 * H, w },
    { c: [-side * 0.003 * H, -0.054 * H, 0.001 * H], rx: 0.011 * H, ry: 0.026 * H, w },
  ], 14, { capStart: true });
  const fingers = [[0.017, 0.044], [0.006, 0.05], [-0.005, 0.047], [-0.016, 0.038]];
  for (const [z, len] of fingers) {
    const rings = [];
    const n = 6;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const curl = 0.55 * t * t;      // fingers curl toward the palm (-x on the left hand)
      rings.push({
        c: [-side * (0.003 + Math.sin(curl) * len * 0.6) * H, (-0.054 - Math.cos(curl * 0.6) * t * len) * H, z * H * (1 + 0.15 * t)],
        rx: (0.0052 - 0.0012 * t) * H, ry: (0.0056 - 0.0012 * t) * H, w,
      });
    }
    b.tube(rings, 8, { capEnd: true });
  }
  // thumb: from the base of the palm, forward and across
  const tr = [];
  for (let i = 0; i <= 5; i++) {
    const t = i / 5;
    tr.push({ c: [-side * (0.006 + 0.008 * t) * H, (-0.012 - 0.03 * t) * H, (0.022 + 0.012 * t) * H], rx: (0.0065 - 0.0015 * t) * H, ry: (0.0065 - 0.0015 * t) * H, w });
  }
  b.tube(tr, 8, { capEnd: true });
  return new THREE.Mesh(b.build(false), skinMat);
}

// ---------------- shoes ----------------
function buildShoe(d, mats, seg) {
  const H = d.H;
  const g = new THREE.Group();
  const A = d.ankleY; // shoe local origin is the ankle; floor is at y = -A
  const up = new SkinBuilder();
  const w = [[0, 1]];
  // cross-sections along the foot (perpendicular to z), heel -> toe
  const spec = [
    [-0.036, 0.034, 0.023, 0.018],
    [-0.03, 0.032, 0.033, 0.028],
    [0.0, 0.03, 0.039, 0.031],
    [0.04, 0.022, 0.043, 0.024],
    [0.075, 0.017, 0.042, 0.018],
    [0.1, 0.015, 0.035, 0.014],
    [0.116, 0.012, 0.022, 0.009],
    [0.122, 0.01, 0.008, 0.004],
  ];
  up.tube(spec.map(([z, cy, rx, ry], j) => ({ c: [0, -A + (cy + 0.012) * H, z * H], ax: [1, 0, 0], ay: [0, 1, 0], rx: rx * H * 0.9, ry: ry * H * 0.95, w, v: j / (spec.length - 1) })), seg, { capStart: true, capEnd: true, mod: (th) => (Math.sin(th) < 0 ? 0.92 : 1) });
  // high-top collar around the ankle
  up.tube([
    { c: [0, -A + 0.035 * H, -0.006 * H], rx: 0.036 * H, ry: 0.04 * H, w },
    { c: [0, -A + 0.06 * H, -0.01 * H], rx: 0.033 * H, ry: 0.036 * H, w },
    { c: [0, -A + 0.075 * H, -0.012 * H], rx: 0.03 * H, ry: 0.033 * H, w },
  ], seg);
  const upper = new THREE.Mesh(up.build(false), mats.upper);
  // midsole + outsole: rounded footprint extruded
  const shape = new THREE.Shape();
  const pts = [[-0.038, 0], [-0.034, 0.027], [0.0, 0.036], [0.06, 0.041], [0.1, 0.036], [0.124, 0.018], [0.128, 0]];
  shape.moveTo(pts[0][1] * H, pts[0][0] * H);
  const outline = [...pts, ...pts.slice().reverse().map(([z, x]) => [z, -x])];
  for (const [z, x] of outline) shape.lineTo(x * H, z * H);
  const mid = new THREE.ExtrudeGeometry(shape, { depth: 0.016 * H, bevelEnabled: true, bevelThickness: 0.003 * H, bevelSize: 0.003 * H, bevelSegments: 2, curveSegments: 6 });
  mid.rotateX(Math.PI / 2);
  const sole = new THREE.Mesh(mid, mats.sole);
  sole.position.y = -A + 0.02 * H;
  const outGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.005 * H, bevelEnabled: false });
  outGeo.rotateX(Math.PI / 2);
  const out = new THREE.Mesh(outGeo, mats.outsole);
  out.position.y = -A + 0.005 * H;
  g.add(upper, sole, out);
  return g;
}
