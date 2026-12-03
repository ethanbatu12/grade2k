// Builds the arena: floor, hoops (stanchion, glass, rim, net), stands and lights.
import * as THREE from 'three';
import { COURT, HOOP, HOOPS, PROPS, STANCHION_X } from './constants.js';
import { courtTexture, FLOOR_W, FLOOR_H, mulberry } from './textures.js';

export function buildArena(scene, renderer, settings) {
  const shadows = settings.shadows;
  const high = settings.quality === 'high';

  scene.background = new THREE.Color('#05070d');
  scene.fog = new THREE.Fog('#05070d', 40, 90);

  // ---- floor ----
  const tex = courtTexture(renderer, settings.quality);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(FLOOR_W, FLOOR_H),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.42, metalness: 0.0 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = shadows;
  scene.add(floor);
  const outer = new THREE.Mesh(new THREE.PlaneGeometry(140, 140), new THREE.MeshStandardMaterial({ color: '#0b0f1a', roughness: 0.9 }));
  outer.rotation.x = -Math.PI / 2; outer.position.y = -0.01;
  outer.receiveShadow = shadows;
  scene.add(outer);

  // ---- hoops ----
  const nets = HOOPS.map(h => buildHoop(scene, h, shadows));

  // ---- stands ----
  buildStands(scene, high);

  // ---- lights ----
  scene.add(new THREE.HemisphereLight('#b8c7ff', '#3a2414', 0.55));
  const key = new THREE.DirectionalLight('#fff4e0', 2.1);
  key.position.set(6, 22, 9);
  key.target.position.set(0, 0, 0);
  key.castShadow = shadows;
  if (shadows) {
    key.shadow.mapSize.set(high ? 4096 : 2048, high ? 4096 : 2048);
    Object.assign(key.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 5, far: 50 }); // follows the player
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
  }
  scene.add(key, key.target);
  // arena spot rigs over each half
  for (const s of [-1, 1]) {
    const spot = new THREE.SpotLight('#ffffff', 220, 40, Math.PI / 5, 0.6, 1.6);
    spot.position.set(s * 8, 16, 0);
    spot.target.position.set(s * 9, 0, 0);
    scene.add(spot, spot.target);
  }
  return { nets, keyLight: key };
}

function buildHoop(scene, h, shadows) {
  const s = h.side;
  const g = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.4 });
  const padMat = new THREE.MeshStandardMaterial({ color: '#0f2a5c', roughness: 0.7 });
  const steel = new THREE.MeshStandardMaterial({ color: '#1f2937', roughness: 0.35, metalness: 0.6 });

  // stanchion: padded base behind the baseline, upright and arm to the glass
  const baseX = s * STANCHION_X;
  const fromBox = (bx, mat) => { const m = new THREE.Mesh(new THREE.BoxGeometry(bx.s.x, bx.s.y, bx.s.z), mat); m.position.set(bx.c.x, bx.c.y, bx.c.z); return m; };
  const i = s > 0 ? 1 : 0;
  const base = fromBox(PROPS.bases[i], padMat);
  const post = fromBox(PROPS.posts[i], padMat);
  const armLen = Math.abs(baseX - h.boardX) - 0.05;
  const arm = new THREE.Mesh(new THREE.BoxGeometry(armLen, 0.18, 0.18), steel);
  arm.position.set((baseX + h.boardX) / 2 + s * 0.05, 3.9, 0);
  const brace = new THREE.Mesh(new THREE.BoxGeometry(armLen * 0.9, 0.08, 0.08), steel);
  brace.position.set((baseX + h.boardX) / 2, 3.35, 0);
  brace.rotation.z = s * 0.45;
  g.add(base, post, arm, brace);

  // glass backboard with white border and shooter's square
  const bx = h.boardX + s * HOOP.boardT / 2;
  const by = HOOP.boardBottom + HOOP.boardH / 2;
  const glass = new THREE.Mesh(
    new THREE.BoxGeometry(HOOP.boardT, HOOP.boardH, HOOP.boardW),
    new THREE.MeshPhysicalMaterial({ color: '#cfe8ff', transparent: true, opacity: 0.22, roughness: 0.05, metalness: 0, depthWrite: false })
  );
  glass.position.set(bx, by, 0);
  g.add(glass);
  const frameT = 0.05;
  const edge = (w, hgt, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(HOOP.boardT + 0.006, hgt, w), white); m.position.set(bx, y, z); g.add(m); };
  edge(HOOP.boardW, frameT, HOOP.boardBottom + frameT / 2, 0);
  edge(HOOP.boardW, frameT, HOOP.boardBottom + HOOP.boardH - frameT / 2, 0);
  edge(frameT, HOOP.boardH, by, -HOOP.boardW / 2 + frameT / 2);
  edge(frameT, HOOP.boardH, by, HOOP.boardW / 2 - frameT / 2);
  // inner square: 24" x 18", bottom edge level with the rim
  const sqW = 0.61, sqH = 0.457, sqY = HOOP.rimY + 0.03;
  edge(sqW, 0.04, sqY, 0);
  edge(sqW, 0.04, sqY + sqH, 0);
  edge(0.04, sqH, sqY + sqH / 2, -sqW / 2);
  edge(0.04, sqH, sqY + sqH / 2, sqW / 2);
  // padding along the bottom edge
  const pad = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.1, HOOP.boardW), padMat);
  pad.position.set(bx, HOOP.boardBottom - 0.05, 0);
  g.add(pad);

  // rim + bracket
  const orange = new THREE.MeshStandardMaterial({ color: '#ff5a1f', roughness: 0.35, metalness: 0.5 });
  const rim = new THREE.Mesh(new THREE.TorusGeometry(HOOP.rimR + HOOP.rimTube, HOOP.rimTube * 1.6, 10, 40), orange);
  rim.rotation.x = Math.PI / 2;
  rim.position.set(h.x, h.y, h.z);
  const gap = Math.abs(h.boardX - h.x) - HOOP.rimR;
  const bracket = new THREE.Mesh(new THREE.BoxGeometry(gap, 0.05, 0.16), orange);
  bracket.position.set(h.boardX - s * gap / 2, h.y - 0.02, 0);
  g.add(rim, bracket);

  // net: diamond mesh of line segments, animated when the ball goes through
  const net = buildNet();
  net.position.set(h.x, h.y, h.z);
  g.add(net);

  g.traverse(o => { if (o.isMesh) { o.castShadow = shadows && o !== glass; o.receiveShadow = false; } });
  scene.add(g);
  return net;
}

function buildNet() {
  const rings = 6, around = 14;
  const topR = HOOP.rimR, botR = 0.14, depth = HOOP.netDepth;
  const pts = [];
  const ringPos = (j, i) => {
    const t = j / (rings - 1);
    const r = topR + (botR - topR) * Math.pow(t, 0.8);
    const a = ((i + (j % 2) * 0.5) / around) * Math.PI * 2;
    return [Math.cos(a) * r, -t * depth, Math.sin(a) * r];
  };
  for (let j = 0; j < rings - 1; j++) {
    for (let i = 0; i < around; i++) {
      const p = ringPos(j, i);
      const q1 = ringPos(j + 1, i), q2 = ringPos(j + 1, (j % 2) ? i + 1 : i - 1);
      pts.push(...p, ...q1, ...p, ...q2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const net = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: '#f1f5f9', transparent: true, opacity: 0.9 }));
  net.userData.base = Float32Array.from(pts);
  net.userData.swish = 0;
  return net;
}

/** Called every frame. Makes the net flare and sway after a make. */
export function animateNets(nets, dt) {
  for (const net of nets) {
    const u = net.userData;
    if (u.swish <= 0 && !u.dirty) continue;
    u.swish = Math.max(0, u.swish - dt * 1.8);
    const pos = net.geometry.attributes.position;
    const base = u.base;
    const k = u.swish;
    for (let i = 0; i < pos.count; i++) {
      const y = base[i * 3 + 1];
      const depthT = -y / HOOP.netDepth;
      const wob = 1 + Math.sin(k * 18) * 0.25 * k * depthT;
      pos.setXYZ(i, base[i * 3] * wob, y * (1 + 0.35 * k * Math.sin(k * 9) * depthT), base[i * 3 + 2] * wob);
    }
    pos.needsUpdate = true;
    u.dirty = u.swish > 0;
  }
}

function buildStands(scene, high) {
  const rand = mulberry(11);
  const seatMat = new THREE.MeshStandardMaterial({ color: '#1b2235', roughness: 0.8 });
  const rows = high ? 10 : 6;
  const crowdColors = ['#ef4444', '#3b82f6', '#f8fafc', '#facc15', '#22c55e', '#111827', '#a855f7', '#fb923c'];
  const crowdGeo = new THREE.BoxGeometry(0.4, 0.55, 0.35);
  const crowdMats = crowdColors.map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.9 }));
  const fans = crowdMats.map(() => []);
  const addBank = (cx, cz, len, alongX, dir) => {
    for (let r = 0; r < rows; r++) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(alongX ? len : 0.9, 0.45, alongX ? 0.9 : len), seatMat);
      const off = r * 0.9;
      step.position.set(alongX ? cx : cx + dir * off, 0.22 + r * 0.45, alongX ? cz + dir * off : cz);
      step.scale.y = 1 + r * 2;
      step.position.y = (0.45 * (1 + r * 2)) / 2;
      scene.add(step);
      const count = Math.floor(len / 0.55);
      for (let i = 0; i < count; i++) {
        if (rand() < 0.22) continue;
        const along = -len / 2 + (i + 0.5) * (len / count);
        const m = fans[(rand() * crowdMats.length) | 0];
        const y = 0.45 * (1 + r * 2) + 0.28;
        m.push(alongX ? [cx + along, y, cz + dir * off] : [cx + dir * off, y, cz + along]);
      }
    }
  };
  addBank(0, COURT.halfW + 3.2, 34, true, 1);
  addBank(0, -COURT.halfW - 3.2, 34, true, -1);
  addBank(COURT.halfL + 3.4, 0, 22, false, 1);
  addBank(-COURT.halfL - 3.4, 0, 22, false, -1);
  // instanced crowd for speed
  const m4 = new THREE.Matrix4();
  fans.forEach((list, k) => {
    if (!list.length) return;
    const inst = new THREE.InstancedMesh(crowdGeo, crowdMats[k], list.length);
    list.forEach(([x, y, z], i) => { m4.makeTranslation(x, y, z); inst.setMatrixAt(i, m4); });
    scene.add(inst);
  });
  // scorer's table
  const t = PROPS.table;
  const table = new THREE.Mesh(new THREE.BoxGeometry(t.s.x, t.s.y, t.s.z), new THREE.MeshStandardMaterial({ color: '#0f172a', emissive: '#ff7a1a', emissiveIntensity: 0.08 }));
  table.position.set(t.c.x, t.c.y, t.c.z);
  scene.add(table);
  const strip = new THREE.Mesh(new THREE.BoxGeometry(8, 0.12, 0.02), new THREE.MeshBasicMaterial({ color: '#ff7a1a' }));
  strip.position.set(0, 0.6, -COURT.halfW - 1.24);
  scene.add(strip);
}
