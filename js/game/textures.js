// Procedural textures drawn on canvases (no image files needed).
import * as THREE from 'three';
import { COURT } from './constants.js';

/** Hardwood floor with regulation markings. Covers FLOOR_W x FLOOR_H meters centered on the court. */
export const FLOOR_W = 32, FLOOR_H = 19;

export function courtTexture(renderer, quality = 'high') {
  const S = quality === 'high' ? 128 : 64; // px per meter
  const W = FLOOR_W * S, H = FLOOR_H * S;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const X = (x) => (x + FLOOR_W / 2) * S;
  const Z = (z) => (z + FLOOR_H / 2) * S;
  const rand = mulberry(7);

  // apron (out of bounds) — darker stained wood
  g.fillStyle = '#5a2f1a';
  g.fillRect(0, 0, W, H);
  // planks across the whole floor
  const plank = 0.075 * S;
  for (let y = 0; y < H; y += plank) {
    let x = -rand() * 3 * S;
    while (x < W) {
      const len = (1.8 + rand() * 2.6) * S;
      const t = rand();
      g.fillStyle = `rgba(${255},${200 + t * 40 | 0},${130 + t * 50 | 0},${0.05 + rand() * 0.07})`;
      g.fillRect(x, y, len, plank);
      g.fillStyle = 'rgba(60,30,10,0.18)';
      g.fillRect(x, y, 1, plank);
      x += len;
    }
    g.fillStyle = 'rgba(60,30,10,0.12)';
    g.fillRect(0, y, W, 1);
  }
  // playing surface — lighter maple
  const cx0 = X(-COURT.halfL), cz0 = Z(-COURT.halfW);
  g.save();
  g.beginPath(); g.rect(cx0, cz0, COURT.length * S, COURT.width * S); g.clip();
  g.fillStyle = '#d9a46a';
  g.fillRect(cx0, cz0, COURT.length * S, COURT.width * S);
  for (let y = cz0; y < cz0 + COURT.width * S; y += plank) {
    let x = cx0 - rand() * 3 * S;
    while (x < cx0 + COURT.length * S) {
      const len = (1.8 + rand() * 2.6) * S;
      const t = rand();
      g.fillStyle = `rgba(${150 + t * 60 | 0},${85 + t * 40 | 0},${40 + t * 20 | 0},${0.06 + rand() * 0.1})`;
      g.fillRect(x, y, len, plank);
      g.fillStyle = 'rgba(90,50,20,0.22)';
      g.fillRect(x, y, Math.max(1, S / 64), plank);
      x += len;
    }
    g.fillStyle = 'rgba(90,50,20,0.16)';
    g.fillRect(cx0, y, COURT.length * S, Math.max(1, S / 64));
  }
  // painted center logo area + keys
  g.globalAlpha = 0.92;
  g.fillStyle = '#123a7a';
  for (const s of [-1, 1]) {
    const bx = s * COURT.halfL, fx = s * (COURT.halfL - COURT.ftFromBaseline);
    g.fillRect(X(Math.min(bx, fx)), Z(-COURT.laneWidth / 2), Math.abs(bx - fx) * S, COURT.laneWidth * S);
  }
  g.beginPath(); g.arc(X(0), Z(0), COURT.centerCircleR * S, 0, Math.PI * 2); g.fill();
  g.globalAlpha = 1;
  g.restore();

  // ---- lines ----
  const lw = COURT.line * S;
  g.strokeStyle = '#f8fafc';
  g.lineWidth = lw;
  const line = (x1, z1, x2, z2) => { g.beginPath(); g.moveTo(X(x1), Z(z1)); g.lineTo(X(x2), Z(z2)); g.stroke(); };
  // boundary (drawn inside the court edge)
  g.strokeRect(X(-COURT.halfL) + lw / 2, Z(-COURT.halfW) + lw / 2, COURT.length * S - lw, COURT.width * S - lw);
  // half-court line + circles
  line(0, -COURT.halfW, 0, COURT.halfW);
  g.beginPath(); g.arc(X(0), Z(0), COURT.centerCircleR * S, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.arc(X(0), Z(0), 0.61 * S, 0, Math.PI * 2); g.stroke();

  for (const s of [-1, 1]) {
    const base = s * COURT.halfL;
    const hoopX = s * (COURT.halfL - COURT.hoopFromBaseline);
    const ftX = s * (COURT.halfL - COURT.ftFromBaseline);
    // lane
    line(base, -COURT.laneWidth / 2, ftX, -COURT.laneWidth / 2);
    line(base, COURT.laneWidth / 2, ftX, COURT.laneWidth / 2);
    line(ftX, -COURT.laneWidth / 2, ftX, COURT.laneWidth / 2);
    // lane hash marks
    for (const d of [2.13, 3.05, 3.96, 4.88]) {
      const hx = base - s * d;
      for (const side of [-1, 1]) line(hx, side * COURT.laneWidth / 2, hx, side * (COURT.laneWidth / 2 + 0.2));
    }
    // free-throw circle: solid toward midcourt, dashed toward the baseline
    const toMid = s > 0 ? Math.PI : 0;
    g.beginPath(); g.arc(X(ftX), Z(0), COURT.ftCircleR * S, toMid - Math.PI / 2, toMid + Math.PI / 2); g.stroke();
    g.setLineDash([0.4 * S, 0.3 * S]);
    g.beginPath(); g.arc(X(ftX), Z(0), COURT.ftCircleR * S, toMid + Math.PI / 2, toMid + Math.PI * 1.5); g.stroke();
    g.setLineDash([]);
    // restricted area
    g.beginPath(); g.arc(X(hoopX), Z(0), COURT.restrictedR * S, toMid - Math.PI / 2, toMid + Math.PI / 2); g.stroke();
    // three-point line: straight corners + arc
    const cornerDx = Math.sqrt(COURT.threeR ** 2 - COURT.threeCornerZ ** 2);
    const meetX = hoopX - s * cornerDx;
    line(base, -COURT.threeCornerZ, meetX, -COURT.threeCornerZ);
    line(base, COURT.threeCornerZ, meetX, COURT.threeCornerZ);
    const a = Math.asin(COURT.threeCornerZ / COURT.threeR);
    g.beginPath();
    if (s > 0) g.arc(X(hoopX), Z(0), COURT.threeR * S, Math.PI - a, Math.PI + a);
    else g.arc(X(hoopX), Z(0), COURT.threeR * S, -a, a);
    g.stroke();
    // baseline wordmark on the apron
    g.save();
    g.translate(X(base + s * 0.9), Z(0));
    g.rotate(s > 0 ? Math.PI / 2 : -Math.PI / 2); // readable when facing that basket
    g.fillStyle = 'rgba(255,255,255,0.85)';
    g.font = `italic 900 ${0.62 * S}px "Barlow Condensed", Arial Narrow, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('GRADE 2K', 0, 0);
    g.restore();
  }
  // center court mark
  g.save();
  g.translate(X(0), Z(0));
  g.rotate(-Math.PI / 2);
  g.fillStyle = '#ff7a1a';
  g.font = `italic 900 ${1.05 * S}px "Barlow Condensed", Arial Narrow, sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('G2K', 0, 0);
  g.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}

/** Orange pebbled ball with black seams (equirectangular). */
export function ballTexture() {
  const W = 512, H = 256;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = '#d4601c';
  g.fillRect(0, 0, W, H);
  const rand = mulberry(3);
  for (let i = 0; i < 9000; i++) {
    g.fillStyle = rand() > 0.5 ? 'rgba(0,0,0,0.08)' : 'rgba(255,190,120,0.08)';
    g.fillRect(rand() * W, rand() * H, 1.5, 1.5);
  }
  g.strokeStyle = '#1a0d05';
  g.lineWidth = 5;
  // equator + one full meridian circle
  g.beginPath(); g.moveTo(0, H / 2); g.lineTo(W, H / 2); g.stroke();
  for (const u of [0, W / 2]) { g.beginPath(); g.moveTo(u, 0); g.lineTo(u, H); g.stroke(); }
  g.beginPath(); g.moveTo(W - 2, 0); g.lineTo(W - 2, H); g.stroke();
  // the two curved seams
  for (const off of [W / 4, (3 * W) / 4]) {
    g.beginPath();
    for (let y = 0; y <= H; y += 2) {
      const lat = (y / H - 0.5) * Math.PI;
      const x = off + Math.sin(lat * 2) * 0 + Math.cos(lat) * 0 + (Math.sin(lat) * W * 0.11);
      if (y === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Jersey number decal. */
export function numberTexture(num, color, accent, name) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = color; g.fillRect(0, 0, 256, 256);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  if (name) {
    g.fillStyle = accent;
    g.font = '800 34px "Barlow Condensed", Arial Narrow, sans-serif';
    g.fillText(String(name).toUpperCase().slice(0, 12), 128, 46);
  }
  g.font = '900 150px "Barlow Condensed", Arial Narrow, sans-serif';
  g.lineWidth = 8; g.strokeStyle = 'rgba(0,0,0,0.35)';
  g.strokeText(String(num), 128, name ? 148 : 132);
  g.fillStyle = accent;
  g.fillText(String(num), 128, name ? 148 : 132);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function mulberry(a) {
  return () => {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
