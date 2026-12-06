// Ball physics: gravity, drag, floor bounces, rim (torus) and backboard (box) collisions, net drag.
// Plain math on {x,y,z} objects — no three.js — so it can run anywhere (e.g. a game server later).
import { BALL, HOOP, HOOPS, GRAVITY, ARENA, SOLID_BOXES } from './constants.js';

/**
 * Advance a free ball by dt seconds. Calls emit(type, data) for sounds/scoring:
 *  'floor' {speed}, 'rim' {speed, hoop}, 'board' {speed, hoop}, 'net' {hoop}, 'through' {hoop}
 */
export function stepBall(b, dt, emit) {
  const prevY = b.pos.y;

  // gravity + light air drag
  b.vel.y -= GRAVITY * dt;
  const drag = 1 - BALL.airDrag * dt;
  b.vel.x *= drag; b.vel.y *= drag; b.vel.z *= drag;

  b.pos.x += b.vel.x * dt;
  b.pos.y += b.vel.y * dt;
  b.pos.z += b.vel.z * dt;

  for (const h of HOOPS) {
    collideRim(b, h, emit);
    collideBoard(b, h, emit);
    netAndScore(b, h, prevY, dt, emit);
  }
  // stanchion padding, posts, scorer's table
  for (const box of SOLID_BOXES) {
    collideBox(b, box.min, box.max, { x: 0, y: 1, z: 0 }, 0.45, 0.8, emit, 'pad', null);
  }

  // floor
  if (b.pos.y < BALL.r) {
    b.pos.y = BALL.r;
    if (b.vel.y < 0) {
      const speed = -b.vel.y;
      if (speed > 0.6) emit('floor', { speed });
      b.vel.y = speed > 0.35 ? speed * BALL.restitution : 0;
      // friction with the floor on impact, rolling resistance otherwise
      const f = speed > 0.35 ? 0.86 : Math.max(0, 1 - 1.2 * dt);
      b.vel.x *= f; b.vel.z *= f;
      // spin follows the roll direction
      b.spin.x = b.vel.z / BALL.r; b.spin.z = -b.vel.x / BALL.r;
    }
  }

  // arena walls
  for (const [axis, lim] of [['x', ARENA.halfX], ['z', ARENA.halfZ]]) {
    if (Math.abs(b.pos[axis]) > lim - BALL.r) {
      b.pos[axis] = Math.sign(b.pos[axis]) * (lim - BALL.r);
      b.vel[axis] *= -0.5;
    }
  }

  // visual spin integration
  b.rot.x += b.spin.x * dt; b.rot.y += b.spin.y * dt; b.rot.z += b.spin.z * dt;
}

// Rim = torus. Find the closest point on the rim's center circle and push the ball out of the tube.
function collideRim(b, h, emit) {
  const dx = b.pos.x - h.x, dz = b.pos.z - h.z;
  const dh = Math.hypot(dx, dz);
  if (Math.abs(b.pos.y - h.y) > BALL.r + HOOP.rimTube + 0.02 || Math.abs(dh - HOOP.rimR) > BALL.r + HOOP.rimTube + 0.02) return;
  const ux = dh > 1e-6 ? dx / dh : 1, uz = dh > 1e-6 ? dz / dh : 0;
  const cx = h.x + ux * HOOP.rimR, cy = h.y, cz = h.z + uz * HOOP.rimR;
  let nx = b.pos.x - cx, ny = b.pos.y - cy, nz = b.pos.z - cz;
  const d = Math.hypot(nx, ny, nz);
  const minD = BALL.r + HOOP.rimTube;
  if (d >= minD || d < 1e-6) return;
  nx /= d; ny /= d; nz /= d;
  // push out
  const push = minD - d;
  b.pos.x += nx * push; b.pos.y += ny * push; b.pos.z += nz * push;
  bounce(b, nx, ny, nz, BALL.rimRestitution, 0.82, emit, 'rim', h);
}

// Backboard = axis-aligned box. Closest-point sphere test.
function collideBoard(b, h, emit) {
  const s = h.side;
  const x0 = h.boardX, x1 = h.boardX + s * HOOP.boardT;
  collideBox(b, { x: Math.min(x0, x1), y: HOOP.boardBottom, z: -HOOP.boardW / 2 },
    { x: Math.max(x0, x1), y: HOOP.boardBottom + HOOP.boardH, z: HOOP.boardW / 2 },
    { x: -s, y: 0, z: 0 }, BALL.boardRestitution, 0.9, emit, 'board', h);
}

/** Sphere vs axis-aligned box. `fallback` is the push direction if the center is inside the box. */
function collideBox(b, min, max, fallback, rest, friction, emit, type, h) {
  const px = Math.max(min.x, Math.min(b.pos.x, max.x));
  const py = Math.max(min.y, Math.min(b.pos.y, max.y));
  const pz = Math.max(min.z, Math.min(b.pos.z, max.z));
  let nx = b.pos.x - px, ny = b.pos.y - py, nz = b.pos.z - pz;
  const d = Math.hypot(nx, ny, nz);
  if (d >= BALL.r) return;
  if (d < 1e-6) { nx = fallback.x; ny = fallback.y; nz = fallback.z; } else { nx /= d; ny /= d; nz /= d; }
  const push = BALL.r - d;
  b.pos.x += nx * push; b.pos.y += ny * push; b.pos.z += nz * push;
  bounce(b, nx, ny, nz, rest, friction, emit, type, h);
}

function bounce(b, nx, ny, nz, rest, friction, emit, type, h) {
  const vn = b.vel.x * nx + b.vel.y * ny + b.vel.z * nz;
  if (vn >= 0) return; // already separating
  if (b.shot && (type === 'rim' || type === 'board')) b.shot.touched = true;   // any touch on the rim / glass (goaltending rule)
  // split into normal and tangent parts; reflect normal, damp tangent
  const tx = b.vel.x - vn * nx, ty = b.vel.y - vn * ny, tz = b.vel.z - vn * nz;
  // full friction only on real impacts; resting/rolling contact barely slows the ball
  if (-vn < 0.5) friction = 0.997;
  b.vel.x = tx * friction - vn * rest * nx;
  b.vel.y = ty * friction - vn * rest * ny;
  b.vel.z = tz * friction - vn * rest * nz;
  b.spin.x += (Math.random() - 0.5) * 6; b.spin.z += (Math.random() - 0.5) * 6;
  if (-vn > 0.4) emit(type, { speed: -vn, hoop: h });
}

// Net: slows the ball while it falls through and detects a made basket.
function netAndScore(b, h, prevY, dt, emit) {
  const dh = Math.hypot(b.pos.x - h.x, b.pos.z - h.z);
  const inNet = dh < HOOP.rimR && b.pos.y < h.y && b.pos.y > h.y - HOOP.netDepth;
  if (inNet) {
    const k = Math.max(0, 1 - 6 * dt);
    b.vel.x *= k; b.vel.z *= k;
    if (b.vel.y < -1.5) b.vel.y *= Math.max(0, 1 - 2.2 * dt);
    // keep it inside the net cone
    const maxR = HOOP.rimR - BALL.r * 0.55;
    if (dh > maxR && dh > 1e-6) {
      const f = maxR / dh;
      b.pos.x = h.x + (b.pos.x - h.x) * f;
      b.pos.z = h.z + (b.pos.z - h.z) * f;
    }
  }
  b._net = b._net || {};
  if (inNet && !b._net[h.side]) emit('net', { hoop: h });
  b._net[h.side] = inNet;
  // A basket counts when the ball center drops through the rim plane inside the ring, moving down.
  const line = h.y - 0.05;
  if (prevY >= line && b.pos.y < line && b.vel.y < 0 && dh < HOOP.rimR - 0.02) {
    emit('through', { hoop: h });
  }
}
