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
// ---------------- basketball ----------------
// Drawn on the sphere itself (every pixel -> its point on the ball), so the seams sit right everywhere:
// the two straight seams that cross the ball, the two curved side seams, black rubber channels, leather pebbles.
let ballCache = null;
function ballMaps() {
  if (ballCache) return ballCache;
  const W = 1024, H = 512;
  const col = document.createElement('canvas'); col.width = W; col.height = H;
  const bmp = document.createElement('canvas'); bmp.width = W; bmp.height = H;
  const cg = col.getContext('2d'), bg = bmp.getContext('2d');
  const ci = cg.createImageData(W, H), bi = bg.createImageData(W, H);
  const rand = mulberry(7);
  // pebble grain: a fine random field, blurred a touch by sampling neighbours
  const grain = new Float32Array(W * H); for (let i = 0; i < grain.length; i++) grain[i] = rand();
  const peb = (x, y) => { const i = ((y % H) + H) % H * W + ((x % W) + W) % W; return grain[i]; };
  const SEAM = 0.022, EDGE = 0.012;                       // channel half-width, soft edge (in sphere units)
  for (let r = 0; r < H; r++) {
    const th = (r + 0.5) / H * Math.PI, st = Math.sin(th), ny = Math.cos(th);
    for (let c = 0; c < W; c++) {
      const ph = (c + 0.5) / W * Math.PI * 2;
      const nx = -Math.cos(ph) * st, nz = Math.sin(ph) * st;
      // distance (roughly) to the nearest seam
      const d1 = Math.abs(ny);                                            // seam around the middle
      const d2 = Math.abs(nx);                                            // seam over the top
      const d3 = Math.abs(Math.abs(nz) - (0.62 + 0.3 * ny * ny)) * 0.8;   // the two curved side seams
      const d = Math.min(d1, d2, d3);
      const seam = d < SEAM ? 1 : d < SEAM + EDGE ? 1 - (d - SEAM) / EDGE : 0;
      // leather: warm orange, a little variation; slightly darker toward the seams (worn in)
      const p = (peb(c, r) + peb(c + 1, r) + peb(c, r + 1) + peb(c - 1, r) + peb(c, r - 1)) / 5;
      const shade = 0.93 + 0.1 * p - 0.06 * Math.max(0, 1 - d / 0.08);
      let R = 214 * shade, G = 96 * shade, B = 34 * shade;
      R = R * (1 - seam) + 22 * seam; G = G * (1 - seam) + 16 * seam; B = B * (1 - seam) + 12 * seam;
      const i = (r * W + c) * 4;
      ci.data[i] = R; ci.data[i + 1] = G; ci.data[i + 2] = B; ci.data[i + 3] = 255;
      // bump: raised pebbles, sunken channels
      const h = seam > 0 ? 40 * (1 - seam) : 120 + 110 * (peb(c, r) > 0.62 ? 1 : 0) * (0.6 + 0.4 * p);
      bi.data[i] = bi.data[i + 1] = bi.data[i + 2] = h; bi.data[i + 3] = 255;
    }
  }
  cg.putImageData(ci, 0, 0); bg.putImageData(bi, 0, 0);
  const map = new THREE.CanvasTexture(col); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  const bump = new THREE.CanvasTexture(bmp);
  ballCache = { map, bump };
  return ballCache;
}
export function ballTexture() { return ballMaps().map; }
/** The ball's material: orange pebbled leather with black channels. */
export function ballMaterial() {
  const { map, bump } = ballMaps();
  return new THREE.MeshStandardMaterial({ map, bumpMap: bump, bumpScale: 0.6, roughness: 0.62, metalness: 0 });
}

/**
 * The menu ball: the same ball, autographed in marker. Handwritten-style names (drawn with script fonts —
 * not copies of anyone's real signature). Returns the material at once; the ink goes on as soon as the
 * handwriting fonts have loaded.
 */
const AUTOGRAPHS = [
  { name: 'Michael Jordan', num: '23', font: 'Mr Dafoe', size: 64, lon: 0.10, lat: -0.30, rot: -0.12, ink: '#141414' },
  { name: 'LeBron James', num: '23', font: 'Homemade Apple', size: 38, lon: 0.30, lat: 0.26, rot: 0.08, ink: '#1a1a2e' },
  { name: 'Stephen Curry', num: '30', font: 'Herr Von Muellerhoff', size: 66, lon: 0.62, lat: -0.30, rot: -0.06, ink: '#0f1c3f' },
  { name: 'Kobe Bryant', num: '24', font: 'Mr Dafoe', size: 64, lon: 0.86, lat: 0.30, rot: 0.1, ink: '#141414' },
  { name: "Shaquille O'Neal", num: '34', font: 'Homemade Apple', size: 34, lon: 0.58, lat: 0.64, rot: -0.04, ink: '#2a1a0a' },
];
export function signedBallMaterial() {
  const { map, bump } = ballMaps();
  const W = map.image.width, H = map.image.height;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'); g.drawImage(map.image, 0, 0);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const mat = new THREE.MeshStandardMaterial({ map: tex, bumpMap: bump, bumpScale: 0.6, roughness: 0.62, metalness: 0 });
  const fonts = [...new Set(AUTOGRAPHS.map(a => a.font))];
  const ready = document.fonts ? Promise.all(fonts.map(f => document.fonts.load(`64px "${f}"`))).catch(() => {}) : Promise.resolve();
  Promise.race([ready, new Promise(r => setTimeout(r, 4000))]).then(() => {
    for (const a of AUTOGRAPHS) {
      const x = a.lon * W, y = H / 2 - a.lat * H / 2;
      // the texture squeezes sideways toward the top and bottom of the ball: widen to keep the writing round
      const sx = 1 / Math.max(0.45, Math.cos(a.lat * Math.PI / 2));
      for (const dx of [-W, 0, W]) {                  // wrap around the back of the ball
        g.save(); g.translate(x + dx, y); g.rotate(a.rot); g.scale(sx, 1);
        g.font = `${a.size}px "${a.font}", cursive`; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.lineJoin = 'round'; g.lineCap = 'round';
        // marker ink: a slight bleed into the leather, then the stroke
        g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillText(a.name, 1.2, 1.2);
        g.fillStyle = a.ink; g.fillText(a.name, 0, 0);
        g.lineWidth = 0.8; g.strokeStyle = a.ink; g.strokeText(a.name, 0, 0);
        // a quick underline swoosh and the jersey number
        const w = g.measureText(a.name).width;
        g.beginPath(); g.moveTo(-w * 0.45, a.size * 0.42); g.quadraticCurveTo(0, a.size * 0.62, w * 0.5, a.size * 0.3);
        g.lineWidth = 2.4; g.stroke();
        g.font = `${Math.round(a.size * 0.55)}px "${a.font}", cursive`; g.textAlign = 'left';
        g.fillText(a.num, w * 0.5 + 6, a.size * 0.36);
        g.restore();
      }
    }
    tex.needsUpdate = true;
  });
  return mat;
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
