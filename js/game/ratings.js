// Turns a saved player (ratings + body) into gameplay numbers, and holds the shot-success model.
// Pure functions: easy to tune, and the same numbers can run on a server later.
import { COURT, HOOP, GRAVITY } from './constants.js';
import { badgeLevel } from '../data/badges.js';

const IN = 0.0254;

/** Physical/movement profile derived from body + attributes + badges. */
export function buildProfile(p) {
  const a = p.attributes;
  const heightM = p.heightIn * IN;
  const wingM = p.wingspanIn * IN;
  const lvl = (id) => badgeLevel(p, id);
  return {
    heightM,
    wingM,
    reach: 0.88 * heightM + 0.45 * wingM,                  // standing reach
    maxJump: 0.30 + a.vertical * 0.0065 + lvl('sky-walker') * 0.03,
    runSpeed: 3.6 + a.speed * 0.012,
    sprintSpeed: 5.0 + a.speed * 0.03 + lvl('jet-pack') * 0.12,
    sprintSpeedBall: 4.6 + a.speedWithBall * 0.03 + lvl('jet-pack') * 0.1,
    accel: 10 + a.acceleration * 0.14 + lvl('jet-pack') * 0.6,
    staminaDrain: Math.max(0.03, 0.22 - a.stamina * 0.0016 - lvl('iron-lungs') * 0.008),
    staminaRegen: 0.16 + a.stamina * 0.001,
    lefty: p.hand === 'Left',
  };
}

/** What kind of shot is this, from where, worth how much. */
export function shotZone(pos, hoop) {
  const dx = pos.x - hoop.x, dz = pos.z - hoop.z;
  const dist = Math.hypot(dx, dz);
  const three = dist > COURT.threeR || Math.abs(dz) > COURT.threeCornerZ;
  const type = three ? 'three' : dist < 3.0 ? 'close' : 'mid';
  return { type, dist, value: three ? 3 : 2 };
}

/**
 * A shooter's range: how far out (from the rim, in meters) his jumper stays reliable. It grows with the
 * 3-point rating — a 60 shooter is comfortable just past the arc (7.9 m), a 99 shooter out to ~9.4 m (deep
 * "logo" range). Past it, everything falls off fast: the green window shrinks, the make chance drops and
 * even a perfect release can miss.
 */
export function shotRange(p) { return COURT.threeR + 0.65 + Math.max(0, (p.attributes?.threePoint ?? 60) - 60) * 0.038; }
/** 0 inside your range … 1 = way past it (about 3 m further). */
export const beyondRange = (p, dist) => Math.max(0, Math.min(1, (dist - shotRange(p)) / 3));

/** Shot meter settings: how long it takes to fill and how wide the green window is. */
/**
 * Shot meter. Two green zones around the target:
 *  - light green: great release, high make chance (still hurt by distance and coverage)
 *  - dark green: perfect release, automatic make
 * Both zones shrink the farther out you are and the more a defender is on you.
 * `coverage` is 0 (wide open) .. 1 (smothered).
 */
export function meterFor(p, kind, dist = 4, coverage = 0) {
  const a = p.attributes;
  const rating = kind === 'ft' ? a.freeThrow : kind === 'three' ? a.threePoint : kind === 'close' ? a.closeShot : a.midRange;
  const qt = kind === 'ft' ? 0 : badgeLevel(p, 'quick-trigger');
  // farther = a smaller green window; past your range it shrinks a lot more
  const distF = kind === 'ft' ? 1 : Math.max(0.3, Math.min(1.15, 1.15 - 0.05 * Math.max(0, dist - 2))) * (1 - 0.65 * beyondRange(p, dist));
  const coverF = 1 - 0.5 * coverage;
  // sized for a 0.42s meter: a 75-rated open three gets about ±27ms light green and ±12ms dark green
  const window = (0.033 + rating * 0.00052 + qt * 0.006 + (kind === 'ft' ? 0.008 : 0)) * distF * coverF * (p.form?.window || 1);
  return {
    duration: (kind === 'ft' ? 0.55 : 0.42) * (p.form?.speed || 1),  // seconds to fill (green lands ~0.34s after pressing)
    target: 0.82,                            // where the perfect release sits (0..1)
    window,                                  // half-width of the light green zone
    // dark green (perfect) is a sliver: ~a quarter of the green for a 75 shooter, and it shrinks fast when you're covered
    // (divide the light-green form boost back out so the two boosts don't multiply together)
    // past your range the perfect sliver shrinks even faster: a perfect from way out is rare
    dark: window / (p.form?.window || 1) * (0.2 + rating * 0.0014) * coverF * coverF * (p.form?.dark || 1) * (kind === 'ft' ? 1 : 1 - 0.75 * beyondRange(p, dist)),
  };
}

/** Base make chance before timing, from ratings, distance, movement and badges. */
export function baseChance(p, kind, dist, moveSpeed = 0, coverage = 0) {
  const a = p.attributes;
  const lvl = (id) => badgeLevel(p, id);
  let c;
  switch (kind) {
    // open close shots / floaters: 40 close shot ≈ 62% · 70 ≈ 79% · 99 ≈ 94%
    case 'close': c = 0.40 + a.closeShot * 0.0055 + lvl('soft-touch') * 0.02; break;
    // every step back costs a little; past your range it costs a lot
    case 'mid':   c = 0.19 + a.midRange * 0.0048 - Math.max(0, dist - 3) * 0.022 + lvl('mid-maestro') * 0.025; break;
    case 'three': c = 0.09 + a.threePoint * 0.0045 - Math.max(0, dist - COURT.threeR) * 0.04 - beyondRange(p, dist) * 0.3 + lvl('splash-zone') * 0.025; break;
    case 'ft':    c = 0.25 + a.freeThrow * 0.0068 + lvl('charity-stripe') * 0.02; break;
    // wide-open layups go in about 95% of the time (≈90% for the worst finisher, ≈98% for the best);
    // the rating mostly shows when someone contests it (below)
    case 'layup': c = 0.88 + (moveSpeed > 2 ? a.drivingLayup : a.closeShot) * 0.001 + lvl('soft-touch') * 0.01; break;
    // (contests are judged at the rim, at the moment of the dunk — see GameSim._dunkContest)
    // wide-open dunks ≈ 92% for the worst dunker, ≈ 98% for the best (contests are judged at the rim)
    case 'dunk':  c = 0.9 + (moveSpeed > 2 ? a.drivingDunk : a.standingDunk) * 0.0008 + lvl('rim-wrecker') * 0.01; break;
    default: c = 0.4;
  }
  if (kind === 'mid' || kind === 'three' || kind === 'close') {
    if (moveSpeed > 5) c -= 0.12; else if (moveSpeed > 2.5) c -= 0.06; // shooting on the move
  }
  // a hand in your face hurts every shot type — smothered jumpers almost never fall (dunks power through more)
  // good finishers hold up through contact: a contest hurts a 99 finisher about half as much as a 20
  const finR = kind === 'layup' ? (moveSpeed > 2 ? a.drivingLayup : a.closeShot) : kind === 'close' ? a.closeShot : null;
  const tough = finR == null ? 1 : 1.3 - 0.6 * Math.max(0, Math.min(1, finR / 100));
  c *= openFactor(coverage * (kind === 'dunk' ? 0.9 : kind === 'layup' ? 0.85 : 1) * tough);
  return Math.max(0.01, Math.min(0.97, c));
}

/** Grade the release. `release` is 0..1+ on the meter. */
export function gradeTiming(meter, release) {
  const diff = release - meter.target;
  const ad = Math.abs(diff);
  const side = diff < 0 ? 'Early' : 'Late';
  if (ad <= meter.dark) return { grade: 'Perfect', green: true, dark: true, mult: null, diff };
  if (ad <= meter.window) return { grade: 'Green', green: true, dark: false, mult: null, diff };
  if (ad <= meter.window * 2.2) return { grade: `Slightly ${side}`, green: false, mult: 0.72, diff };
  if (ad <= meter.window * 4) return { grade: side, green: false, mult: 0.42, diff };
  return { grade: `Very ${side}`, green: false, mult: 0.15, diff };
}

/** Final make chance. Dark green always goes in; light green is strong but distance and coverage still count. */
export function finalChance(base, timing, dist, coverage = 0, p = null) {
  const over = p ? beyondRange(p, dist) : Math.max(0, Math.min(1, (dist - 8.2) / 3));
  // perfect: always goes in — any distance, any contest. What makes it hard is the perfect window itself, which
  // shrinks the farther out you are and the more you're covered (see meterFor).
  if (timing.dark) return 1;
  if (timing.green) {
    const distCap = (dist > 9.5 ? 0.62 : dist > 8.5 ? 0.76 : dist > 7.5 ? 0.82 : dist > 5.5 ? 0.86 : 0.9) * (1 - over * 0.85);
    // a light green is NOT safe under pressure: every bit of contest (and better defenders contest more) cuts it
    const cap = distCap * openFactor(coverage) * (1 - 0.2 * coverage);
    return Math.max(0.01, Math.min(cap, base + 0.3));
  }
  return Math.max(0.01, base * timing.mult);
}

/** How much of your make chance survives a contest: open 1.0 · contested ~0.55 · smothered ~0.1. */
export function openFactor(coverage) {
  return Math.max(0.03, 1 - 0.95 * Math.pow(Math.max(0, coverage), 1.2));
}

/** Label for how covered a shooter is. */
export const coverageLabel = (c) => c < 0.15 ? 'Wide Open' : c < 0.35 ? 'Open' : c < 0.55 ? 'Contested' : c < 0.8 ? 'Heavily Contested' : 'Smothered';

/**
 * Initial velocity for a ball launched from `from` to land on `to` with launch angle `deg`.
 * Classic projectile solution; bumps the angle up if the target is too high for it.
 */
export function solveLaunch(from, to, deg) {
  const dx = to.x - from.x, dz = to.z - from.z;
  const d = Math.max(0.05, Math.hypot(dx, dz));
  const dy = to.y - from.y;
  let th = deg * Math.PI / 180;
  for (let i = 0; i < 20; i++) {
    const denom = 2 * Math.cos(th) ** 2 * (d * Math.tan(th) - dy);
    if (denom > 0.01) {
      const v = Math.sqrt(GRAVITY * d * d / denom);
      const h = v * Math.cos(th);
      return { x: (dx / d) * h, y: v * Math.sin(th), z: (dz / d) * h };
    }
    th += 2 * Math.PI / 180;
  }
  return { x: dx, y: 6, z: dz };
}

/**
 * Launch velocity that peaks at height `apexY` and comes down on `to`.
 * Used for layups and short shots, where a fixed angle can clip the front rim.
 */
export function solveApex(from, to, apexY) {
  const top = Math.max(apexY, from.y + 0.05, to.y + 0.05);
  const vy = Math.sqrt(2 * GRAVITY * (top - from.y));
  const tUp = vy / GRAVITY;
  const tDown = Math.sqrt(2 * (top - to.y) / GRAVITY);
  const T = tUp + tDown;
  return { x: (to.x - from.x) / T, y: vy, z: (to.z - from.z) / T };
}

/**
 * Where the shot is actually aimed. A make aims at the middle of the rim;
 * a miss aims at the rim edge or beyond. Physics decides what really happens.
 */
export function aimPoint(hoop, from, make, badness, rng = Math.random) {
  const ax = hoop.x - from.x, az = hoop.z - from.z;
  const d = Math.hypot(ax, az) || 1;
  const fx = ax / d, fz = az / d;          // toward hoop
  const sx = -fz, sz = fx;                 // sideways
  let along, side;
  if (make) {
    const r = 0.035 * Math.sqrt(rng()), t = rng() * Math.PI * 2;
    along = Math.cos(t) * r + 0.02; side = Math.sin(t) * r;
  } else {
    // short / long misses are more common than left / right
    // close-range misses need a bigger miss to not just roll in off a soft touch
    // most misses clank off the rim / backboard; only some of the very worst releases are true airballs
    let mag = (0.22 + rng() * 0.11) * (d < 2.5 ? 1.3 : 1);   // far enough off to clearly hit iron (no in-and-out teases)
    if (badness > 0.7) mag *= rng() < 0.22 ? 1.9 : 1.15;
    else mag *= 1 + 0.15 * badness;
    const t = rng() < 0.7 ? (rng() < 0.5 ? 0 : Math.PI) + (rng() - 0.5) * 0.8 : (rng() < 0.5 ? 1 : -1) * Math.PI / 2 + (rng() - 0.5) * 0.6;
    along = Math.cos(t) * mag; side = Math.sin(t) * mag;
  }
  return { x: hoop.x + fx * along + sx * side, y: HOOP.rimY, z: hoop.z + fz * along + sz * side };
}

/** Launch angle that looks natural for a distance. */
export function arcFor(dist, kind) {
  if (kind === 'layup') return 60;
  if (kind === 'ft') return 52;
  return Math.max(47, Math.min(56, 56 - dist * 0.9));
}
