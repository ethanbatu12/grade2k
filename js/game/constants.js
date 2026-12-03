// Real-world dimensions in meters (NBA regulation). x runs baseline to baseline, z sideline to sideline, y is up.
export const COURT = {
  length: 28.65,          // 94 ft
  width: 15.24,           // 50 ft
  halfL: 14.325,
  halfW: 7.62,
  line: 0.05,             // 2 in lines
  laneWidth: 4.88,        // 16 ft
  ftFromBaseline: 5.79,   // 19 ft
  ftCircleR: 1.83,        // 6 ft
  centerCircleR: 1.83,
  threeR: 7.24,           // 23 ft 9 in
  threeCornerZ: 6.71,     // 22 ft from hoop in the corners
  restrictedR: 1.22,      // 4 ft
  hoopFromBaseline: 1.6,  // rim center ~5 ft 3 in from baseline
  boardFromBaseline: 1.22,// backboard face 4 ft in
};

export const HOOP = {
  rimY: 3.048,            // 10 ft
  rimR: 0.2286,           // 18 in inner diameter
  rimTube: 0.01,
  boardW: 1.83, boardH: 1.07, boardT: 0.03,
  boardBottom: 2.90,
  netDepth: 0.42,
};

// Hoop centers: index 0 = left (-x), 1 = right (+x)
export const HOOPS = [-1, 1].map(s => ({
  side: s,
  x: s * (COURT.halfL - COURT.hoopFromBaseline),
  y: HOOP.rimY,
  z: 0,
  boardX: s * (COURT.halfL - COURT.boardFromBaseline), // front face of the glass
}));

export const BALL = {
  r: 0.12,                // 24 cm diameter
  restitution: 0.78,      // floor bounce
  rimRestitution: 0.55,
  boardRestitution: 0.62,
  airDrag: 0, // real drag on a basketball is tiny; keeping 0 means shot aim math stays exact
};

export const GRAVITY = 9.81;

// Invisible walls just inside the stands so the ball can't roll away forever.
// The player can walk to within reach of these walls, so a loose ball is never stranded.
export const ARENA = { halfX: 16.9, halfZ: 10.2 };
export const PLAYER_BOUNDS = { halfX: 16.4, halfZ: 9.75 };

// Solid props the ball bounces off and players can't walk through (shared with court.js visuals).
const box = (cx, cy, cz, sx, sy, sz) => ({ min: { x: cx - sx / 2, y: cy - sy / 2, z: cz - sz / 2 }, max: { x: cx + sx / 2, y: cy + sy / 2, z: cz + sz / 2 }, c: { x: cx, y: cy, z: cz }, s: { x: sx, y: sy, z: sz } });
export const STANCHION_X = COURT.halfL + 1.4;
export const PROPS = {
  bases: [-1, 1].map(s => box(s * STANCHION_X, 0.55, 0, 1.4, 1.1, 1.3)),
  posts: [-1, 1].map(s => box(s * STANCHION_X, 2.7, 0, 0.35, 3.2, 0.35)),
  table: box(0, 0.4, -(COURT.halfW + 1.6), 8, 0.8, 0.7),
};
export const SOLID_BOXES = [...PROPS.bases, ...PROPS.posts, PROPS.table];

export const SIM_HZ = 120;
export const BALL_SUBSTEPS = 4;
