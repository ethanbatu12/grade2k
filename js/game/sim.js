// GameSim: the authoritative game state. It knows nothing about rendering, the DOM or the keyboard.
// Each tick it takes one input command per actor (see input.js for the command shape) and advances
// the world at a fixed rate. That makes it the seam for later stages:
//   - Stage 2 CPU players: an AI module produces the same commands.
//   - Online play: commands come from the network; snapshot() can be sent to clients.
import { COURT, HOOP, HOOPS, BALL, GRAVITY, BALL_SUBSTEPS, PLAYER_BOUNDS, SOLID_BOXES } from './constants.js';
import { stepBall } from './physics.js';
import { DRIBBLE_MOVES, LAYUP_PACKAGES, DUNK_PACKAGES } from '../data/levels.js';
import { calcOverall } from '../data/attributes.js';
import { buildProfile, shotZone, meterFor, baseChance, gradeTiming, finalChance, solveLaunch, solveApex, aimPoint, arcFor, coverageLabel } from './ratings.js';

const v3 = (x = 0, y = 0, z = 0) => ({ x, y, z });
const len2 = (x, z) => Math.hypot(x, z);
const FT_SPOT = (hoop) => ({ x: hoop.x - hoop.side * (COURT.ftFromBaseline - COURT.hoopFromBaseline + 0.25), z: 0 });

/** Everyone's top speed (no sprint button). */
export const RUN_SPEED = 4.95;
/** How pretty a player's jumper looks, 0 (ugly push shot) … 1 (textbook), from their shooting ratings. */
export function formQuality(p, kind) {
  const a = p?.attributes || {};
  const r = kind === 'ft' ? (a.freeThrow ?? 60) * 0.6 + (a.midRange ?? 60) * 0.4
    : kind === 'three' ? (a.threePoint ?? 60) * 0.6 + (a.midRange ?? 60) * 0.25 + (a.freeThrow ?? 60) * 0.15
    : (a.midRange ?? 60) * 0.55 + (a.threePoint ?? 60) * 0.25 + (a.freeThrow ?? 60) * 0.2;
  return Math.max(0, Math.min(1, (r - 45) / 50));
}
export const EMPTY_COMMAND = () => ({ moveX: 0, moveZ: 0, sprint: false, jump: false, shoot: false, finish: false, freeThrow: false, defend: false, steal: false, post: false, pass: false, passTo: null, move: null, face: null });

// Post moves (hold R with the ball near the basket, then a move key). post: true = strength/size drive them.
export const POST_MOVES = {
  dropstep: { name: 'Drop Step',   dur: 0.42, burst: 1.25, switchHand: false, ankle: 0.06, cd: 0.6, protect: 0.6, post: true },
  postspin: { name: 'Post Spin',   dur: 0.50, burst: 1.1,  switchHand: false, ankle: 0.05, cd: 0.6, protect: 0.5, post: true },
  shimmy:   { name: 'Shimmy Fake', dur: 0.42, burst: 0,    switchHand: false, ankle: 0,    cd: 0.5, protect: 0.7, post: true },
  // Euro step (Q with the ball): one step one way, then a long step the other way into the paint
  euro:     { name: 'Euro Step',   dur: 0.52, burst: 1.05, switchHand: false, ankle: 0,    cd: 0.6, protect: 0.7 },
};
const MOVES = { ...DRIBBLE_MOVES, ...POST_MOVES };
const smoothK = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// while posting up, the dribble-move keys become post moves
const POST_KEYS = { cross: 'dropstep', spin: 'postspin', hesi: 'shimmy', btb: 'dropstep', btl: 'postspin' };

export class GameSim {
  constructor({ players, mode = 'shootaround', rng = Math.random, halfCourt = false }) {
    this.mode = mode;
    this.halfCourt = halfCourt; // 1v1: everyone attacks the right-hand hoop and stays on that half
    this.attack = null;         // full court: { [team]: +1 | -1 } = which hoop each team attacks (set by the rules)
    this.violations = false;    // travel / double dribble are called (team + online games)
    this.kotc = false;          // King of the Court scoring: 1 inside the arc, 2 outside (kept apart from the box score)
    this.fouls = false;         // reach-in and shooting fouls are called (5v5)
    this.rng = rng;
    this.time = 0;
    this.events = [];
    this.actors = players.map((p, i) => this._makeActor(p, i));
    this.ball = { pos: v3(), vel: v3(), spin: v3(), rot: v3(), heldBy: null, shot: null, noPickupUntil: 0, _inNet: false };
    // Start: first actor at the top of the key facing the right hoop, holding the ball.
    const a = this.actors[0];
    a.pos = v3(HOOPS[1].x - 7.8, 0, 1.5);
    a.facing = Math.atan2(HOOPS[1].x - a.pos.x, 0 - a.pos.z);
    this._giveBall(a);
  }

  _makeActor(p, i) {
    const prof = buildProfile(p);
    // ball skills 0..1: handles mostly, plus speed with the ball and overall. Drives dribble speed,
    // move timing, cooldowns, how tight the ball stays and how responsive the animation is.
    const at = p.attributes || {};
    const ovr = calcOverall(at, p.position);
    const c01 = (v) => Math.max(0, Math.min(1, v));
    prof.handle = c01(((at.ballHandle ?? 60) * 0.6 + (at.speedWithBall ?? 60) * 0.15 + ovr * 0.25 - 35) / 60);
    prof.quick = c01(((at.speed ?? 60) * 0.4 + (at.acceleration ?? 60) * 0.6 - 35) / 60);
    // post game: strength, size and weight first, touch around the rim second
    prof.post = c01(((at.strength ?? 60) - 40) / 55 * 0.4 + ((p.heightIn ?? 76) - 70) / 14 * 0.25 + ((p.weightLb ?? 190) - 165) / 85 * 0.2 + ((at.closeShot ?? 60) - 40) / 55 * 0.15);
    return {
      id: p.id || `p${i}`,
      team: p.team ?? i, // Stage 2 puts teammates on the same team
      data: p,
      prof,
      pos: v3(), vel: v3(), facing: 0,
      onGround: true, energy: 1,
      action: null,
      hasBall: false,
      dribblePhase: 0, runPhase: 0,
      prevShoot: false,
      ftMode: false,
      landT: 0,
      stats: { pts: 0, fgm: 0, fga: 0, tpm: 0, tpa: 0, ftm: 0, fta: 0, greens: 0, dunks: 0, layups: 0, streak: 0, bestStreak: 0, reb: 0, stl: 0, blk: 0, ast: 0, tov: 0, pf: 0, ankles: 0 },
      stealCd: 0,
      dribbleHand: p.hand === 'Left' ? -1 : 1, // 1 = right hand, -1 = left
      moveCd: 0, chain: 0, chainUntil: -9, lastMoveEnd: -9, stumble: 0, stepbackUntil: -9,
      pkgs: p.pkgs || { layup: 'standard', dunk: 'twohand' },
    };
  }

  emit(type, data = {}) { this.events.push({ type, t: this.time, ...data }); }
  drainEvents() { const e = this.events; this.events = []; return e; }

  /** Nearest hoop by court half — the one you're attacking in Shootaround. */
  targetHoop(actor) {
    if (this.halfCourt) return HOOPS[1];
    if (this.attack && actor.team in this.attack) return this.attack[actor.team] > 0 ? HOOPS[1] : HOOPS[0];
    return actor.pos.x >= 0 ? HOOPS[1] : HOOPS[0];
  }
  /** The hoop a team defends (full court). */
  defendHoop(team) { return this.attack ? (this.attack[team] > 0 ? HOOPS[0] : HOOPS[1]) : HOOPS[1]; }

  actorById(id) { return this.actors.find(a => a.id === id); }
  holder() { return this.ball.heldBy ? this.actorById(this.ball.heldBy) : null; }

  /** Info the HUD needs about what a finish would be right now. only: 'dunk' | 'layup' | null (either). */
  finishOption(actor, only = null, driving = false) {
    if (!actor.hasBall || actor.action || !actor.onGround) return null;
    const h = this.targetHoop(actor);
    const d = len2(h.x - actor.pos.x, h.z - actor.pos.z);
    const floater = actor.pkgs?.layup === 'floater';
    if (d > (floater ? 4.6 : 4.2) || d < 0.35) return null;
    const speed = driving ? Math.max(2.5, len2(actor.vel.x, actor.vel.z)) : len2(actor.vel.x, actor.vel.z); // out of a euro: still on the move
    const a = actor.data.attributes;
    const dunkRating = speed > 2 ? a.drivingDunk : a.standingDunk;
    const canReach = actor.prof.reach + actor.prof.maxJump + (speed > 2 ? 0.1 : 0) >= HOOP.rimY + 0.12;
    const dunk = canReach && dunkRating >= 45 && d < (speed > 2 ? 4.2 : 2.0);
    // E at the rim: anyone can try a dunk — ratings decide how high they get and how often it goes down
    if (only === 'dunk') return d < (speed > 2 ? 4.2 : 2.0) ? { kind: 'dunk', dist: d } : null;
    if (only === 'layup') return d < 0.8 ? null : { kind: 'layup', dist: d };
    if (!dunk && d < 0.8) return null; // too far under the rim to lay it up
    return { kind: dunk ? 'dunk' : 'layup', dist: d };
  }

  /**
   * How covered a shooter is: 0 = wide open .. 1 = smothered, from the closest opponent between
   * the shooter and the hoop. Shootaround has no defenders yet (Stage 2), so it is 0 there.
   */
  coverage(actor) {
    const hoop = this.targetHoop(actor);
    let c = 0;
    for (const o of this.actors) {
      if (o === actor || o.team === actor.team) continue;
      const dx = o.pos.x - actor.pos.x, dz = o.pos.z - actor.pos.z, d = Math.hypot(dx, dz);
      const hx = hoop.x - actor.pos.x, hz = hoop.z - actor.pos.z, hl = Math.hypot(hx, hz) || 1;
      const inFront = (dx * hx + dz * hz) / (d * hl || 1); // 1 = directly between you and the rim
      // better defenders (defense ratings + overall) contest harder and from further away
      const at = o.data.attributes || {};
      const near = d < 2.6 && Math.hypot(hx, hz) < 3;
      const defRating = (near ? (at.interiorDefense ?? 60) : (at.perimeterDefense ?? 60)) * 0.55 + calcOverall(at, o.data.position) * 0.3 + (at.block ?? 60) * 0.15;
      const q = Math.max(0, Math.min(1, (defRating - 40) / 55));        // 0 = poor, 1 = elite
      const closeness = Math.max(0, 1 - (d - 0.6) / (1.3 + 0.7 * q));   // elite: pressure out to ~2.6 m
      // jumping to contest counts more — but a defender who bit on a fake and is coming back down, or who is
      // stumbling from a move, can barely contest (that's how moves create open looks)
      const falling = !o.onGround && o.vel.y < -1.2;
      const bit = this.time < (o.bitUntil || 0); // went for a fake: out of position until he lands and recovers
      const wrongFooted = this.time < (o.beatUntil || 0);          // a dribble move just got him leaning the wrong way
      const beaten = o.stumble > 0 ? 0.15 : bit ? 0.3 : falling ? 0.35 : wrongFooted ? 0.5 : 1;
      const hands = (o.defending ? 1 : 0.7) * (0.7 + 0.5 * q) * (o.onGround ? 1 : falling ? 1 : 1.15) * beaten;
      c = Math.max(c, closeness * (0.5 + 0.5 * Math.max(0, inFront)) * hands);
    }
    return Math.min(1, c);
  }

  /** Would the shoot button turn into a layup/dunk right now? (driving at the rim, or very close) */
  autoFinish(actor, only = null) {
    const opt = this.finishOption(actor, only);
    if (!opt) return null;
    const h = this.targetHoop(actor);
    const tx = (h.x - actor.pos.x) / opt.dist, tz = (h.z - actor.pos.z) / opt.dist;
    const toward = actor.vel.x * tx + actor.vel.z * tz;
    const reach = opt.kind === 'layup' && actor.pkgs?.layup === 'floater' ? 4.6 : 3.6;
    return (toward > 2 && opt.dist < reach) || opt.dist < 1.5 ? opt : null;
  }

  step(dt, commands) {
    this.time += dt;
    this.actors.forEach((a, i) => this._stepActor(a, commands[i] || EMPTY_COMMAND(), dt));
    this._separateActors();
    this._stepBall(dt);
  }

  // ---------------- actors ----------------
  _stepActor(a, cmd, dt) {
    const prof = a.prof;
    // ankles broken: can't do anything for a moment
    a.postered = this.time < (a.posterUntil || 0);
    if (a.stumble > 0) { a.stumble = Math.max(0, a.stumble - dt); cmd = EMPTY_COMMAND(); a.vel.x *= Math.max(0, 1 - 6 * dt); a.vel.z *= Math.max(0, 1 - 6 * dt); }
    a.moveCd = Math.max(0, a.moveCd - dt);
    const hoop = this.targetHoop(a);

    // free-throw practice: walk-on to the line with the ball (a practice reset, like a rebounder passing it back)
    if (cmd.freeThrow && !a.action) {
      const h = a.pos.x >= 0 ? HOOPS[1] : HOOPS[0];
      const spot = FT_SPOT(h);
      a.pos = v3(spot.x, 0, spot.z); a.vel = v3(); a.onGround = true;
      a.facing = Math.atan2(h.x - a.pos.x, h.z - a.pos.z);
      if (this.ball.heldBy !== a.id) { this._resolveMissIfOpen(); this._giveBall(a); }
      a.ftMode = true;
      this.emit('ftSetup', { actorId: a.id });
    }

    a.stealCd = Math.max(0, a.stealCd - dt);
    a.reachT = Math.max(0, (a.reachT || 0) - dt);
    if (cmd.steal && !a.action && !a.hasBall && a.stealCd <= 0) this._trySteal(a);

    const shootPressed = cmd.shoot && !a.prevShoot;
    const shootReleased = !cmd.shoot && a.prevShoot;
    a.prevShoot = cmd.shoot;
    a.human = !!cmd.human;          // a person is playing this one (used to give human defenders a hand)

    // ---- passing (T): to the teammate that best matches the direction you're pushing / facing ----
    if (cmd.pass && a.hasBall && (!a.action || a.action.type === 'pumpfake')) this._pass(a, cmd);

    // ---- picked up your dribble (after a pump fake): pivot only; moving or dribbling again is a violation ----
    const euroGather = this.time < (a.euroUntil || 0);
    if (euroGather && cmd.move) cmd = { ...cmd, move: null };
    if (a.held && a.hasBall && !a.action) {
      const off = len2(a.pos.x - a.heldSpot.x, a.pos.z - a.heldSpot.z) - (euroGather ? 1.6 : 0);
      // with violations on (games): re-dribbling / walking is called. Without them (practice): you just can't —
      // the dribble stays picked up and your feet stay planted (pivot) until you shoot, finish or pass
      if (cmd.move && DRIBBLE_MOVES[cmd.move]) {
        cmd = { ...cmd, move: null };
        if (this.violations) { a.held = false; this.emit('violation', { actorId: a.id, kind: 'double dribble' }); return; }
      } else if (off > 0.7) {
        if (this.violations) { a.held = false; this.emit('violation', { actorId: a.id, kind: 'travel' }); return; }
        const dx = a.pos.x - a.heldSpot.x, dz = a.pos.z - a.heldSpot.z, d = len2(dx, dz) || 1, lim = 0.7 + (euroGather ? 1.6 : 0);
        a.pos.x = a.heldSpot.x + dx / d * lim; a.pos.z = a.heldSpot.z + dz / d * lim; a.vel.x = 0; a.vel.z = 0;
      }
    }

    // ---- post up: hold R with the ball near the basket ----
    const distH = len2(hoop.x - a.pos.x, hoop.z - a.pos.z);
    if (!cmd.post) { a.postBlock = false; a.postFarSaid = false; }
    const wantPost = cmd.post && a.hasBall && !a.ftMode && !a.postBlock;
    if (wantPost && !a.posting && !a.action && a.onGround) {
      if (distH < 6.2) { a.posting = true; this.emit('postUp', { actorId: a.id }); }
      else if (!a.postFarSaid) { a.postFarSaid = true; this.emit('postFar', { actorId: a.id }); }
    }
    if (a.posting && (!wantPost || !a.hasBall || distH > 7)) a.posting = false;

    // ---- start actions ----
    if (!a.action && a.onGround && a.hasBall && a.posting) {
      const pm = cmd.move === 'stepback' ? 'fade' : POST_KEYS[cmd.move];
      if (shootPressed) this._startJumper(a, hoop, distH < 5 ? 'hook' : 'fade');
      else if (pm === 'fade') this._startJumper(a, hoop, 'fade');
      else if (pm && a.moveCd <= 0) this._startMove(a, pm, cmd, hoop);
      if (a.action) { a.posting = false; a.postBlock = true; } // let go of R to post up again
    } else if (!a.action && a.onGround && a.hasBall && euroGather && (cmd.finish || shootPressed || (cmd.shoot && a.queuedShot))) {
      a.queuedShot = 0; a.euroUntil = 0;
      const opt = cmd.finish ? this.finishOption(a, cmd.human ? 'layup' : null)
        : cmd.human ? (this.finishOption(a, 'dunk', true) || this.finishOption(a, 'layup', true)) : this.finishOption(a, null, true);
      if (opt) {
        // the euro's momentum carries into the finish (a driving layup / dunk, not a standing one)
        const hx = hoop.x - a.pos.x, hz = hoop.z - a.pos.z, hl = len2(hx, hz) || 1, v = Math.max(2.6, len2(a.vel.x, a.vel.z));
        a.vel.x = hx / hl * v; a.vel.z = hz / hl * v; a.held = false;
        this._startFinish(a, opt.kind, hoop);
      } else this._startJumper(a, hoop);
    } else if (!a.action && a.onGround && a.hasBall) {
      if (cmd.finish) {
        // people: the finish key (G) is layups / floaters only — dunks are on the shoot key (E)
        const opt = this.finishOption(a, cmd.human ? 'layup' : null);
        if (opt) this._startFinish(a, opt.kind, hoop);
      } else if (shootPressed) {
        // like 2K: the shoot button attacks the rim when you're driving at it (or right under it)
        // people: holding shoot (E) at the rim dunks if you can, otherwise it's a jumper (G lays it up)
        const opt = !a.ftMode && this.autoFinish(a, cmd.human ? 'dunk' : null);
        if (opt) this._startFinish(a, opt.kind, hoop);
        else this._startJumper(a, hoop);
      } else if (cmd.move && a.moveCd <= 0 && MOVES[cmd.move] && !MOVES[cmd.move].post) {
        this._startMove(a, cmd.move, cmd, hoop);
      } else if (a.queuedShot && this.time < a.queuedShot && cmd.shoot && !a.ftMode) {
        a.queuedShot = 0; a.queuedMove = null;
        const opt = this.autoFinish(a, cmd.human ? 'dunk' : null);
        if (opt) this._startFinish(a, opt.kind, hoop); else this._startJumper(a, hoop);
      } else if (a.queuedMove && this.time < a.queuedMove.until && a.moveCd <= 0) {
        // a move pressed during the last one: go straight into it (combos)
        const q = a.queuedMove; a.queuedMove = null;
        this._startMove(a, q.move, { moveX: q.mx, moveZ: q.mz }, hoop);
      }
    }
    // pressed a dribble move while still in one (or right after): remember it for a moment so it chains in
    if (cmd.move && a.hasBall && MOVES[cmd.move] && !MOVES[cmd.move].post && ((a.action?.type === 'move' && a.action.t > 0) || (!a.action && a.moveCd > 0)))
      // waits through the rest of this move and any cooldown, so a slower handler's press still happens (just later)
      a.queuedMove = { move: cmd.move, mx: cmd.moveX, mz: cmd.moveZ, until: this.time + (a.action?.type === 'move' ? Math.max(0, a.action.dur - a.action.t) + a.action.cd * 1.4 : Math.max(0, a.moveCd)) + 0.35 };
    // shoot pressed during a dribble move (a step-back, a cross into a pull-up…): rise up the moment the move lets you
    if (shootPressed && a.hasBall && a.action?.type === 'move' && !MOVES[a.action.move]?.post)
      a.queuedShot = this.time + Math.max(0, a.action.dur - a.action.t) + 0.35;
    if (!a.hasBall || !cmd.shoot) a.queuedShot = 0;
    if (!a.hasBall) a.queuedMove = null;
    // ---- set a screen: V (spin) without the ball — plant your feet and wall off a defender ----
    if (!a.hasBall && cmd.move === 'spin' && !a.action && a.onGround && !a.defending && !(a.stumble > 0)) {
      const st = a.data.attributes?.strength ?? 60;
      a.action = { type: 'screen', t: 0, dur: 1.5, lockFeet: true, power: 0.55 + st * 0.0045 + Math.min(0.25, ((a.data.weightLb || 190) - 190) * 0.002), hit: {} };
      a.vel.x *= 0.2; a.vel.z *= 0.2;
      this.emit('screenSet', { actorId: a.id });
    }
    if (!a.action && a.onGround && cmd.jump) {
      a.vel.y = Math.sqrt(2 * GRAVITY * prof.maxJump);
      a.onGround = false;
      a.jumpedWithBall = a.hasBall;
      // Space with the ball loose nearby (a missed shot / a loose ball): a rebound jump — you go up toward the
      // ball with your hands up (extra reach while you're in the air). Better rebounders reach further.
      const b = this.ball;
      // (not while contesting a shot on its way up — that stays a normal contest / block jump)
      const nearRim = HOOPS.some(h => len2(b.pos.x - h.x, b.pos.z - h.z) < 3.2);
      const reboundPhase = !b.shot ? !b.pass : (b.shot.resolved || (b.vel.y < 0 && nearRim));
      if (!a.hasBall && !b.heldBy && !b.dead && reboundPhase) {
        const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z, d = len2(dx, dz);
        if (d < 3.6 && b.pos.y < 5.5) {
          const rb = Math.max(a.data.attributes.offRebound ?? 60, a.data.attributes.defRebound ?? 60);
          a.reboundUntil = this.time + 1.0;
          a.reboundSkill = rb;
          // lunge toward where the ball is going (not just where it is)
          const lx = b.pos.x + b.vel.x * 0.25 - a.pos.x, lz = b.pos.z + b.vel.z * 0.25 - a.pos.z, ll = len2(lx, lz) || 1;
          const lunge = Math.min(1.8, ll * 1.3);
          a.vel.x = a.vel.x * 0.4 + lx / ll * lunge; a.vel.z = a.vel.z * 0.4 + lz / ll * lunge;
          a.vel.y *= 1.04 + (rb - 60) * 0.0015; // a little more lift for good rebounders
          a.facing = Math.atan2(dx, dz);
          this.emit('reboundJump', { actorId: a.id });
        }
      }
      if (!a.hasBall && !(a.reboundUntil > this.time)) {
        // contest / block jump: straight UP (not a long flight forward), a quicker hop — so you're back down and
        // can guard again sooner. Good shot blockers still get up well.
        a.vel.x *= 0.3; a.vel.z *= 0.3;
        a.vel.y = Math.sqrt(2 * GRAVITY * prof.maxJump * (0.58 + 0.12 * Math.min(1, (a.data.attributes.block ?? 60) / 100)));
        a.contestJump = true;
      }
      a.jumpV0 = a.vel.y;
      this.emit('jump', { actorId: a.id });
    }

    // ---- movement ----
    let mx = cmd.moveX, mz = cmd.moveZ;
    const ml = len2(mx, mz);
    if (ml > 1) { mx /= ml; mz /= ml; }
    const moving = ml > 0.05;
    if (moving && a.ftMode && ml > 0.2) a.ftMode = false;

    a.defending = !!cmd.defend && !a.action && a.onGround && !a.hasBall;
    // no sprint button — but ratings matter: Speed sets how fast you run, Speed With Ball how fast you dribble,
    // Perimeter Defense + Speed how fast you slide in your stance, and Stamina how long you can keep it up
    const at = a.data.attributes || {};
    const hard = moving && len2(a.vel.x, a.vel.z) > RUN_SPEED * 0.75;
    if (hard) a.energy = Math.max(0, a.energy - prof.staminaDrain * 0.6 * dt);          // running hard tires you out
    else a.energy = Math.min(1, a.energy + prof.staminaRegen * dt * (moving ? 0.6 : 1.2)); // walk or stand to get it back
    const tired = a.energy < 0.3 ? 0.78 + a.energy * 0.73 : 1;
    // Speed rating sets how fast you run: ~86% of the base for a 30, ~98% for a 60, ~114% for a 99
    const freeRate = 0.74 + 0.004 * (at.speed ?? 60);
    // with the ball: speed-with-ball AND handles — a shaky dribbler can't run with it (~71% of top speed for a
    // 20/20 handler, ~106% for 99/99), and nobody is faster with the ball than without it
    const rate = a.hasBall ? Math.min(freeRate * 0.98, 0.62 + 0.0032 * (at.speedWithBall ?? 60) + 0.0012 * (at.ballHandle ?? 60))
      : a.defending ? (0.76 + 0.002 * ((at.speed ?? 60) + (at.perimeterDefense ?? 60))) * (a.human ? 1.12 : 1)
      : freeRate;
    // defense: in stance you slide at full speed with your hands out, and a ball handler right in front of
    // you (between him and the rim) is slowed down — better defenders slow him more; dribble moves beat it
    let contain = 1;
    if (a.hasBall && !a.posting) {
      const hp = this.targetHoop(a);
      const hx = hp.x - a.pos.x, hz = hp.z - a.pos.z, hl = len2(hx, hz) || 1;
      for (const o of this.actors) {
        if (o.team === a.team || !o.defending || o.stumble > 0) continue;
        const ox = o.pos.x - a.pos.x, oz = o.pos.z - a.pos.z, d = len2(ox, oz);
        if (d > 1.6 || (ox * hx + oz * hz) / (d * hl || 1) < 0.2) continue; // close and in front
        const edge = ((o.data.attributes.perimeterDefense ?? 60) - (a.data.attributes.ballHandle ?? 60)) / 100;
        // a quicker ball handler gets out of the slowdown more (speed with ball vs the defender's speed) — a real
        // edge, not a free pass: ±20 speed is worth about ±7% of your speed while he's in front of you
        const quick = ((a.data.attributes.speedWithBall ?? 60) - (o.data.attributes.speed ?? 60)) / 100;
        contain = Math.min(contain, Math.max(0.5, Math.min(0.88, 0.64 - edge * 0.3 + quick * 0.35 + (d - 0.9) * 0.12 - (o.human ? 0.08 : 0))));
      }
    }
    a.contained = contain < 1;
    const top = a.held && a.hasBall ? 0.45 : a.posting ? RUN_SPEED * (0.22 + 0.1 * prof.post) * tired
      : RUN_SPEED * rate * tired * contain * (this.time < (a.screenedUntil || 0) ? 0.3 : 1) * (this.time < (a.beatUntil || 0) ? 0.3 : 1);

    if (a.action && (a.action.type === 'layup' || a.action.type === 'dunk' || a.action.type === 'move')) {
      // scripted: take-off velocity (finishes) or the burst of a dribble move
    } else if (a.onGround && !(a.action && a.action.lockFeet)) {
      const tx = mx * top, tz = mz * top;
      const dvx = tx - a.vel.x, dvz = tz - a.vel.z;
      const dv = len2(dvx, dvz);
      const acc = prof.accel * (a.hasBall ? (0.72 + 0.18 * prof.handle + 0.15 * prof.quick) * (a.contained ? 0.7 : 1) : a.defending ? 1.2 : 1); // stance: quicker slides; hands out: handler can't explode
      const maxDv = (moving ? acc : acc * 1.4) * dt;
      const k = dv > maxDv ? maxDv / dv : 1;
      a.vel.x += dvx * k; a.vel.z += dvz * k;
    } else if (a.onGround) {
      // planted for a jumper: bleed off speed quickly
      a.vel.x *= Math.max(0, 1 - 10 * dt); a.vel.z *= Math.max(0, 1 - 10 * dt);
    }

    // backing down: when the defender is on your back, how much ground you gain is a strength contest
    if (a.posting && a.onGround) {
      const hx = hoop.x - a.pos.x, hz = hoop.z - a.pos.z, hl = len2(hx, hz) || 1, ux = hx / hl, uz = hz / hl;
      const o = this.actors.find(x => x.team !== a.team && len2(x.pos.x - a.pos.x, x.pos.z - a.pos.z) < 0.95 &&
        ((x.pos.x - a.pos.x) * ux + (x.pos.z - a.pos.z) * uz) > 0.25);
      const push = a.vel.x * ux + a.vel.z * uz;
      if (o && push > 0) {
        const at = a.data.attributes, od = o.data.attributes;
        const offP = ((a.data.weightLb || 190) / 230) * 0.35 + (at.strength / 100) * 0.45 + a.prof.post * 0.2;
        const defP = ((o.data.weightLb || 190) / 230) * 0.35 + (od.strength / 100) * 0.45 + (od.interiorDefense / 100) * 0.2 + (o.defending ? 0.06 : 0);
        const f = Math.max(0.05, Math.min(1, 0.5 + (offP - defP) * 2.4));
        // a slow grind, one shoulder bump at a time: a much bigger / stronger player gains ~0.7 m a second,
        // an even matchup ~0.25, a small guy on a big defender barely moves him
        const bump = 0.55 + 0.9 * Math.max(0, Math.sin(this.time * 6.5));
        const pace = (0.1 + 0.6 * f * f) * bump;
        const along = Math.min(push, pace);
        a.vel.x += ux * (along - push); a.vel.z += uz * (along - push);
        o.pos.x += ux * along * dt; o.pos.z += uz * along * dt;       // he gets moved back with you
        a.postGain = f;
      }
    }

    // facing
    let wantYaw = a.facing;
    if (a.action && (a.action.type === 'move' || a.action.type === 'pass')) wantYaw = a.facing; // the move script / pass steers
    else if (a.action) wantYaw = Math.atan2(hoop.x - a.pos.x, hoop.z - a.pos.z);
    else if (a.posting) wantYaw = Math.atan2(a.pos.x - hoop.x, a.pos.z - hoop.z); // back to the basket
    else if (cmd.face != null) wantYaw = cmd.face; // shift lock (also while sliding in stance)
    else if (a.defending) wantYaw = a.facing; // stay square and slide
    else if (len2(a.vel.x, a.vel.z) > 0.4) wantYaw = Math.atan2(a.vel.x, a.vel.z);
    let dy = wantYaw - a.facing;
    while (dy > Math.PI) dy -= 2 * Math.PI;
    while (dy < -Math.PI) dy += 2 * Math.PI;
    // shift lock snaps you to the camera direction (fully locked); otherwise turn smoothly
    const locked = cmd.face != null && !a.action && !a.posting;
    a.facing += locked ? dy : dy * Math.min(1, dt * (a.action ? 14 : a.posting ? 8 : 10));

    // integrate
    const hanging = this.time < (a.hangUntil || 0);
    if (hanging) {
      a.vel.x = 0; a.vel.y = 0; a.vel.z = 0;
      // threw it down from way up: come down onto the rim and hang there (hands on the iron, not floating)
      const onRim = Math.max(0, HOOP.rimY + 0.05 - a.prof.reach);
      if (a.pos.y > onRim) a.pos.y += (onRim - a.pos.y) * Math.min(1, dt * 14);
    }
    else if (!a.onGround) { a.vel.y -= GRAVITY * dt; if (a.contestJump) { a.vel.x *= Math.max(0, 1 - 4 * dt); a.vel.z *= Math.max(0, 1 - 4 * dt); } }
    a.pos.x += a.vel.x * dt; a.pos.y += a.vel.y * dt; a.pos.z += a.vel.z * dt;
    if (a.pos.y <= 0 && !a.onGround) {
      a.pos.y = 0; a.vel.y = 0; a.onGround = true; a.landT = this.time; a.contestJump = false;
      this.emit('land', { actorId: a.id });
      // jumped with the ball and came down still holding it (no shot, no pass): traveling
      if (a.jumpedWithBall && a.hasBall && !a.action && this.violations) this.emit('violation', { actorId: a.id, kind: 'travel' });
      a.jumpedWithBall = false;
      if (a.action && a.action.released) a.action = null;
      if (a.action && (a.action.type === 'layup' || a.action.type === 'dunk')) { a.vel.x *= 0.3; a.vel.z *= 0.3; }
    }
    // stay on the floor area (out past the lines is fine, into the stands is not)
    a.pos.x = Math.max(-PLAYER_BOUNDS.halfX, Math.min(PLAYER_BOUNDS.halfX, a.pos.x));
    a.pos.z = Math.max(-PLAYER_BOUNDS.halfZ, Math.min(PLAYER_BOUNDS.halfZ, a.pos.z));
    if (this.halfCourt) a.pos.x = Math.max(0.4, a.pos.x);
    // don't walk through the stanchion padding or the scorer's table
    const PR = 0.3;
    for (const bx of SOLID_BOXES) {
      if (bx.min.y > a.pos.y + 1.8 || bx.max.y < a.pos.y) continue;
      const cx = Math.max(bx.min.x, Math.min(a.pos.x, bx.max.x));
      const cz = Math.max(bx.min.z, Math.min(a.pos.z, bx.max.z));
      const dx = a.pos.x - cx, dz = a.pos.z - cz, dd = Math.hypot(dx, dz);
      if (dd >= PR) continue;
      if (dd > 1e-6) { a.pos.x = cx + dx / dd * PR; a.pos.z = cz + dz / dd * PR; }
      else { // center inside: push out the nearest side
        const opts = [[bx.min.x - PR - a.pos.x, 0], [bx.max.x + PR - a.pos.x, 0], [0, bx.min.z - PR - a.pos.z], [0, bx.max.z + PR - a.pos.z]];
        const [ox, oz] = opts.sort((p, q) => Math.hypot(...p) - Math.hypot(...q))[0];
        a.pos.x += ox; a.pos.z += oz;
      }
    }

    const hs = len2(a.vel.x, a.vel.z);
    a.runPhase += hs * dt * 2.2;

    // ---- action timelines ----
    if (a.action) this._stepAction(a, dt, shootReleased, hoop);

    // ---- dribble ----
    if (a.hasBall && !a.held && (!a.action || a.action.type === 'move')) {
      const prev = a.dribblePhase;
      a.dribblePhase += dt * Math.PI * 2 * (1.45 + 0.6 * a.prof.handle + hs * 0.22); // quicker, tighter pound for good handlers
      // a bounce happens every half cycle when |cos| hits 0
      if (Math.floor((prev + Math.PI / 2) / Math.PI) !== Math.floor((a.dribblePhase + Math.PI / 2) / Math.PI)) this.emit('dribble', { actorId: a.id });
    }
  }

  _startJumper(a, hoop, style = null) {
    const ft = a.ftMode;
    const z = shotZone(a.pos, hoop);
    // hook = a Close Shot (touch around the rim); fadeaway = a Mid-Range shot (or a three if you're out there)
    const kind = ft ? 'ft' : style === 'hook' ? 'close' : style === 'fade' ? (z.type === 'three' ? 'three' : 'mid') : z.type;
    const stepback = !ft && this.time < a.stepbackUntil;
    // the step-back creates space; a hook is shot away from the defender; a fade drifts away
    // a hook and a fade only take a bit of the contest away; how much depends on size/strength (post skill)
    // and on the shot's own rating: Close Shot for hooks, Mid-Range for fades
    const at = a.data.attributes;
    const styleCov = style === 'hook' ? Math.max(0.55, 0.95 - 0.2 * a.prof.post - Math.max(0, at.closeShot - 50) * 0.004)
      : style === 'fade' ? Math.max(0.55, 0.95 - 0.15 * a.prof.post - Math.max(0, at.midRange - 50) * 0.004) : 1;
    const cov = this.coverage(a) * (stepback ? 0.55 : 1) * styleCov;
    const effDist = Math.max(0, z.dist - (a.data.form?.range || 0)); // Deep Range upgrade
    a.action = {
      type: ft ? 'freethrow' : 'jumpshot', t: 0, kind, hoop,
      zone: z, value: ft ? 1 : z.value, effDist, stepback,
      moveSpeed: stepback ? 0 : len2(a.vel.x, a.vel.z),
      coverage: cov,
      meter: meterFor(a.data, kind, effDist, cov),
      jumped: false, released: false, lockFeet: true, style, styleCov: (stepback ? 0.55 : 1) * styleCov,
    };
    this.emit('shotStart', { actorId: a.id, kind });
  }

  _startFinish(a, kind, hoop) {
    const prof = a.prof;
    const speed = len2(a.vel.x, a.vel.z);
    const toX = hoop.x - a.pos.x, toZ = hoop.z - a.pos.z;
    const d = len2(toX, toZ);
    const fx = toX / d, fz = toZ / d;
    a.facing = Math.atan2(fx, fz);
    // where the body ends up at the top of the jump: just in front of the rim
    // layup / dunk package changes the path, the odds and the look
    // dunks: everyone has every dunk — which one comes out is random each time (they all go in just as often)
    let pkg = kind === 'dunk' ? DUNK_PACKAGES[Math.floor(this.rng() * DUNK_PACKAGES.length)] : LAYUP_PACKAGES.find(p => p.id === a.pkgs.layup);
    pkg = pkg || (kind === 'dunk' ? DUNK_PACKAGES[0] : LAYUP_PACKAGES[0]);
    const floater = kind === 'layup' && pkg.id === 'floater' && d > 2.0;
    if (kind === 'layup' && pkg.id === 'floater' && !floater) pkg = LAYUP_PACKAGES[0]; // too close for a floater
    let stopAt = kind === 'dunk' ? 0.55 : pkg.id === 'reverse' ? 0.35 : 0.9;
    if (floater) stopAt = Math.max(1.6, d - 0.7);
    // dunk quality (dunk rating + vertical): great dunkers load up quicker, rise higher over the rim and hang longer
    const at = a.data.attributes || {};
    const dq = kind === 'dunk' ? Math.max(0, Math.min(1, (((speed > 2 ? at.drivingDunk : at.standingDunk) ?? 60) * 0.6 + (at.vertical ?? 60) * 0.4 - 55) / 40)) : 0;
    // dunks start with a gather step on the floor (load up), then explode up
    const gatherT = kind === 'dunk' ? 0.17 - 0.05 * dq : 0;
    const gv = Math.min(speed, 4.2);
    const travel = Math.max(0, d - stopAt - gv * gatherT);
    // every dunk gets the hand over the rim: weak dunkers just barely, great ones rise way above it — and
    // bouncy players get their feet well off the floor even when they're tall enough not to need it
    // (and size: a 7-footer throws it down from higher over the rim than a 6-footer with the same bounce)
    const vert01 = Math.max(0, Math.min(1, ((at.vertical ?? 60) - 40) / 59));
    const tall01 = Math.max(0, Math.min(1, ((a.data.heightIn ?? 76) - 72) / 16));
    let jump = kind === 'dunk'
      ? Math.max(0.3, HOOP.rimY + 0.05 + 0.8 * dq + 0.3 * tall01 - prof.reach, 0.25 + 0.95 * Math.pow(vert01, 1.3) * (0.5 + 0.5 * dq))
      : floater ? Math.min(prof.maxJump * 0.6, 0.35) : Math.min(prof.maxJump * 0.8, 0.6);
    const vy = Math.sqrt(2 * GRAVITY * jump);
    const tApex = vy / GRAVITY;
    const launchV = { x: fx * travel / tApex, y: vy, z: fz * travel / tApex };
    if (gatherT > 0) { a.vel.x = fx * gv; a.vel.z = fz * gv; a.vel.y = 0; }
    else { a.vel.x = launchV.x; a.vel.z = launchV.z; a.vel.y = vy; }
    if (pkg.id === 'euro') { // euro step: swing out to the side away from the nearest defender
      const o = this.actors.find(x => x.team !== a.team);
      const sx = -fz, sz = fx;
      const side = o ? (((o.pos.x - a.pos.x) * sx + (o.pos.z - a.pos.z) * sz) > 0 ? -1 : 1) : 1;
      a.vel.x += sx * side * 0.5 / tApex; a.vel.z += sz * side * 0.5 / tApex;
    }
    a.onGround = gatherT > 0;
    a.ftMode = false;
    // dunks: the open chance now; the contest is judged at the rim when he throws it down (_dunkContest)
    const cov = kind === 'dunk' ? 0 : this.coverage(a) * (pkg.coverMult ?? 1);
    const chance = Math.max(0.05, Math.min(kind === 'dunk' ? 0.98 : 0.97, baseChance(a.data, floater ? 'close' : kind, d, speed, cov) + (kind === 'dunk' ? 0 : pkg.chance || 0)));
    a.action = { type: kind, t: 0, tApex: floater ? tApex * 0.85 : tApex, hoop, kind, released: false, value: 2, chance, moveSpeed: speed, startBall: { ...this.ball.pos }, pkg: pkg.id, pkgName: pkg.name, floater, blockMult: pkg.blockMult ?? 1, startHand: a.dribbleHand,
      dq, gatherT, launchV, launched: gatherT <= 0, hx: hoop.x, hz: hoop.z };
    this.emit('finishStart', { actorId: a.id, kind, pkg: pkg.id });
  }

  _stepAction(a, dt, shootReleased, hoop) {
    const act = a.action;
    act.t += dt;
    if (act.type === 'pass' || act.type === 'pumpfake' || act.type === 'screen') { if (act.t >= act.dur) a.action = null; return; }
    if (act.type === 'move') {
      const k = Math.min(1, act.t / act.dur);
      let sp = act.speed * (k < 0.75 ? 1 : 0.65), bx = act.bx, bz = act.bz;
      switch (act.move) {
        case 'cross': // plant, snap the ball across low, explode the other way
          sp = k < 0.25 ? act.speed * 0.35 : act.speed * (k < 0.8 ? 1.1 : 0.7); break;
        case 'btl':   // shorter, controlled: protects the ball, small lateral shift
          sp = act.speed * (0.55 + 0.35 * Math.sin(k * Math.PI)); break;
        case 'btb':   // ball wraps behind, a smooth change of direction
          sp = act.speed * (0.7 + 0.4 * Math.sin(k * Math.PI)); break;
        case 'hesi':  // freeze (sell the stop), then explode forward
          sp = k < 0.45 ? act.speed * 0.1 : act.speed * 1.2; break;
        case 'stepback': // push off backwards, then settle for the jumper
          sp = k < 0.55 ? act.speed * 1.05 : act.speed * 0.12; break;
        case 'euro': { // step 1: sell one side; step 2: long lateral step the other way, gathering to the rim
          const ang = (k < 0.42 ? 0.85 : -0.95) * act.euroSide;
          const c = Math.cos(ang), sn = Math.sin(ang);
          bx = act.bx * c - act.bz * sn; bz = act.bx * sn + act.bz * c;
          sp = act.speed * (k < 0.42 ? 0.75 : k < 0.9 ? 1.15 : 0.7);
          if (!act.sold && k >= 0.45) { act.sold = true; this._euroCheck(a, act); }
          break;
        }
        case 'dropstep': { // pivot off the defender's hip and take a big step to the rim
          sp = k < 0.25 ? act.speed * 0.5 : act.speed * (k < 0.85 ? 1.15 : 0.6);
          const hy = Math.atan2(hoop.x - a.pos.x, hoop.z - a.pos.z);
          let d2 = hy - act.startFacing; while (d2 > Math.PI) d2 -= 2 * Math.PI; while (d2 < -Math.PI) d2 += 2 * Math.PI;
          a.facing = act.startFacing + d2 * Math.min(1, k / 0.4);
          break;
        }
        case 'postspin': { // spin off the defender toward the middle, ending square to the rim
          sp = act.speed * (0.5 + 0.6 * Math.sin(k * Math.PI));
          a.facing = act.startFacing + act.spinDir * Math.PI * (k * k * (3 - 2 * k));
          break;
        }
        case 'shimmy': { // shoulder/ball fake: no movement — the defender may bite and leave his feet
          sp = 0;
          if (!act.bit && k >= 0.5) { act.bit = true; this._postFake(a); }
          break;
        }
        case 'dspin': { // spin dribble: same curl around the defender, a touch quicker, ball bouncing all the way
          const ang = act.spinDir * (Math.PI / 2) * (k * k * (3 - 2 * k));
          const c = Math.cos(ang), s = Math.sin(ang);
          bx = act.bx * c - act.bz * s; bz = act.bx * s + act.bz * c;
          sp = act.speed * (0.7 + 0.45 * Math.sin(k * Math.PI));
          break;
        }
        case 'spin': { // reverse pivot: the path curls 90° around the defender while the body turns 360°
          const ang = act.spinDir * (Math.PI / 2) * (k * k * (3 - 2 * k));
          const c = Math.cos(ang), s = Math.sin(ang);
          bx = act.bx * c - act.bz * s; bz = act.bx * s + act.bz * c;
          sp = act.speed * (0.6 + 0.5 * Math.sin(k * Math.PI));
          break;
        }
      }
      a.vel.x = bx * sp; a.vel.z = bz * sp;
      // 1v1: a move never carries you over a line (walking out yourself still counts)
      if (this.halfCourt) {
        const nx = a.pos.x + a.vel.x * 0.15, nz = a.pos.z + a.vel.z * 0.15;
        if (nx > COURT.halfL - 0.45 && a.vel.x > 0) a.vel.x = 0;
        if (nx < 0.45 && a.vel.x < 0) a.vel.x = 0;
        if (Math.abs(nz) > COURT.halfW - 0.45 && a.vel.z * nz > 0) a.vel.z = 0;
      }
      // post moves stop at the rim instead of running under it
      if (MOVES[act.move].post && len2(hoop.x - a.pos.x, hoop.z - a.pos.z) < 1.1) { a.vel.x *= 0.2; a.vel.z *= 0.2; }
      if (act.move === 'spin' || act.move === 'dspin') a.facing = act.startFacing + act.spinDir * Math.PI * 2 * (k * k * (3 - 2 * k));
      if (act.move === 'stepback') a.facing = Math.atan2(hoop.x - a.pos.x, hoop.z - a.pos.z);
      if (!act.switched && k >= 0.5 && MOVES[act.move].switchHand) { a.dribbleHand *= -1; act.switched = true; }
      // combo: the next move is already pressed — cut this one's follow-through and flow straight into it
      // weak handlers have to finish more of each move before the next one can start
      const sk = act.skill ?? 0.5;
      const comboNow = !MOVES[act.move].post && (
        (sk >= 0.3 && k >= 0.62 + 0.26 * (1 - sk) && a.queuedMove && this.time < a.queuedMove.until && act.move !== 'stepback' && act.move !== 'spin' && act.move !== 'euro') ||
        (a.queuedShot && this.time < a.queuedShot && k >= (act.move === 'stepback' ? 0.68 : 0.55) + 0.2 * (1 - sk)));
      if (k >= 1 || comboNow) {
        // hand the ball back to the normal dribble without a pop: start the next bounce from where the move left it
        if (a.hasBall && !MOVES[act.move].post) {
          const endY = this._moveBallPos(a, act).y, sl = 1 - (a.prof.handle ?? 0.5), handY = a.prof.heightM * (0.45 + sl * 0.1);
          a.dribblePhase = Math.acos(Math.max(0, Math.min(1, (endY - BALL.r) / (handY - BALL.r))));
        }
        a.action = null; a.lastMoveEnd = this.time;
        // the euro and the spin move (V) are gathers: the dribble is over — next is the finish (E dunk / layup / jumper,
        // G layup) or a pass. (The spin dribble on T keeps the dribble alive.)
        if ((act.move === 'euro' || act.move === 'spin') && a.hasBall) { a.held = true; a.heldSpot = { x: a.pos.x, z: a.pos.z }; a.euroUntil = this.time + 0.75; a.queuedMove = null; }
        // cooldown: two moves flow straight into each other; past that, chaining gets slower (no spamming) —
        // better handlers recover sooner
        // free combos: an elite handler strings 3 moves together, an average one 2, a weak one just 1
        // handlers who can combo flow straight into the next move (no pause); a weak handler can't combo —
        // he has to gather the dribble before he can try another move
        a.moveCd = (act.skill ?? 0.5) >= 0.3 ? 0 : act.cd;
        a.chainUntil = this.time + Math.max(a.moveCd, 0.1) + 0.45;
        if (act.move === 'stepback') a.stepbackUntil = this.time + 0.9;
      }
      return;
    }
    if (act.type === 'jumpshot' || act.type === 'freethrow') {
      const m = act.meter;
      act.fill = act.t / m.duration;
      // gather, then rise (free throws barely leave the floor)
      if (!act.jumped && act.t > 0.08) {
        const h = act.type === 'freethrow' ? 0.05 : Math.min(a.prof.maxJump * 0.45, 0.4);
        a.vel.y = Math.sqrt(2 * GRAVITY * h); a.onGround = false; act.jumped = true;
        if (act.style === 'fade') { const hx = act.hoop.x - a.pos.x, hz = act.hoop.z - a.pos.z, hl = len2(hx, hz) || 1; const fs = 1.2 + 0.6 * a.prof.post; a.vel.x = -hx / hl * fs; a.vel.z = -hz / hl * fs; }
      }
      // a quick tap (let go before you leave the floor) is a pump fake: you pick up your dribble
      if (!act.released && shootReleased && !act.jumped && act.kind !== 'ft') { this._pumpFake(a); return; }
      if (!act.released && (shootReleased || act.fill >= 1.25)) this._releaseJumper(a, act.fill);
      if (act.released && a.onGround && act.t > 0.3) a.action = null;
    } else {
      // dunk gather step: stay on the floor, then explode up
      if (!act.launched) {
        if (act.t < act.gatherT) return;
        a.vel = { ...act.launchV }; a.onGround = false; act.launched = true;
        this.emit('takeoff', { actorId: a.id, dq: act.dq });
      }
      // layup / dunk: release at the top of the jump
      if (!act.released && act.t - (act.gatherT || 0) >= act.tApex) this._releaseFinish(a);
      if (act.t > 2.5) a.action = null; // safety
    }
  }

  _releaseJumper(a, fill) {
    const act = a.action;
    const timing = gradeTiming(act.meter, fill);
    // a defender who closes out (or jumps) during your shot still counts: use the worse of start and release
    if (act.kind !== 'ft') act.coverage = Math.max(act.coverage, Math.min(1, this.coverage(a) * (act.styleCov ?? 1)));
    let base = baseChance(a.data, act.kind, act.effDist, act.moveSpeed, act.coverage) - (act.stepback ? 0.03 : 0);
    if (act.kind !== 'ft') base *= 0.88 + 0.12 * Math.min(1, (a.energy ?? 1) / 0.5); // gassed = shorter jumper
    if (act.style === 'hook') base -= Math.max(0, act.zone.dist - 2.5) * 0.05;  // hooks lose touch from further out
    if (act.style === 'fade') base -= 0.04; // falling away is harder than a set jumper
    const chance = finalChance(base, timing, act.effDist, act.coverage, a.data);
    const make = this.rng() < chance;
    const from = this._handPos(a);
    const to = aimPoint(act.hoop, from, make, 1 - (timing.mult ?? 1), this.rng);
    const vel = solveLaunch(from, to, arcFor(act.zone.dist, act.kind));
    this._launch(a, from, vel, { kind: act.kind, value: act.value, hoopSide: act.hoop.side, green: timing.green, dist: act.zone?.dist, willMake: make });
    act.released = true; act.lockFeet = false;
    if (act.kind !== 'ft') this._checkBlock(a, from, act.hoop, (a.data.form?.blockMult ?? 1) * (act.style === 'hook' ? 0.5 : act.style === 'fade' ? 0.6 : 1));
    const s = a.stats;
    if (act.kind === 'ft') s.fta++; else { s.fga++; if (act.value === 3) s.tpa++; }
    if (timing.green) s.greens++;
    this.emit('shot', { actorId: a.id, stepback: act.stepback, kind: act.kind, value: act.value, grade: timing.grade, green: timing.green, dark: !!timing.dark, chance, fill, target: act.meter.target, coverage: act.coverage, coverageLabel: coverageLabel(act.coverage), dist: act.zone.dist });
  }

  /**
   * How well the defense contests a dunk at the moment it goes down: 0 = nobody there … 1 = a great rim
   * protector right there at the top of his jump. Timing matters most: meeting him at the rim at your peak is
   * a big contest, jumping too early / too late much less, standing there with your hands up a little, a
   * defender a step away barely at all. Great dunkers power through some of it.
   */
  _dunkContest(a) {
    let c = 0;
    for (const o of this.actors) {
      if (o.team === a.team || o.stumble > 0) continue;
      const dd = Math.hypot(o.pos.x - a.pos.x, o.pos.z - a.pos.z);
      const close = Math.max(0, Math.min(1, 1 - (dd - 0.45) / 1.5));
      if (close <= 0) continue;
      let timing;
      if (!o.onGround) {
        // in the air: best right at the top of his jump (vertical speed ~0), worse rising or coming down
        const v0 = o.jumpV0 || Math.sqrt(2 * GRAVITY * Math.max(0.2, o.prof.maxJump));
        const peak = 1 - Math.min(1, Math.abs(o.vel.y) / v0);
        const handsUp = (o.pos.y + o.prof.reach) >= HOOP.rimY - 0.1 ? 1 : 0.7; // can he even get up there?
        timing = (0.45 + 0.55 * peak * peak) * handsUp;
      } else timing = o.defending ? 0.3 : 0.15;                              // hands up on the floor / just standing there
      const at = o.data.attributes || {};
      const q = Math.max(0, Math.min(1, (((at.interiorDefense ?? 60) + (at.block ?? 60)) / 2 - 35) / 60));
      // size matters at the rim: a bigger dunker goes up over a smaller defender; a small one gets swallowed
      const hd = Math.max(-1, Math.min(1, ((a.data.heightIn ?? 76) - (o.data.heightIn ?? 76)) / 10));
      c = Math.max(c, close * timing * (0.55 + 0.45 * q) * (1 - 0.35 * hd));
    }
    // great dunkers power through: a contest hurts a top dunker about half as much as a weak one
    return Math.min(1, c * (1.15 - 0.65 * (a.action?.dq || 0)));
  }

  /** 1 when a person (not the CPU) meets this finish at the top of a well-timed jump right there, else 0. */
  _timedByPerson(a) {
    for (const o of this.actors) {
      if (o.team === a.team || !o.human || o.onGround) continue;
      const pk = 1 - Math.min(1, Math.abs(o.vel.y) / (o.jumpV0 || 4));
      if (pk > 0.7 && Math.hypot(o.pos.x - a.pos.x, o.pos.z - a.pos.z) < 1.3) return 1;
    }
    return 0;
  }

  _releaseFinish(a) {
    const act = a.action;
    if (act.type === 'dunk') {
      // perfect contest ≈ cuts the chance to about a quarter · hands up on the floor ≈ -10% · a step away ≈ a few %
      const contest = Math.min(1, this._dunkContest(a) + this._timedByPerson(a) * 0.35);
      act.contest = contest;
      act.chance = Math.max(0.05, act.chance * (1 - 0.78 * contest));
    } else if (act.type === 'layup') {
      // a defender who meets the layup at the rim with a well-timed jump makes it much harder (on top of
      // the contest when the drive started); good finishers handle it better
      const contest = Math.min(1, this._dunkContest(a) + this._timedByPerson(a) * 0.5);
      const fin = Math.max(0, Math.min(1, ((len2(a.vel.x, a.vel.z) > 2 ? a.data.attributes.drivingLayup : a.data.attributes.closeShot) ?? 60) / 100));
      act.contest = contest;
      act.chance = Math.max(0.05, act.chance * (1 - (0.95 - 0.35 * fin) * contest));
    }
    const make = this.rng() < act.chance;
    const h = act.hoop;
    const from = this._handPos(a);
    let vel;
    if (act.type === 'dunk') {
      // ball is already over the rim: push it down through (or off the front rim on a miss)
      if (make) {
        // start it just over the middle of the rim and throw it straight down (never off the iron)
        const ox = from.x - h.x, oz = from.z - h.z, ol = Math.hypot(ox, oz) || 1, r0 = Math.min(ol, 0.06);
        from.x = h.x + ox / ol * r0; from.z = h.z + oz / ol * r0; from.y = Math.max(from.y, HOOP.rimY + 0.22);
        vel = { x: -ox / ol * r0 * 4, y: -5.5, z: -oz / ol * r0 * 4 };
      }
      else {
        // missed: it clanks off the back of the rim and kicks back out toward the dunker (not a roll-in)
        const ox = from.x - h.x, oz = from.z - h.z, ol = Math.hypot(ox, oz) || 1, sd = (this.rng() - 0.5) * 0.8;
        // start it just outside the front of the rim (the hand is over the hoop; from there it'd drop in)
        from.x = h.x + ox / ol * (HOOP.rimR + BALL.r + 0.06); from.z = h.z + oz / ol * (HOOP.rimR + BALL.r + 0.06); from.y = Math.max(from.y, HOOP.rimY + 0.12);
        vel = { x: (ox / ol) * 2.6 - (oz / ol) * sd, y: 2.4, z: (oz / ol) * 2.6 + (ox / ol) * sd };
      }
      this.emit('dunk', { actorId: a.id, make });
    } else {
      const to = aimPoint(h, from, make, 0, this.rng);
      vel = solveApex(from, to, HOOP.rimY + (act.floater ? 1.1 : 0.5)); // soft kiss over the front rim (floaters arc high)
    }
    this._launch(a, from, vel, { kind: act.type, value: 2, hoopSide: h.side, green: false, pkg: act.pkg, willMake: make });
    act.released = true; act.relT = act.t;
    a.stats.fga++;
    this._checkBlock(a, from, h, (act.type === 'dunk' ? 0.55 * (1.25 - 0.5 * (act.dq || 0)) : 0.9) * act.blockMult);
    const stillMine = this.ball.shot && this.ball.shot.by === a.id;
    if (act.type === 'dunk' && make && stillMine) {
      // hang on the rim for a beat (longer for great dunkers), then drop
      act.hang = 0.16 + 0.42 * (act.dq || 0);
      a.hangUntil = this.time + act.hang;
      a.vel = { x: 0, y: 0, z: 0 };
      // POSTER: a defender right there trying to stop it gets put on a poster (and on the floor)
      let victim = null, vd = 1.35;
      for (const o of this.actors) {
        if (o.team === a.team || o.stumble > 0) continue;
        const dx = o.pos.x - a.pos.x, dz = o.pos.z - a.pos.z, dd = Math.hypot(dx, dz);
        const contesting = !o.onGround || o.defending || dd < 0.9;
        if (dd < vd && contesting) { vd = dd; victim = o; }
      }
      // a great dunker puts anyone on a poster; a weak one only gets it over a strong, bouncy big now and then
      const va = victim?.data.attributes || {};
      const posterChance = victim ? Math.max(0.1, Math.min(0.97, 0.3 + 0.65 * (act.dq || 0) - ((va.strength ?? 60) + (va.vertical ?? 60) - 120) / 220)) : 0;
      if (victim && this.rng() < posterChance) {
        const dx = victim.pos.x - h.x, dz = victim.pos.z - h.z, dl = Math.hypot(dx, dz) || 1;
        victim.stumble = 0.9 + 0.7 * (act.dq || 0);
        victim.posterUntil = this.time + victim.stumble;
        victim.vel.x = dx / dl * 2.6; victim.vel.z = dz / dl * 2.6;
        a.stats.posters = (a.stats.posters || 0) + 1;
        this.emit('poster', { actorId: a.id, victim: victim.id, dq: act.dq });
      }
    }
    this.emit('shot', { actorId: a.id, kind: act.type, value: 2, grade: act.pkgName || (act.type === 'dunk' ? 'Dunk' : 'Layup'), pkg: act.pkg, green: false, chance: act.chance });
  }

  _launch(a, from, vel, shot) {
    const b = this.ball;
    b.heldBy = null; a.hasBall = false;
    b.pos = { ...from };
    b.vel = { ...vel };
    b.spin = { x: 0, y: 0, z: 0 };
    // backspin around the axis perpendicular to the flight
    const h = Math.hypot(vel.x, vel.z) || 1;
    b.spin.x = -(vel.z / h) * 18; b.spin.z = (vel.x / h) * 18;
    b.shot = { by: a.id, team: a.team, ...shot, resolved: false, made: false, t0: this.time,
      assistBy: a.assistFrom && this.time < (a.assistUntil || 0) ? a.assistFrom : null };
    a.assistFrom = null; a.held = false; b.pass = null;
    b.lastTouchTeam = a.team;
    b.noPickupUntil = this.time + 0.45;
  }

  _giveBall(a) {
    const b = this.ball;
    if (b.heldBy && b.heldBy !== a.id) { const o = this.actorById(b.heldBy); if (o) { o.hasBall = false; o.held = false; } }
    b.heldBy = a.id; a.hasBall = true; b.lastTouchTeam = a.team; a.held = false;
    b.vel = v3(); b.noPickupUntil = this.time + 0.2; b.pass = null;
    b.pos = this._heldBallPos(a);
  }

  /** Where the hands are holding the ball for a shot (above the head, slightly forward). */
  _handPos(a) {
    const H = a.prof.heightM;
    const fx = Math.sin(a.facing), fz = Math.cos(a.facing);
    const act = a.action;
    if (act && (act.type === 'dunk' || act.type === 'layup')) {
      const up = a.prof.reach - 0.05;
      const fwd = act.type === 'dunk' ? 0.45 : 0.3;
      return { x: a.pos.x + fx * fwd, y: a.pos.y + up, z: a.pos.z + fz * fwd };
    }
    const q = formQuality(a.data, act?.kind);
    const fwd = 0.27 - 0.11 * q, side = (a.data.hand === 'Left' ? -1 : 1) * 0.07 * q; // over the shooting eye
    const rx = -Math.cos(a.facing), rz = Math.sin(a.facing);                           // character's right
    return { x: a.pos.x + fx * fwd + rx * side, y: a.pos.y + H * (0.98 + 0.12 * q) + (a.data.form?.releaseLift || 0), z: a.pos.z + fz * fwd + rz * side };
  }

  _heldBallPos(a) {
    const act = a.action;
    if (act && !act.released) {
      if (act.type === 'jumpshot' || act.type === 'freethrow') {
        // gather from the hip up to the set point over ~0.15s
        const k = Math.min(1, act.t / 0.1);
        const set = this._handPos(a), hip = this._dribblePos(a, 0);
        return { x: hip.x + (set.x - hip.x) * k, y: hip.y + (set.y - hip.y) * k, z: hip.z + (set.z - hip.z) * k };
      }
      if (act.type === 'move') return this._moveBallPos(a, act);
      if (act.type === 'pumpfake') { const H = a.prof.heightM, k = Math.sin(Math.min(1, act.t / act.dur) * Math.PI); return { x: a.pos.x + Math.sin(a.facing) * 0.25, y: a.pos.y + H * (0.68 + 0.22 * k), z: a.pos.z + Math.cos(a.facing) * 0.25 }; }
      // layup/dunk: carry from chest to full extension (packages take their own route)
      const k = Math.max(0, Math.min(1, (act.t - (act.gatherT || 0)) / act.tApex));
      const ext = this._handPos(a);
      const H = a.prof.heightM, fx = Math.sin(a.facing), fz = Math.cos(a.facing);
      const chest = { x: a.pos.x + fx * 0.3, y: a.pos.y + H * 0.7, z: a.pos.z + fz * 0.3 };
      const lin = { x: chest.x + (ext.x - chest.x) * k, y: chest.y + (ext.y - chest.y) * k, z: chest.z + (ext.z - chest.z) * k };
      const sh = { x: a.pos.x, y: a.pos.y + H * 0.8, z: a.pos.z };
      const arm = H * 0.36;
      const around = (phi) => ({ x: sh.x + fx * Math.sin(phi) * arm, y: sh.y + Math.cos(phi) * arm, z: sh.z + fz * Math.sin(phi) * arm });
      const blend = (p, q, t) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, z: p.z + (q.z - p.z) * t });
      const tail = Math.max(0, (k - 0.82) / 0.18); // last bit always lands on the release point
      if (act.pkg === 'windmill') return blend(around(Math.PI * 0.8 + (Math.PI * 1.3 + 0.35) * Math.min(1, k / 0.82)), ext, tail);
      if (act.pkg === 'tomahawk') { const phi = k < 0.6 ? 0.5 - 1.3 * (k / 0.6) : -0.8 + 1.2 * ((k - 0.6) / 0.4); return blend(around(phi), ext, tail); }
      if ((act.pkg === 'twohand' || !act.pkg) && act.type === 'dunk' && (act.dq || 0) > 0.25) {
        const cock = Math.sin(Math.max(0, Math.min(1, (k - 0.35) / 0.55)) * Math.PI) * (act.dq || 0);
        return { x: lin.x - fx * cock * 0.42, y: lin.y + cock * 0.22, z: lin.z - fz * cock * 0.42 };
      }
      if (act.pkg === 'btl') {
        // between the legs: the off-side leg kicks up; the strong hand feeds it down between the legs, under that
        // thigh, the other hand takes it out the far side and both hands bring it up to throw it down
        const rx = -Math.cos(a.facing), rz = Math.sin(a.facing);                 // character's right
        const shS = a.data.hand === 'Left' ? -1 : 1, offS = -shS;
        const P = (side, fwd, y) => ({ x: a.pos.x + fx * fwd + rx * side, y: a.pos.y + y, z: a.pos.z + fz * fwd + rz * side });
        const keys = [
          [0.0, P(0, 0.3, H * 0.7)],                    // chest, both hands
          [0.16, P(shS * 0.06, H * 0.2, H * 0.44)],     // strong hand takes it down in front, between the legs
          [0.38, P(offS * 0.1, H * 0.08, H * 0.3)],     // under the raised thigh
          [0.54, P(offS * 0.3, H * 0.06, H * 0.4)],     // out the far side into the other hand
          [0.68, P(offS * 0.22, H * 0.15, H * 0.62)],   // that hand brings it up the side
          [0.88, ext],                                  // up over the rim
        ];
        if (k >= 0.88) return ext;
        let i = 0; while (i < keys.length - 2 && k > keys[i + 1][0]) i++;
        const [k0, p0] = keys[i], [k1, p1] = keys[i + 1], u = (k - k0) / (k1 - k0), e = u * u * (3 - 2 * u);
        return blend(p0, p1, e);
      }
      return lin;
    }
    if (a.held) { const H = a.prof.heightM; return { x: a.pos.x + Math.sin(a.facing) * 0.28, y: a.pos.y + H * 0.66, z: a.pos.z + Math.cos(a.facing) * 0.28 }; }
    return this._dribblePos(a, a.dribblePhase);
  }

  /** Ball route during a dribble move: across the body, between the legs, behind the back... */
  _moveBallPos(a, act) {
    const H = a.prof.heightM, k = Math.min(1, act.t / act.dur);
    const fx = Math.sin(a.facing), fz = Math.cos(a.facing), rx = -Math.cos(a.facing), rz = Math.sin(a.facing);
    const M = MOVES[act.move];
    const s0 = act.startHand, s1 = M.switchHand ? -s0 : s0;
    const e = k * k * (3 - 2 * k);
    const sl = act.sloppy ?? 0.5; // weak handlers: wider, higher, further from the body
    let side = s0 + (s1 - s0) * e, fwd = 0.3 + sl * 0.08;
    let y = BALL.r + (H * (0.36 + sl * 0.08) - BALL.r) * Math.abs(Math.cos(k * Math.PI)); // one low bounce mid-move
    if (act.move === 'cross') {
      // a real crossover: sell it on the ball side (ball pushed out wide in the hand), then POUND it low across
      // the body in a V — one hard bounce between the feet — up into the other hand. Elite handlers: lower, tighter, quicker.
      const hy = H * (0.33 + sl * 0.12), out = 0.16 * (1 - sl * 0.6);
      if (k < 0.3) { const u = k / 0.3; side = s0 * (1 + out * Math.sin(u * Math.PI / 2)); y = hy + H * 0.03 * Math.sin(u * Math.PI); fwd = 0.24; }
      else if (k < 0.48) { const u = (k - 0.3) / 0.18; side = s0 * (1 + out) * (1 - u); y = hy + (BALL.r - hy) * u * u; fwd = 0.24 + 0.14 * u; }
      else if (k < 0.66) { const u = (k - 0.48) / 0.18; side = s1 * u; y = BALL.r + (hy - BALL.r) * (1 - (1 - u) * (1 - u)); fwd = 0.38 - 0.1 * u; }
      else { side = s1; y = hy; fwd = 0.28; }
    }
    if (act.move === 'btl') { fwd = 0.05 + 0.25 * Math.abs(1 - 2 * k); y = BALL.r + (H * 0.38 - BALL.r) * Math.abs(Math.cos(k * Math.PI)); }
    if (act.move === 'btb') { fwd = 0.3 - 0.62 * Math.sin(k * Math.PI); }
    if (act.move === 'spin' || act.move === 'postspin') { side = s0; fwd = 0.18; y = H * 0.42; }
    // spin dribble: pound it on the way in, carry it round with the body, one more bounce into the other hand
    if (act.move === 'dspin') { side = s0 + (s1 - s0) * smoothK(0.35, 0.8, k); fwd = 0.16 + 0.06 * Math.sin(k * Math.PI); y = BALL.r + (H * 0.4 - BALL.r) * Math.abs(Math.cos(k * Math.PI * 2)); }
    if (act.move === 'dropstep') { side = s0 * 0.6; fwd = 0.2; y = k < 0.3 ? H * 0.55 : BALL.r + (H * 0.45 - BALL.r) * Math.abs(Math.cos((k - 0.3) / 0.7 * Math.PI)); }
    if (act.move === 'euro') { side = (k < 0.42 ? 1 : -1) * act.euroSide * 0.6; fwd = 0.28; y = H * 0.62; }
    if (act.move === 'shimmy') { side = 0.2 * s0; fwd = 0.25; y = H * (0.62 + 0.18 * Math.sin(k * Math.PI)); }
    if (act.move === 'hesi') { y = k < 0.45 ? H * 0.47 : BALL.r + (H * 0.45 - BALL.r) * Math.abs(Math.cos((k - 0.45) / 0.55 * Math.PI)); }
    const w = 0.32 + sl * 0.1;
    return { x: a.pos.x + fx * fwd + rx * side * w, y, z: a.pos.z + fz * fwd + rz * side * w };
  }

  /** Start a dribble move: a burst in a direction, maybe a hand switch, maybe broken ankles. */
  _startMove(a, type, cmd, hoop) {
    const M = MOVES[type];
    const at = a.data.attributes;
    const fx = Math.sin(a.facing), fz = Math.cos(a.facing), rx = -Math.cos(a.facing), rz = Math.sin(a.facing);
    let dx = cmd.moveX, dz = cmd.moveZ, dl = len2(dx, dz);
    if (dl < 0.2) { dx = fx; dz = fz; dl = 1; }
    dx /= dl; dz /= dl;
    let bx = dx, bz = dz;
    // crossovers / between the legs push hard to the side to create space (behind the back a bit less)
    // combo fatigue: every move chained onto the last is a bit slower, tighter and creates less space —
    // an elite handler fades slowly (still sharp ~7 moves in), an average one fades fast
    const chainPeek = this.time < a.chainUntil ? a.chain + 1 : 0, hh = a.prof.handle;
    const fade = Math.min(0.6, chainPeek * (0.03 + 0.12 * (1 - hh)));
    if (M.switchHand) {
      const s = -a.dribbleHand, lat = (type === 'cross' ? 1.15 : type === 'btl' ? 1.05 : 0.85) * (0.7 + 0.4 * hh) * (1 - 0.6 * fade);
      bx = dx * 0.5 + rx * s * lat; bz = dz * 0.5 + rz * s * lat;
    }
    if (type === 'stepback') { const hx = hoop.x - a.pos.x, hz = hoop.z - a.pos.z, hl = len2(hx, hz) || 1; bx = -hx / hl; bz = -hz / hl; }
    if (type === 'euro') { // based on the drive direction (or straight at the rim)
      const hx = hoop.x - a.pos.x, hz = hoop.z - a.pos.z, hl = len2(hx, hz) || 1;
      if (dl < 0.2 || cmd.moveX * hx + cmd.moveZ * hz < 0) { bx = hx / hl; bz = hz / hl; } else { bx = dx; bz = dz; }
    }
    if (M.post) {
      // toward the rim, around whichever side the defender isn't on (drop step: one side, spin: the other)
      const hx = hoop.x - a.pos.x, hz = hoop.z - a.pos.z, hl = len2(hx, hz) || 1, ux = hx / hl, uz = hz / hl;
      const o = this.actors.find(x => x.team !== a.team);
      const side = o ? Math.sign(ux * (o.pos.z - a.pos.z) - uz * (o.pos.x - a.pos.x)) || 1 : 1;
      const ang = (type === 'postspin' ? 1 : -1) * side * 0.65;
      bx = ux * Math.cos(ang) - uz * Math.sin(ang); bz = ux * Math.sin(ang) + uz * Math.cos(ang);
    }
    const bl = len2(bx, bz) || 1; bx /= bl; bz /= bl;
    const chain = this.time < a.chainUntil ? a.chain + 1 : 0;
    a.chain = chain;
    // dribble moves run on handles; post moves on strength + size, cleaned up by good handles;
    // the euro on handles + finishing touch + quickness
    const lay = Math.max(0, Math.min(1, ((at.drivingLayup ?? 60) - 35) / 60));
    const h = M.post ? Math.min(1, a.prof.post * 0.65 + a.prof.handle * 0.35)
      : type === 'euro' ? Math.min(1, a.prof.handle * 0.45 + lay * 0.35 + a.prof.quick * 0.2) : a.prof.handle, q = a.prof.quick;
    const speed = M.post
      ? (2.4 + at.strength * 0.014 + at.acceleration * 0.006) * M.burst * (0.8 + 0.35 * h)
      : (2.9 + at.speedWithBall * 0.018 + at.acceleration * 0.012) * M.burst * (0.82 + 0.28 * h + 0.08 * q) * (1 - 0.7 * fade);
    const dur = M.dur * (1.28 - 0.48 * h) * (1 + 0.9 * fade);
    const cd = Math.min(1.4, M.cd * (1.45 - 0.8 * h));
    a.action = { type: 'move', move: type, t: 0, dur, bx, bz, speed, cd, sloppy: 1 - h, skill: h, euroSide: a.dribbleHand > 0 ? 1 : -1, startFacing: a.facing, startHand: a.dribbleHand, spinDir: a.dribbleHand > 0 ? -1 : 1, switched: false, released: false };
    a.energy = Math.max(0, a.energy - 0.035);
    this.emit('dribbleMove', { actorId: a.id, move: type, chain });
    // a good move gets the defender leaning the wrong way for a beat (handles vs perimeter D): he slides slower and
    // contests weaker while he recovers — that's the space a crossover creates. (A real ankle-break is below.)
    if (!M.post) for (const o of this.actors) {
      if (o.team === a.team || o.stumble > 0) continue;
      const d = len2(o.pos.x - a.pos.x, o.pos.z - a.pos.z); if (d > 2.4) continue;
      const pd = o.data.attributes.perimeterDefense ?? 60;
      const lateral = type === 'cross' || type === 'btl' ? 1 : type === 'hesi' || type === 'spin' || type === 'dspin' ? 0.9 : type === 'btb' ? 0.8 : 0.6;
      const p = Math.max(0.08, Math.min(0.85, (0.12 + (at.ballHandle - pd) * 0.008 + h * h * 0.6 + Math.min(chain, 2) * 0.05 - fade * 0.7) * lateral));
      // CPU defenders read the hesi a bit better (it used to freeze them almost every time)
      const cpuHesi = type === 'hesi' && !o.human;
      if (this.rng() < p * (o.human ? 0.6 : cpuHesi ? 0.72 : 1)) o.beatUntil = this.time + (0.2 + 0.45 * h * h) * (0.8 + 0.4 * this.rng()) * lateral * (1 - 0.5 * fade) * (o.human ? 0.7 : cpuHesi ? 0.8 : 1);
    }
    // nearby defenders guess wrong sometimes
    for (const o of this.actors) {
      if (o.team === a.team || o.action || o.stumble > 0) continue;
      const ox = o.pos.x - a.pos.x, oz = o.pos.z - a.pos.z, d = len2(ox, oz);
      if (d > 1.9) continue;
      const pd = o.data.attributes.perimeterDefense;
      if (!M.ankle) continue;
      if (!(o.reachT > 0)) continue; // only a defender who's reaching can get his ankles broken
      const edge = M.post
        ? (at.strength - o.data.attributes.strength) * 0.004 + (at.closeShot - o.data.attributes.interiorDefense) * 0.003 + h * 0.08
        : (at.ballHandle - pd) * 0.006;
      const p = Math.max(0.02, Math.min(0.55, 0.04 + edge + M.ankle * (0.5 + h) + Math.min(chain, 2) * 0.05 + (len2(o.vel.x, o.vel.z) > 2.5 ? 0.06 : 0))) * (o.human ? 0.7 : 1);
      if (this.rng() < p) {
        o.stumble = 0.6 + this.rng() * 0.6; o.vel.x *= 0.2; o.vel.z *= 0.2;
        a.stats.ankles = (a.stats.ankles || 0) + 1;
        this.emit('ankles', { actorId: a.id, victim: o.id, move: type });
      }
    }
    // shaky handles can cough it up when someone's right there
    const close = this.actors.some(o => o.team !== a.team && len2(o.pos.x - a.pos.x, o.pos.z - a.pos.z) < 1.2 && !o.stumble);
    // shaky handles can cough it up when someone's right there — and so can anyone spamming moves
    const risk = (M.post ? Math.max(0, 0.4 - h) * 0.15 : Math.max(0, 55 - at.ballHandle) * 0.004) + fade * 0.1 * (1.2 - h);
    if (close && this.rng() < risk) {
      const b = this.ball; b.heldBy = null; a.hasBall = false; a.held = false; a.action = null;
      b.vel = { x: bx * 2 + (this.rng() - 0.5), y: 1, z: bz * 2 + (this.rng() - 0.5) }; b.shot = null; b.noPickupUntil = this.time + 0.2;
      this.emit('fumble', { actorId: a.id });
    }
  }

  /** Euro step: a defender who bit on the first step is left out of position (a cleaner euro, a better chance). */
  _euroCheck(a, act) {
    const at = a.data.attributes;
    for (const o of this.actors) {
      if (o.team === a.team || o.stumble) continue;
      const d = len2(o.pos.x - a.pos.x, o.pos.z - a.pos.z);
      if (d > 2.2) continue;
      const od = o.data.attributes;
      const p = Math.max(0.08, Math.min(0.75, 0.12 + act.skill * 0.45 + (at.ballHandle - od.perimeterDefense) * 0.003 + (at.drivingLayup - od.interiorDefense) * 0.003));
      if (this.rng() < p) {
        o.bitUntil = this.time + 0.85; o.vel.x *= 0.3; o.vel.z *= 0.3; // went with the first step
        this.emit('euroBeat', { actorId: a.id, victim: o.id });
      }
    }
  }

  /** Shimmy / up-fake: a nearby defender may bite and jump — then you go up past him. */
  _postFake(a) {
    for (const o of this.actors) {
      if (o.team === a.team || !o.onGround || o.stumble) continue;
      const d = len2(o.pos.x - a.pos.x, o.pos.z - a.pos.z);
      if (d > 1.8) continue;
      const at = a.data.attributes, od = o.data.attributes;
      const p = Math.max(0.08, Math.min(0.7, 0.3 + a.prof.post * 0.15 + (at.closeShot - od.interiorDefense) * 0.005 - (od.block - 60) * 0.002));
      if (this.rng() < p) {
        o.vel.y = Math.sqrt(2 * GRAVITY * o.prof.maxJump * 0.85); o.onGround = false; o.vel.x *= 0.3; o.vel.z *= 0.3;
        o.bitUntil = this.time + 2 * Math.sqrt(2 * o.prof.maxJump * 0.85 / GRAVITY) + 0.25; // airtime + a beat to recover
        this.emit('bite', { actorId: a.id, victim: o.id });
      }
    }
  }

  _dribblePos(a, phase) {
    const H = a.prof.heightM;
    const fx = Math.sin(a.facing), fz = Math.cos(a.facing);
    const hand = a.dribbleHand ?? 1; // player's right = (-cos, +sin) of facing
    const rx = -Math.cos(a.facing) * hand, rz = Math.sin(a.facing) * hand;
    const speed = len2(a.vel.x, a.vel.z);
    const sl = 1 - (a.prof.handle ?? 0.5);
    const fwd = 0.22 + Math.min(speed, 7) * 0.04 + sl * 0.06;
    const handY = H * (0.45 + sl * 0.1); // good handlers keep a low, tight dribble
    const y = a.onGround ? BALL.r + (handY - BALL.r) * Math.abs(Math.cos(phase)) : a.pos.y + H * 0.6;
    const w = 0.28 + sl * 0.06;
    return { x: a.pos.x + fx * fwd + rx * w, y, z: a.pos.z + fz * fwd + rz * w };
  }

  // ---------------- ball ----------------
  _stepBall(dt) {
    const b = this.ball;
    if (b.override) { // scripted ball (check-ball pass)
      b.vel = { x: (b.override.x - b.pos.x) / dt, y: (b.override.y - b.pos.y) / dt, z: (b.override.z - b.pos.z) / dt };
      b.pos = { ...b.override };
      return;
    }
    if (b.heldBy) {
      const a = this.actors.find(x => x.id === b.heldBy);
      const p = this._heldBallPos(a);
      // velocity from movement keeps the visual spin believable
      b.vel = { x: (p.x - b.pos.x) / dt, y: (p.y - b.pos.y) / dt, z: (p.z - b.pos.z) / dt };
      b.pos = p;
      b.rot.x += a.vel.z * dt / BALL.r; b.rot.z -= a.vel.x * dt / BALL.r;
      return;
    }
    const sub = dt / BALL_SUBSTEPS;
    for (let i = 0; i < BALL_SUBSTEPS; i++) {
      // a shot the game decided goes in, coming down onto the hoop: guide it to the middle so it can't rim out
      const sh = b.shot;
      if (sh && sh.willMake && !sh.resolved && sh.kind !== 'dunk' && b.vel.y < 0) {
        const hh = HOOPS.find(x => x.side === sh.hoopSide);
        if (hh && b.pos.y < HOOP.rimY + 0.45 && b.pos.y > HOOP.rimY - 0.1 && Math.hypot(b.pos.x - hh.x, b.pos.z - hh.z) < HOOP.rimR + 0.2) {
          const k = Math.min(1, sub * 14);
          b.pos.x += (hh.x - b.pos.x) * k; b.pos.z += (hh.z - b.pos.z) * k;
          b.vel.x *= 1 - k; b.vel.z *= 1 - k;
        }
      }
      stepBall(b, sub, (type, data) => this._onBallEvent(type, data));
    }
    this._midAirBlock();
    // A ball resting up high (on the rim, the glass or a post) gets a little nudge so it falls back down.
    const still = Math.hypot(b.vel.x, b.vel.y, b.vel.z) < 0.35 && b.pos.y > 1.6;
    b.stillT = still ? (b.stillT || 0) + dt : 0;
    if (b.stillT > 1.2) {
      const ang = this.rng() * Math.PI * 2;
      b.vel.x += Math.cos(ang) * 0.9; b.vel.z += Math.sin(ang) * 0.9; b.vel.y += 0.6;
      b.stillT = 0;
    }
    // pick-ups
    if (!b.dead && this.time >= b.noPickupUntil) {
      // everyone in reach competes; rebounding ratings give a longer reach and win close battles
      const missedShot = b.shot && b.shot.resolved && !b.shot.made && this.time - (b.shot.at || 0) < 6;
      let best = null, bestScore = -Infinity;
      // no goaltending: a shot that hasn't hit the rim or glass yet can't be grabbed above the rim
      // (only once it's come down below the rim — an airball — or bounced off something)
      const inFlight = b.shot && !b.shot.resolved && !b.shot.touched && b.shot.kind !== 'ft' && b.pos.y > HOOP.rimY - 0.25;
      // …and nobody can take it off the rim or out of the cylinder over the hoop (rolling around, rattling in)
      const overRim = b.shot && HOOPS.some(hh => Math.hypot(b.pos.x - hh.x, b.pos.z - hh.z) < HOOP.rimR + BALL.r + 0.08 && b.pos.y > HOOP.rimY - 0.1);
      for (const a of this.actors) {
        if (inFlight || overRim) break;
        if (a.action && !a.action.released && a.action.type !== 'pass') continue;
        if (b.pass && a.id === b.pass.by && this.time - b.pass.t0 < 0.45) continue; // can't catch your own pass
        const rb = b.shot && b.shot.team === a.team ? a.data.attributes.offRebound : a.data.attributes.defRebound;
        // catching a pass: the target reaches for it; defenders only pick it off if it comes right at them
        // rebound jump (Space): hands up in the air = longer reach, higher grab, and you win close battles
        const boarding = !b.pass && a.reboundUntil > this.time && !a.onGround;
        // a person can't read the bounce like the CPU does (perfect position + jump timing): on rebounds / loose
        // balls they get a longer grab and their hands count as up, and they win more of the close battles
        const assist = a.human && !b.pass ? 1 : 0;
        const reachR = (0.55 + (rb ?? 60) * 0.0025) * (b.pass && a.team !== b.pass.team ? 0.7 + (a.data.attributes.steal ?? 60) * 0.003 : 1) + (b.pass && b.pass.to === a.id ? 0.35 : 0)
          + (boarding ? 0.12 + (a.reboundSkill - 60) * 0.003 : 0) + assist * 0.15;
        const dh = len2(b.pos.x - a.pos.x, b.pos.z - a.pos.z);
        // (a person's hands count as up there for the rebound — most of a jump's reach — even when Space was late)
        const top = a.pos.y + a.prof.reach + 0.05 + (boarding ? 0.12 : 0) + (assist && a.onGround ? a.prof.maxJump * 0.45 : assist * 0.15);
        if (dh < reachR && b.pos.y < top && b.pos.y > a.pos.y - 0.1) {
          const score = (reachR - dh) + (rb ?? 60) * 0.004 + this.rng() * 0.15 + (b.pass && b.pass.to === a.id ? 0.6 : 0) + (boarding ? 0.1 : 0) + assist * 0.04;
          if (score > bestScore) { best = a; bestScore = score; }
        }
      }
      if (best) {
        const pass = b.pass;
        const wasShot = b.shot && !b.shot.made;
        this._resolveMissIfOpen();
        this._giveBall(best);
        const rebound = wasShot && (missedShot || b.shot?.resolved);
        if (rebound) { best.stats.reb++; best.vel.x *= 0.3; best.vel.z *= 0.3; }
        best.reboundUntil = 0; // gather the rebound (don't fly out of bounds with it)
        this.emit('pickup', { actorId: best.id, rebound: !!rebound, offensive: rebound && b.shot?.team === best.team, pass: !!pass });
        if (pass) {
          const passer = this.actorById(pass.by);
          if (best.team === pass.team) { best.assistFrom = pass.by; best.assistUntil = this.time + 6; this.emit('catch', { actorId: best.id, from: pass.by }); }
          else { best.stats.stl++; if (passer) passer.stats.tov++; this.emit('steal', { actorId: best.id, from: pass.by, intercept: true }); }
        }
        b.shot = null;
      }
    }
  }

  _onBallEvent(type, data) {
    const b = this.ball;
    if (type === 'through') {
      if (b.shot && !b.shot.resolved) {
        b.shot.resolved = true; b.shot.made = true;
        const a = this.actors.find(x => x.id === b.shot.by);
        const s = a.stats;
        const v = b.shot.value;
        s.pts += v;
        // King of the Court counts 1s and 2s; the normal box score (2s and 3s) stays as it is for career stats
        const kv = b.shot.kind === 'ft' ? 1 : v === 3 ? 2 : 1;
        s.kotcPts = (s.kotcPts || 0) + kv;
        if (this.deadBallOnScore) b.dead = true; // 1v1: made basket = dead ball, nobody can grab it
        if (b.shot.kind === 'ft') s.ftm++; else { s.fgm++; if (v === 3) s.tpm++; }
        if (b.shot.kind === 'dunk') s.dunks++;
        if (b.shot.kind === 'layup') s.layups++;
        const helper = b.shot.assistBy && b.shot.kind !== 'ft' ? this.actorById(b.shot.assistBy) : null;
        if (helper && helper.team === a.team) { helper.stats.ast++; this.emit('assist', { actorId: helper.id, to: a.id }); }
        s.streak++; s.bestStreak = Math.max(s.bestStreak, s.streak);
        this.emit('score', { actorId: a.id, value: v, kotcValue: kv, kind: b.shot.kind, pkg: b.shot.pkg, green: b.shot.green, streak: s.streak, dist: b.shot.dist, assistBy: helper && helper.team === a.team ? helper.id : null });
      }
      this.emit('swish', { hoopSide: data.hoop.side });
      return;
    }
    if ((type === 'rim' || type === 'board') && b.shot) b.shot.touched = true;
    if (type === 'floor') { this._resolveMissIfOpen(); b.pass = null; }
    this.emit(type, { speed: data.speed, hoopSide: data.hoop?.side });
  }

  _resolveMissIfOpen() {
    const b = this.ball;
    if (b.shot && !b.shot.resolved) {
      b.shot.resolved = true; b.shot.at = this.time;
      const a = this.actors.find(x => x.id === b.shot.by);
      if (a) a.stats.streak = 0;
      this.emit('miss', { actorId: b.shot.by, kind: b.shot.kind });
    }
  }

  /** Players can't walk through each other; the bigger/stronger player gets pushed less. */
  _separateActors() {
    const R = 0.36;
    for (let i = 0; i < this.actors.length; i++) for (let j = i + 1; j < this.actors.length; j++) {
      const a = this.actors[i], b = this.actors[j];
      const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z, d = Math.hypot(dx, dz);
      if (d >= 2 * R || d < 1e-6) continue;
      if (Math.abs(a.pos.y - b.pos.y) > 1.2) continue;
      const push = 2 * R - d, nx = dx / d, nz = dz / d;
      // posting up: strength, size and post skill move people; a set defender with good interior D holds his ground
      const pm = (x, y) => x.posting ? 1 + 0.4 * x.prof.post : x.defending && y.posting ? 1 + 0.5 * (x.data.attributes.interiorDefense ?? 60) / 100 : 1;
      const scr = (x) => (x.action?.type === 'screen' ? 3 : 1); // planted feet
      const ma = (a.data.weightLb || 180) * (1 + a.data.attributes.strength / 100) * pm(a, b) * scr(a);
      const mb = (b.data.weightLb || 180) * (1 + b.data.attributes.strength / 100) * pm(b, a) * scr(b);
      for (const [s, o] of [[a, b], [b, a]]) {
        if (s.action?.type !== 'screen' || s.team === o.team || s.action.hit[o.id] || o.hasBall) continue;
        s.action.hit[o.id] = true;
        // fight over it: perimeter D + strength + speed vs. the screener's power
        const oa = o.data.attributes || {};
        const fight = Math.max(0.08, Math.min(0.7, 0.2 + ((oa.perimeterDefense ?? 60) + (oa.strength ?? 60) + (oa.speed ?? 60)) / 3 * 0.006 - s.action.power * 0.35));
        if (this.rng() < fight) { this.emit('screenFought', { actorId: o.id, screener: s.id }); continue; }
        o.screenedUntil = this.time + 0.45 + s.action.power * 0.35;
        o.vel.x *= 0.15; o.vel.z *= 0.15;
        this.emit('screened', { actorId: s.id, victim: o.id });
      }
      let wa = mb / (ma + mb), wb = ma / (ma + mb);
      // a player in the air on a dunk / layup isn't knocked off his path: he goes through (the defender gets moved)
      const flying = (x) => x.action && (x.action.type === 'dunk' || x.action.type === 'layup') && (!x.onGround || x.action.launched === false);
      if (flying(a) && !flying(b)) { wa = 0; wb = 1; } else if (flying(b) && !flying(a)) { wa = 1; wb = 0; }
      a.pos.x -= nx * push * wa; a.pos.z -= nz * push * wa;
      b.pos.x += nx * push * wb; b.pos.z += nz * push * wb;
      // 1v1: getting bumped by the defender never shoves the ball handler out of bounds (that'd be a foul)
      if (this.halfCourt) for (const x of [a, b]) if (x.hasBall) {
        const lim = 0.2;
        x.pos.x = Math.max(lim, Math.min(COURT.halfL - lim, x.pos.x));
        x.pos.z = Math.max(-COURT.halfW + lim, Math.min(COURT.halfW - lim, x.pos.z));
      }
      // kill the velocity going into each other
      const va = a.vel.x * nx + a.vel.z * nz, vb = b.vel.x * nx + b.vel.z * nz;
      if (va > 0 && !flying(a)) { a.vel.x -= nx * va * 0.8; a.vel.z -= nz * va * 0.8; }
      if (vb < 0 && !flying(b)) { b.vel.x -= nx * vb * 0.8; b.vel.z -= nz * vb * 0.8; }
    }
  }

  /** Reach-in steal: ratings decide; low dribbles, loose handles and the ball on your side are easier to pick. */
  _trySteal(a) {
    a.stealCd = 0.6;
    a.reachT = 0.32; // reach animation
    const h = this.holder();
    if (!h || h.team === a.team || (h.action && h.action.type !== 'move')) { this.emit('stealMiss', { actorId: a.id, why: h && h.team !== a.team ? 'shooting' : 'noball' }); return; }
    const d = len2(h.pos.x - a.pos.x, h.pos.z - a.pos.z);
    const reach = 1.25 + (a.prof.wingM - a.prof.heightM) * 1.5 + 0.15; // long arms reach further
    if (d > reach) { this.emit('stealMiss', { actorId: a.id, why: 'far' }); return; }
    a.facing = Math.atan2(this.ball.pos.x - a.pos.x, this.ball.pos.z - a.pos.z); // swipe at the ball
    const st = a.data.attributes.steal, bh = h.data.attributes.ballHandle;
    const db = len2(this.ball.pos.x - a.pos.x, this.ball.pos.z - a.pos.z);
    const ballSide = db < d ? 0.12 : -0.05;                    // reaching at the exposed ball vs. through the body
    const low = this.ball.pos.y < h.prof.heightM * 0.35 ? -0.04 : 0.04; // ball at the top of the bounce is easier
    const loose = (0.5 - (h.prof.handle ?? 0.5)) * 0.12;       // shaky handles cough it up
    let p = 0.2 + (st - bh) * 0.006 + ballSide + low + loose + (reach - d) * 0.12 + (a.human ? 0.04 : 0);
    if (h.action && h.action.type === 'move') {
      // reaching in while he's mid-move: that's how ankles get broken
      const M = MOVES[h.action.move];
      if (M.ankle && !h.action.ankled && d < 1.9) {
        h.action.ankled = true;
        const at = h.data.attributes, sk = h.action.skill ?? 0.5;
        const edge = M.post ? (at.strength - a.data.attributes.strength) * 0.004 + (at.closeShot - a.data.attributes.interiorDefense) * 0.003
          : (at.ballHandle - a.data.attributes.perimeterDefense) * 0.006;
        const pa = Math.max(0.03, Math.min(0.5, 0.06 + edge + M.ankle * (0.5 + sk))) * (a.human ? 0.7 : 1);
        if (this.rng() < pa) {
          a.stumble = 0.6 + this.rng() * 0.6; a.vel.x *= 0.2; a.vel.z *= 0.2;
          h.stats.ankles = (h.stats.ankles || 0) + 1;
          this.emit('ankles', { actorId: h.id, victim: a.id, move: h.action.move });
          return;
        }
      }
      p *= MOVES[h.action.move].protect;
    }
    if (h.posting) p *= 0.35 + 0.3 * (1 - h.prof.post); // backing down: the ball is shielded behind your body // spins/behind-the-back shield it, crosses expose it
    p = Math.max(0.04, Math.min(0.6, p));
    if (this.rng() < p) {
      const b = this.ball;
      b.heldBy = null; h.hasBall = false; h.held = false;
      const dirx = (a.pos.x - h.pos.x) / (d || 1), dirz = (a.pos.z - h.pos.z) / (d || 1);
      b.vel = { x: dirx * 2.5 + (this.rng() - 0.5), y: 1.5, z: dirz * 2.5 + (this.rng() - 0.5) };
      b.shot = null; b.noPickupUntil = this.time + 0.15; b.lastTouchTeam = a.team;
      a.stats.stl++;
      this.emit('steal', { actorId: a.id, from: h.id });
    } else {
      this.emit('stealMiss', { actorId: a.id, why: 'missed' });
      if (this.fouls && this.rng() < Math.max(0.04, 0.08 + Math.max(0, 70 - st) * 0.003 + (ballSide < 0 ? 0.06 : 0))) {
        this.emit('foul', { actorId: a.id, on: h.id, kind: 'reach' });
      }
      // a whiff leaves you off balance for a beat (no free spamming)
      a.vel.x *= 0.5; a.vel.z *= 0.5;
    }
  }

  /** Knock a shot away (shared by the release check and the mid-air swat). */
  _swat(o, shooter, from, hoop) {
    const b = this.ball;
    const ax = from.x - hoop.x, az = from.z - hoop.z, al = Math.hypot(ax, az) || 1;
    b.vel = { x: ax / al * 2.4 + (this.rng() - 0.5) * 1.6, y: 0.4 + this.rng() * 0.8, z: az / al * 2.4 + (this.rng() - 0.5) * 1.6 };
    b.lastTouchTeam = o.team;
    o.stats.blk++;
    shooter.stats.streak = 0;
    if (b.shot) { b.shot.resolved = true; b.shot.blocked = true; b.shot.at = this.time; }
    this.emit('block', { actorId: o.id, shooterId: shooter.id });
    this.emit('miss', { actorId: shooter.id, kind: b.shot?.kind, blocked: true });
  }

  /** A defender in the air (or just tall enough) with a hand up at the release point can swat the shot. */
  _checkBlock(shooter, from, hoop, ease) {
    // 5v5: a close, aggressive contest can be a shooting foul (decided once per shot)
    if (this.fouls && this.ball.shot && !this.ball.shot.fouled) {
      for (const o of this.actors) {
        if (o.team === shooter.team) continue;
        const d = Math.hypot(o.pos.x - shooter.pos.x, o.pos.z - shooter.pos.z);
        if (d > 1.05) continue;
        const od = o.data.attributes;
        const p = 0.04 + (o.onGround ? 0 : 0.06) + Math.max(0, 70 - ((od.block ?? 60) + (od.perimeterDefense ?? 60)) / 2) * 0.003 + (1.05 - d) * 0.08;
        if (this.rng() < p) { this.ball.shot.fouled = { by: o.id }; this.emit('foul', { actorId: o.id, on: shooter.id, kind: 'shooting', value: this.ball.shot.value }); break; }
      }
    }
    for (const o of this.actors) {
      if (o.team === shooter.team) continue;
      const dx = o.pos.x - shooter.pos.x, dz = o.pos.z - shooter.pos.z, d = Math.hypot(dx, dz);
      if (d > 1.35) continue;
      const hx = hoop.x - shooter.pos.x, hz = hoop.z - shooter.pos.z, hl = Math.hypot(hx, hz) || 1;
      // must be between shooter and rim — except on a layup / dunk, which you can also meet from the side or chase
      // down from behind when you're right there (a little harder)
      const between = (dx * hx + dz * hz) / ((d || 1) * hl) >= 0.15;
      const finishing = shooter.action && (shooter.action.type === 'layup' || shooter.action.type === 'dunk');
      if (!between && !(finishing && d < 1.0)) continue;
      const hand = o.pos.y + o.prof.reach + 0.1;
      const over = hand - from.y;
      const airborne = !o.onGround;
      if (over < (airborne ? -0.05 : 0.2)) continue; // flat-footed only blocks if much taller
      let p = 0.04 + (o.data.attributes.block - 50) * 0.004 + Math.min(0.3, over) * 0.6 + (1.35 - d) * 0.08;
      if (airborne) {
        // timing: jumping so you're near the top of your jump as they let it go is a big bonus
        const v0 = o.jumpV0 || Math.sqrt(2 * GRAVITY * o.prof.maxJump);
        const apex = 1 - Math.min(1, Math.abs(o.vel.y) / v0);
        p *= 0.3 + 1.2 * apex * apex;                       // well timed: a real chance · badly timed: barely bothers it
        if (o.human && apex > 0.6) p += 0.12;               // a person who times Space right gets a little extra
      } else p *= 0.2;
      if (!between) p *= 0.7;
      p = Math.max(0, Math.min(airborne ? 0.6 : 0.2, p * ease));
      if (this.rng() < p) { this._swat(o, shooter, from, hoop); return true; }
    }
    return false;
  }

  /** Early in its flight, a shot that passes right by an airborne defender's hand can still be swatted. */
  _midAirBlock() {
    const b = this.ball, sh = b.shot;
    if (!sh || sh.resolved || sh.kind === 'ft' || this.time - (sh.t0 ?? -9) > 0.5 || b.vel.y < 0) return;   // only on the way up — touching it on the way down is goaltending
    const shooter = this.actorById(sh.by); if (!shooter) return;
    for (const o of this.actors) {
      if (o.team === sh.team || o.onGround) continue;
      sh.tried = sh.tried || {};
      if (sh.tried[o.id]) continue;
      // hand: straight up from the shoulder, leaning toward the ball
      const hx = b.pos.x - o.pos.x, hz = b.pos.z - o.pos.z, hd = Math.hypot(hx, hz);
      if (hd > 0.7) continue;
      const handTop = o.pos.y + o.prof.reach + 0.05;
      const margin = handTop - b.pos.y;          // how far your fingertips get above the ball (timing!)
      if (margin < -0.05 || margin > 0.9) continue;
      sh.tried[o.id] = true;
      const near = hd < 0.4 ? 1 : (0.7 - hd) / 0.3;
      // timing: at the top of your jump you're quick and high; still rising or already falling, much less so
      const v0 = Math.sqrt(2 * GRAVITY * o.prof.maxJump);
      const timing = 1 - Math.min(1, Math.abs(o.vel.y) / v0);
      const p = Math.max(0, Math.min(0.65, (0.12 + (o.data.attributes.block - 50) * 0.004 + Math.min(0.4, margin) * 0.6) * near * (0.15 + 0.85 * timing * timing) * 1.4));
      if (this.rng() < p) { this._swat(o, shooter, { ...b.pos }, HOOPS.find(h => h.side === sh.hoopSide) || this.targetHoop(shooter)); return; }
    }
  }

  /** Pass to a teammate: the one most in the direction you push (or face), favoring open players and clear lanes. */
  _pass(a, cmd) {
    const mates = this.actors.filter(x => x !== a && x.team === a.team);
    if (!mates.length) { this.emit('passNone', { actorId: a.id }); return; }
    const opps = this.actors.filter(x => x.team !== a.team);
    let dx = cmd.moveX, dz = cmd.moveZ;
    if (len2(dx, dz) < 0.2) { dx = Math.sin(a.facing); dz = Math.cos(a.facing); }
    const dl = len2(dx, dz) || 1; dx /= dl; dz /= dl;
    // a numbered pass (1-4) goes straight to that teammate
    let best = cmd.passTo != null ? mates.find(m => m.id === cmd.passTo) || null : null, bestS = -Infinity;
    if (!best) for (const m of mates) {
      const ox = m.pos.x - a.pos.x, oz = m.pos.z - a.pos.z, d = len2(ox, oz) || 1;
      const align = (ox * dx + oz * dz) / d;
      const open = Math.min(4, ...opps.map(o => len2(o.pos.x - m.pos.x, o.pos.z - m.pos.z)));
      let lane = 0;
      for (const o of opps) { // defenders sitting in the passing lane
        const t = Math.max(0, Math.min(1, ((o.pos.x - a.pos.x) * ox + (o.pos.z - a.pos.z) * oz) / (d * d)));
        if (len2(a.pos.x + ox * t - o.pos.x, a.pos.z + oz * t - o.pos.z) < 0.75 && t > 0.1 && t < 0.95) lane++;
      }
      const sc = align * 1.8 + open * 0.35 - d * 0.04 - lane * 0.9;
      if (sc > bestS) { bestS = sc; best = m; }
    }
    const at = a.data.attributes, acc = (at.passAccuracy ?? 60);
    const b = this.ball, H = a.prof.heightM;
    const ox = best.pos.x - a.pos.x, oz = best.pos.z - a.pos.z, d = len2(ox, oz) || 1;
    const speed = 8 + acc * 0.045 + Math.min(4, d * 0.25);   // crisper passes from better passers, harder on long ones
    let T = Math.max(0.12, d / speed);
    // someone in the lane? throw it over him (a lob that peaks above a defender's reach)
    const inLane = opps.some(o => { const t = ((o.pos.x - a.pos.x) * ox + (o.pos.z - a.pos.z) * oz) / (d * d); return t > 0.05 && t < 0.9 && len2(a.pos.x + ox * t - o.pos.x, a.pos.z + oz * t - o.pos.z) < 0.9; });
    if (inLane) { const fy0 = a.pos.y + H * 0.66, need = 3.3 - fy0; while (T < 1.6) { const vy0 = (H * 0.62 - H * 0.66 + 0.5 * GRAVITY * T * T) / T; if (vy0 * vy0 / (2 * GRAVITY) >= need) break; T += 0.05; } }
    const err = (100 - acc) * 0.006 * (0.5 + this.rng());     // a little off-target for weak passers
    const ea = this.rng() * Math.PI * 2;
    const tx = best.pos.x + best.vel.x * T * 0.8 + Math.cos(ea) * err, tz = best.pos.z + best.vel.z * T * 0.8 + Math.sin(ea) * err;
    const ty = best.pos.y + best.prof.heightM * 0.62;
    a.facing = Math.atan2(ox, oz);
    const from = { x: a.pos.x + Math.sin(a.facing) * 0.35, y: a.pos.y + H * 0.66, z: a.pos.z + Math.cos(a.facing) * 0.35 };
    b.heldBy = null; a.hasBall = false; a.held = false; a.posting = false;
    b.pos = from;
    b.vel = { x: (tx - from.x) / T, y: (ty - from.y + 0.5 * GRAVITY * T * T) / T, z: (tz - from.z) / T };
    b.spin = { x: 0, y: 0, z: 0 };
    b.shot = null; b.dead = false;
    b.pass = { by: a.id, to: best.id, team: a.team, t0: this.time };
    b.lastTouchTeam = a.team; b.noPickupUntil = this.time + 0.05;
    a.action = { type: 'pass', t: 0, dur: 0.3, released: true, to: best.id };
    this.emit('pass', { actorId: a.id, to: best.id });
  }

  /** Pump fake: shot pressed and let go before leaving the floor. You pick up your dribble; close defenders may bite. */
  _pumpFake(a) {
    a.action = { type: 'pumpfake', t: 0, dur: 0.32, released: false, lockFeet: true };
    a.held = true; a.heldSpot = { x: a.pos.x, z: a.pos.z };
    this.emit('pumpfake', { actorId: a.id });
    const at = a.data.attributes, shooter = Math.max(at.midRange ?? 60, at.threePoint ?? 60);
    for (const o of this.actors) {
      if (o.team === a.team || !o.onGround || o.stumble) continue;
      const d = len2(o.pos.x - a.pos.x, o.pos.z - a.pos.z);
      if (d > 2.2) continue;
      const p = Math.max(0.05, Math.min(0.6, 0.2 + (shooter - (o.data.attributes.perimeterDefense ?? 60)) * 0.004 + (o.vel && len2(o.vel.x, o.vel.z) > 2 ? 0.12 : 0)));
      if (this.rng() < p) {
        o.vel.y = Math.sqrt(2 * GRAVITY * o.prof.maxJump * 0.8); o.onGround = false; o.vel.x *= 0.4; o.vel.z *= 0.4;
        o.bitUntil = this.time + 2 * Math.sqrt(2 * o.prof.maxJump * 0.8 / GRAVITY) + 0.2;
        this.emit('bite', { actorId: a.id, victim: o.id });
      }
    }
  }

  // ---------------- networking: the host sends this, other players draw it ----------------
  /** Compact state for the wire (everything the renderer and HUD need, nothing more). */
  netState(withStats = true) {
    const r = (v) => Math.round(v * 1000) / 1000;
    const act = (x) => x && { type: x.type, t: r(x.t), dur: x.dur, move: x.move, kind: x.kind, released: x.released, startHand: x.startHand, switched: x.switched, skill: x.skill != null ? Math.round(x.skill * 100) / 100 : undefined,
      spinDir: x.spinDir, euroSide: x.euroSide, pkg: x.pkg, tApex: x.tApex, dq: x.dq, gatherT: x.gatherT, hang: x.hang, relT: x.relT, hx: x.hx, hz: x.hz, fill: x.fill != null ? r(x.fill) : undefined, meter: x.meter, startFacing: x.startFacing };
    return {
      t: r(this.time),
      a: this.actors.map(x => [r(x.pos.x), r(x.pos.y), r(x.pos.z), r(x.vel.x), r(x.vel.y), r(x.vel.z), r(x.facing), (x.hasBall ? 1 : 0) | (x.onGround ? 2 : 0) | (x.defending ? 4 : 0) | (x.posting ? 8 : 0) | (x.held ? 16 : 0) | (this.time < (x.posterUntil || 0) ? 32 : 0),
        r(x.stumble || 0), r(x.reachT || 0), x.dribbleHand, r(x.dribblePhase), r(x.energy), act(x.action), withStats ? x.stats : 0]),
      b: [r(this.ball.pos.x), r(this.ball.pos.y), r(this.ball.pos.z), r(this.ball.rot.x), r(this.ball.rot.z), this.ball.heldBy, r(this.ball.vel.x), r(this.ball.vel.y), r(this.ball.vel.z)],
    };
  }
  /** Apply a received state (client side: no physics, just positions for drawing). */
  applyNetState(st) {
    this.time = st.t;
    st.a.forEach((v, i) => {
      const x = this.actors[i]; if (!x) return;
      x.pos = { x: v[0], y: v[1], z: v[2] }; x.vel = { x: v[3], y: v[4], z: v[5] }; x.facing = v[6];
      x.hasBall = !!(v[7] & 1); x.onGround = !!(v[7] & 2); x.defending = !!(v[7] & 4); x.posting = !!(v[7] & 8); x.held = !!(v[7] & 16); x.postered = !!(v[7] & 32);
      x.stumble = v[8]; x.reachT = v[9]; x.dribbleHand = v[10]; x.dribblePhase = v[11]; x.energy = v[12]; x.action = v[13] || null; if (v[14]) x.stats = v[14];
    });
    const b = this.ball;
    b.pos = { x: st.b[0], y: st.b[1], z: st.b[2] }; b.rot = { x: st.b[3], y: 0, z: st.b[4] }; b.heldBy = st.b[5]; b.vel = { x: st.b[6] || 0, y: st.b[7] || 0, z: st.b[8] || 0 };
  }

  /** Put an actor somewhere with the ball (check ball / inbounds). */
  placeWithBall(actor, pos, faceTo) {
    for (const o of this.actors) { o.action = null; o.vel = v3(); o.onGround = true; o.pos.y = 0; o.prevShoot = false; o.ftMode = false; }
    actor.pos = v3(pos.x, 0, pos.z);
    if (faceTo) actor.facing = Math.atan2(faceTo.x - pos.x, faceTo.z - pos.z);
    this.ball.shot = null;
    this._giveBall(actor);
  }

  /** Plain-data copy of the world — what a server would broadcast to clients. */
  snapshot() {
    return JSON.parse(JSON.stringify({
      time: this.time,
      ball: { pos: this.ball.pos, vel: this.ball.vel, heldBy: this.ball.heldBy },
      actors: this.actors.map(a => ({ id: a.id, pos: a.pos, vel: a.vel, facing: a.facing, hasBall: a.hasBall, action: a.action && { type: a.action.type, t: a.action.t }, stats: a.stats })),
    }));
  }
}
