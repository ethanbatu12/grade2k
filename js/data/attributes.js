// Attribute definitions, position weights and the overall-rating formula.
// Pure data + math: no DOM, no three.js. Safe to reuse on a server later.

export const ATTR_GROUPS = ['Finishing', 'Shooting', 'Playmaking', 'Defense', 'Rebounding', 'Physicals'];

export const ATTRIBUTES = [
  { key: 'closeShot',        label: 'Close Shot',         group: 'Finishing' },
  { key: 'drivingLayup',     label: 'Driving Layup',      group: 'Finishing' },
  { key: 'drivingDunk',      label: 'Driving Dunk',       group: 'Finishing' },
  { key: 'standingDunk',     label: 'Standing Dunk',      group: 'Finishing' },
  { key: 'midRange',         label: 'Mid-Range Shot',     group: 'Shooting' },
  { key: 'threePoint',       label: 'Three-Point Shot',   group: 'Shooting' },
  { key: 'freeThrow',        label: 'Free Throw',         group: 'Shooting' },
  { key: 'ballHandle',       label: 'Ball Handling',      group: 'Playmaking' },
  { key: 'speedWithBall',    label: 'Speed With Ball',    group: 'Playmaking' },
  { key: 'passAccuracy',     label: 'Pass Accuracy',      group: 'Playmaking' },
  { key: 'perimeterDefense', label: 'Perimeter Defense',  group: 'Defense' },
  { key: 'interiorDefense',  label: 'Interior Defense',   group: 'Defense' },
  { key: 'steal',            label: 'Steal',              group: 'Defense' },
  { key: 'block',            label: 'Block',              group: 'Defense' },
  { key: 'offRebound',       label: 'Offensive Rebound',  group: 'Rebounding' },
  { key: 'defRebound',       label: 'Defensive Rebound',  group: 'Rebounding' },
  { key: 'speed',            label: 'Speed',              group: 'Physicals' },
  { key: 'acceleration',     label: 'Acceleration',       group: 'Physicals' },
  { key: 'strength',         label: 'Strength',           group: 'Physicals' },
  { key: 'vertical',         label: 'Vertical',           group: 'Physicals' },
  { key: 'stamina',          label: 'Stamina',            group: 'Physicals' },
];

export const ATTR_MIN = 1;
export const ATTR_MAX = 99;

export const POSITIONS = ['PG', 'SG', 'SF', 'PF', 'C'];
export const POSITION_NAMES = {
  PG: 'Point Guard', SG: 'Shooting Guard', SF: 'Small Forward', PF: 'Power Forward', C: 'Center',
};

// How much each attribute counts toward the overall, by position.
// Order matches ATTRIBUTES above.
const ORDER = ATTRIBUTES.map(a => a.key);
const raw = {
  //     cls  lay  ddk  sdk  mid  3pt  ft   bh   swb  pas  pd   id   stl  blk  orb  drb  spd  acc  str  vrt  sta
  PG: [1.0, 1.3, 0.4, 0.2, 1.2, 1.5, 0.8, 2.0, 1.6, 2.0, 1.2, 0.3, 1.1, 0.2, 0.2, 0.4, 1.3, 1.3, 0.4, 0.7, 0.8],
  SG: [1.0, 1.2, 0.7, 0.3, 1.5, 2.0, 0.9, 1.4, 1.2, 1.0, 1.3, 0.3, 1.0, 0.3, 0.3, 0.5, 1.2, 1.2, 0.5, 0.8, 0.8],
  SF: [1.2, 1.2, 1.0, 0.6, 1.3, 1.4, 0.7, 1.0, 1.0, 0.9, 1.3, 0.8, 0.9, 0.7, 0.6, 0.9, 1.0, 1.0, 0.8, 1.0, 0.8],
  PF: [1.5, 0.9, 1.0, 1.3, 1.0, 0.8, 0.6, 0.6, 0.6, 0.7, 0.8, 1.5, 0.6, 1.2, 1.3, 1.5, 0.7, 0.7, 1.3, 1.0, 0.8],
  C:  [1.8, 0.6, 0.8, 1.6, 0.6, 0.4, 0.5, 0.3, 0.4, 0.6, 0.4, 2.0, 0.4, 1.8, 1.6, 1.8, 0.5, 0.5, 1.6, 0.9, 0.8],
};
export const POSITION_WEIGHTS = Object.fromEntries(
  Object.entries(raw).map(([pos, arr]) => [pos, Object.fromEntries(ORDER.map((k, i) => [k, arr[i]]))])
);

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/**
 * Overall rating: position-weighted average of all 21 attributes,
 * stretched a little around 50 so stars and weak spots stand out.
 */
export function calcOverall(attrs, pos = 'SF') {
  const w = POSITION_WEIGHTS[pos] || POSITION_WEIGHTS.SF;
  let sum = 0, total = 0;
  for (const k of ORDER) {
    const v = clamp(Number(attrs?.[k] ?? 50), ATTR_MIN, ATTR_MAX);
    sum += v * w[k];
    total += w[k];
  }
  const avg = sum / total;
  return Math.round(clamp(50 + (avg - 50) * 1.12, 25, 99));
}

export function defaultAttributes(value = 60) {
  return Object.fromEntries(ORDER.map(k => [k, value]));
}

// Starting templates so creating a classmate is quick.
const T = (base, boosts) => {
  const a = defaultAttributes(base);
  for (const [k, v] of Object.entries(boosts)) a[k] = v;
  return a;
};
export const TEMPLATES = {
  'Balanced':           () => defaultAttributes(60),
  'Shooter':            () => T(52, { threePoint: 84, midRange: 80, freeThrow: 85, closeShot: 62, ballHandle: 64 }),
  'Slasher':            () => T(52, { drivingLayup: 82, drivingDunk: 74, speed: 80, acceleration: 82, speedWithBall: 78, ballHandle: 72, vertical: 76 }),
  'Playmaker':          () => T(52, { passAccuracy: 85, ballHandle: 84, speedWithBall: 80, speed: 74, acceleration: 76, midRange: 64, threePoint: 62 }),
  'Defender':           () => T(50, { perimeterDefense: 85, steal: 80, interiorDefense: 66, block: 60, speed: 72, acceleration: 74, stamina: 78 }),
  'Big Man':            () => T(48, { closeShot: 78, standingDunk: 80, interiorDefense: 82, block: 80, offRebound: 82, defRebound: 85, strength: 84, speed: 45, acceleration: 45, threePoint: 30, ballHandle: 40 }),
};
