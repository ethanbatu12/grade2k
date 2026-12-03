// Procedural textures + PBR materials for characters. Everything is drawn on canvases at load time.
import * as THREE from 'three';
import { mulberry } from '../textures.js';

const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; };
const tex = (c, srgb = true, repeat = null, flipU = false) => {
  const t = new THREE.CanvasTexture(c);
  if (flipU) { t.wrapS = THREE.RepeatWrapping; t.repeat.x = -1; t.offset.x = 1; }
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
  t.anisotropy = 4;
  return t;
};
const shade = (hex, f) => { const c = new THREE.Color(hex); c.multiplyScalar(f); return `#${c.getHexString()}`; };
const mix = (a, b, t) => { const c = new THREE.Color(a).lerp(new THREE.Color(b), t); return `#${c.getHexString()}`; };

let shared = null;
function sharedTextures() {
  if (shared) return shared;
  const rand = mulberry(21);
  // fine skin variation (multiplies the skin color) + pores as a bump map
  const [sc, sg] = canvas(256, 256);
  sg.fillStyle = '#fff'; sg.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2600; i++) {
    const v = 225 + rand() * 30 | 0;
    sg.fillStyle = `rgba(${v},${v - 8},${v - 10},0.35)`;
    sg.beginPath(); sg.arc(rand() * 256, rand() * 256, 1 + rand() * 5, 0, 7); sg.fill();
  }
  const [pc, pg] = canvas(256, 256);
  pg.fillStyle = '#808080'; pg.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 6000; i++) { pg.fillStyle = rand() > 0.5 ? '#6a6a6a' : '#949494'; pg.fillRect(rand() * 256, rand() * 256, 1.2, 1.2); }
  // athletic mesh fabric: a grid of tiny holes (bump)
  const [fc, fg] = canvas(128, 128);
  fg.fillStyle = '#9a9a9a'; fg.fillRect(0, 0, 128, 128);
  fg.fillStyle = '#3a3a3a';
  for (let y = 0; y < 128; y += 8) for (let x = (y / 8) % 2 ? 4 : 0; x < 128; x += 8) { fg.beginPath(); fg.arc(x + 2, y + 2, 1.6, 0, 7); fg.fill(); }
  // hair strands
  const [hc, hg] = canvas(256, 256);
  hg.fillStyle = '#808080'; hg.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 1400; i++) {
    const x = rand() * 256, y = rand() * 256, l = 6 + rand() * 18, v = rand() > 0.5 ? 200 : 40;
    hg.strokeStyle = `rgba(${v},${v},${v},0.5)`; hg.lineWidth = 0.8;
    hg.beginPath(); hg.moveTo(x, y); hg.lineTo(x + (rand() - 0.5) * 3, y + l); hg.stroke();
  }
  const [cc, cg] = canvas(128, 128); // tight curls
  cg.fillStyle = '#808080'; cg.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 700; i++) { cg.strokeStyle = rand() > 0.5 ? '#c0c0c0' : '#303030'; cg.lineWidth = 1; cg.beginPath(); cg.arc(rand() * 128, rand() * 128, 1.5 + rand() * 2.5, 0, 5); cg.stroke(); }
  shared = {
    skinMap: tex(sc, true, [3, 3]),
    pores: tex(pc, false, [6, 6]),
    fabric: tex(fc, false, [14, 10]),
    strands: tex(hc, false, [3, 3]),
    curls: tex(cc, false, [5, 5]),
  };
  return shared;
}

export function skinMaterial(color) {
  const s = sharedTextures();
  return new THREE.MeshPhysicalMaterial({
    color, map: s.skinMap, roughness: 0.52, metalness: 0,
    bumpMap: s.pores, bumpScale: 0.35,
    sheen: 0.35, sheenRoughness: 0.55, sheenColor: new THREE.Color(mix(color, '#ff9a7a', 0.5)),
    clearcoat: 0.08, clearcoatRoughness: 0.6,
  });
}

/** Face paint on the head's sphere UVs (front of face = u 0.25). Lips, brows shadow, cheeks. */
export function faceMaterial(color, seed = 1) {
  const s = sharedTextures();
  const [c, g] = canvas(512, 256);
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 512, 256);
  const U = (u) => u * 512, V = (v) => (1 - v) * 256;
  const blob = (u, v, rx, ry, col, a) => {
    const grd = g.createRadialGradient(U(u), V(v), 0, U(u), V(v), rx);
    grd.addColorStop(0, col.replace('A', a)); grd.addColorStop(1, col.replace('A', 0));
    g.save(); g.translate(U(u), V(v)); g.scale(1, ry / rx); g.translate(-U(u), -V(v));
    g.fillStyle = grd; g.beginPath(); g.arc(U(u), V(v), rx, 0, 7); g.fill(); g.restore();
  };
  blob(0.25, 0.36, 26, 7, 'rgba(150,60,60,A)', 0.55);       // lips
  blob(0.25, 0.345, 22, 2.5, 'rgba(70,25,25,A)', 0.6);      // lip line
  blob(0.205, 0.44, 22, 18, 'rgba(210,90,80,A)', 0.12);     // cheeks
  blob(0.295, 0.44, 22, 18, 'rgba(210,90,80,A)', 0.12);
  blob(0.215, 0.555, 16, 7, 'rgba(40,20,15,A)', 0.25);      // eye shadow / lids
  blob(0.285, 0.555, 16, 7, 'rgba(40,20,15,A)', 0.25);
  blob(0.25, 0.27, 30, 14, 'rgba(60,40,30,A)', 0.1);        // chin shading
  const t = tex(c);
  return new THREE.MeshPhysicalMaterial({
    color, map: t, roughness: 0.48, bumpMap: s.pores, bumpScale: 0.3,
    sheen: 0.4, sheenRoughness: 0.5, sheenColor: new THREE.Color(mix(color, '#ff9a7a', 0.5)),
  });
}

export function eyeMaterial(iris = '#3b2414') {
  const [c, g] = canvas(256, 128);
  g.fillStyle = '#f4f1ea'; g.fillRect(0, 0, 256, 128);
  const cx = 64, cy = 64; // u .25 = front
  const grd = g.createRadialGradient(cx, cy, 2, cx, cy, 20);
  grd.addColorStop(0, shade(iris, 0.6)); grd.addColorStop(0.7, iris); grd.addColorStop(1, shade(iris, 0.4));
  g.fillStyle = grd; g.beginPath(); g.ellipse(cx, cy, 13, 26, 0, 0, 7); g.fill();
  g.fillStyle = '#050505'; g.beginPath(); g.ellipse(cx, cy, 5, 10, 0, 0, 7); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.9)'; g.beginPath(); g.ellipse(cx - 4, cy - 8, 2, 4, 0, 0, 7); g.fill();
  return new THREE.MeshPhysicalMaterial({ map: tex(c), roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.05 });
}

export function hairMaterial(color, curly = false) {
  const s = sharedTextures();
  return new THREE.MeshStandardMaterial({
    color, roughness: 0.78, metalness: 0,
    bumpMap: curly ? s.curls : s.strands, bumpScale: curly ? 2.5 : 1.6,
  });
}

/**
 * Jersey: tank top with number front and back, name on the back, side panels and trim.
 * UVs from the loft: u = angle around the body (front = .25, back = .75), v = up the torso.
 */
export function jerseyMaterial(p) {
  const ap = p.appearance || {};
  const base = ap.jersey || '#1d4ed8', acc = ap.jerseyAccent || '#ffffff';
  const [c, g] = canvas(1024, 512);
  g.fillStyle = base; g.fillRect(0, 0, 1024, 512);
  // subtle vertical gradient for depth
  const gr = g.createLinearGradient(0, 0, 0, 512);
  gr.addColorStop(0, 'rgba(255,255,255,0.06)'); gr.addColorStop(1, 'rgba(0,0,0,0.12)');
  g.fillStyle = gr; g.fillRect(0, 0, 1024, 512);
  // side panels (at u 0 / .5 = the sides of the body)
  g.fillStyle = acc;
  for (const u of [0, 512, 1024]) { g.fillRect(u - 14, 0, 28, 512); }
  g.fillStyle = shade(base, 0.7);
  for (const u of [0, 512, 1024]) { g.fillRect(u - 6, 0, 12, 512); }
  // neck and arm trim
  g.fillStyle = acc; g.fillRect(0, 0, 1024, 10);
  g.fillRect(0, 502, 1024, 10);
  // number + name
  const num = String(p.number ?? 0);
  const name = (p.nickname || p.name || '').trim().split(/\s+/).pop().toUpperCase().slice(0, 12);
  const drawNum = (cx, cy, size) => {
    g.font = `900 ${size}px "Barlow Condensed", "Arial Narrow", sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = size * 0.09; g.strokeStyle = shade(base, 0.45); g.strokeText(num, cx, cy);
    g.fillStyle = acc; g.fillText(num, cx, cy);
  };
  drawNum(768, 250, 170);   // front (u is flipped on the body, so front = canvas right half)
  if (name) {
    g.font = `800 52px "Barlow Condensed", "Arial Narrow", sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = acc;
    g.fillText(name, 256, 120);
  }
  drawNum(256, 280, 210);   // back
  // team wordmark on the chest
  g.font = 'italic 900 46px "Barlow Condensed", "Arial Narrow", sans-serif';
  g.fillStyle = acc; g.fillText('GRADE 2K', 768, 110);
  const s = sharedTextures();
  return new THREE.MeshPhysicalMaterial({
    map: tex(c, true, null, true), roughness: 0.72, bumpMap: s.fabric, bumpScale: 0.8,
    sheen: 0.6, sheenRoughness: 0.5, sheenColor: new THREE.Color(mix(base, '#ffffff', 0.4)),
    side: THREE.DoubleSide,
  });
}

export function shortsMaterial(p) {
  const ap = p.appearance || {};
  const base = ap.jersey || '#1d4ed8', acc = ap.jerseyAccent || '#ffffff';
  const [c, g] = canvas(512, 256);
  g.fillStyle = base; g.fillRect(0, 0, 512, 256);
  g.fillStyle = acc;
  for (const u of [0, 256, 512]) g.fillRect(u - 10, 0, 20, 256); // side stripes
  g.fillRect(0, 0, 512, 22);                                     // waistband
  g.fillStyle = shade(base, 0.75); g.fillRect(0, 4, 512, 6);
  g.fillStyle = acc; g.fillRect(0, 238, 512, 18);                // hem
  const s = sharedTextures();
  return new THREE.MeshPhysicalMaterial({
    map: tex(c), roughness: 0.7, bumpMap: s.fabric, bumpScale: 0.6,
    sheen: 0.6, sheenRoughness: 0.5, sheenColor: new THREE.Color(mix(base, '#ffffff', 0.4)),
    side: THREE.DoubleSide,
  });
}

export function sockMaterial(color = '#f8fafc') {
  const s = sharedTextures();
  return new THREE.MeshStandardMaterial({ color, roughness: 0.9, bumpMap: s.fabric, bumpScale: 0.6 });
}

export function shoeMaterials(color = '#f8fafc', accent = '#111827') {
  const [c, g] = canvas(256, 128);
  g.fillStyle = color; g.fillRect(0, 0, 256, 128);
  // stitched panels + an original side stripe
  g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 1.5; g.setLineDash([3, 3]);
  for (const y of [40, 80]) { g.beginPath(); g.moveTo(0, y); g.lineTo(256, y); g.stroke(); }
  g.setLineDash([]);
  g.fillStyle = accent;
  for (const u of [0, 128]) { g.beginPath(); g.moveTo(u + 20, 90); g.lineTo(u + 110, 50); g.lineTo(u + 115, 62); g.lineTo(u + 30, 98); g.fill(); }
  // laces on top (v near 1, u around .25 = top for the shoe loft)
  g.fillStyle = shade(color, 0.85); g.fillRect(48, 0, 32, 30);
  g.strokeStyle = '#e5e7eb'; g.lineWidth = 3;
  for (let y = 4; y < 30; y += 6) { g.beginPath(); g.moveTo(48, y); g.lineTo(80, y + 3); g.stroke(); }
  return {
    upper: new THREE.MeshPhysicalMaterial({ map: tex(c), roughness: 0.4, clearcoat: 0.4, clearcoatRoughness: 0.4 }),
    sole: new THREE.MeshStandardMaterial({ color: '#f1f1f1', roughness: 0.6 }),
    outsole: new THREE.MeshStandardMaterial({ color: '#1a1a1a', roughness: 0.9 }),
  };
}

export const darken = shade;
