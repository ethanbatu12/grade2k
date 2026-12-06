// CPU player. Produces the same command objects as the keyboard (see input.js), so the sim treats it
// exactly like a human. Its ratings decide what it's good at; difficulty decides reaction time and
// how cleanly it times its shot meter.
import { EMPTY_COMMAND } from './sim.js';
import { COURT } from './constants.js';
import { shotRange } from './ratings.js';

export const DIFFICULTY = {
  rookie:  { name: 'Rookie',       react: 0.38, timingMs: 55, contest: 0.45, stealAggro: 0.35, iq: 0.45 },
  pro:     { name: 'Pro',          react: 0.26, timingMs: 34, contest: 0.7,  stealAggro: 0.6,  iq: 0.65 },
  allstar: { name: 'All-Star',     react: 0.18, timingMs: 22, contest: 0.85, stealAggro: 0.8,  iq: 0.8 },
  hof:     { name: 'Hall of Fame', react: 0.11, timingMs: 13, contest: 0.95, stealAggro: 1,    iq: 0.92 },
};

const len = (x, z) => Math.hypot(x, z);
const gauss = (rng) => { let u = 0, v = 0; while (!u) u = rng(); while (!v) v = rng(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

export class CpuBrain {
  /**
   * @param sim    GameSim
   * @param actor  the CPU's actor
   * @param opts   { difficulty, match } — match tells it about "take it back" and the shot clock
   */
  constructor(sim, actor, { difficulty = 'pro', match = null, rng = Math.random, role = 'full' } = {}) {
    this.sim = sim; this.me = actor; this.d = DIFFICULTY[difficulty] || DIFFICULTY.pro;
    this.match = match; this.rng = rng; this.role = role; // role 'defense' = only guards (Shootaround defender)
    this.plan = null; this.planT = 0; this.reactT = 0;
    this.releaseAt = null; this.jumpAt = null; this.lastOppAction = null;
    this.spot = null;
  }

  poll(dt) {
    const { sim, me } = this;
    const cmd = EMPTY_COMMAND();
    this.planT -= dt; this.reactT -= dt;
    if (this.match && this.match.frozen) return cmd;
    const opp = sim.actors.find(a => a.team !== me.team);
    const hoop = sim.targetHoop(me);
    const holder = sim.holder();

    if (me.hasBall && this.role === 'defense') return cmd; // practice defender just hands it back
    if (me.hasBall) return this.stayInBounds(this.offense(cmd, opp, hoop, dt));
    if (holder && holder.team !== me.team) return this.defense(cmd, holder, sim.targetHoop(holder), dt);
    return this.chaseBall(cmd, hoop);
  }

  /** With the ball, don't drift over a line (that's a turnover in 1v1): steer back toward the court. */
  stayInBounds(cmd) {
    const full = !this.sim.halfCourt;
    // look ahead: where will momentum carry us in ~0.35s?
    const v = this.me.vel, m = 1.0;
    const p = { x: this.me.pos.x + v.x * 0.5, z: this.me.pos.z + v.z * 0.5 };
    const xMax = COURT.halfL - m, zMax = COURT.halfW - m, xMin = full ? -xMax : m;
    if (p.x > xMax && cmd.moveX >= 0) cmd.moveX = -0.8;
    if (p.x < xMin && cmd.moveX <= 0) cmd.moveX = 0.8;
    if (p.z > zMax && cmd.moveZ >= 0) cmd.moveZ = -0.8;
    if (p.z < -zMax && cmd.moveZ <= 0) cmd.moveZ = 0.8;
    if (cmd.move && (p.x > xMax - 1 || p.x < xMin + 1 || Math.abs(p.z) > zMax - 1)) cmd.move = null; // no dribble moves into the line
    if (p.x > xMax || p.x < xMin || Math.abs(p.z) > zMax) cmd.sprint = false;
    return cmd;
  }

  move(cmd, tx, tz, sprint = false, stopDist = 0.15) {
    const dx = tx - this.me.pos.x, dz = tz - this.me.pos.z, d = len(dx, dz);
    if (d > stopDist) { cmd.moveX = dx / d * Math.min(1, d / 0.6); cmd.moveZ = dz / d * Math.min(1, d / 0.6); }
    cmd.sprint = sprint && d > 1.2;
    return d;
  }

  // ---------------- offense ----------------
  offense(cmd, opp, hoop, dt) {
    const { sim, me, d, rng } = this;
    const a = me.data.attributes;
    const act = me.action;
    // already shooting: hold until our chosen release time
    if (act && (act.type === 'jumpshot' || act.type === 'freethrow')) {
      if (this.releaseAt == null) {
        const err = gauss(rng) * (d.timingMs / 1000) * (1.25 - (a.threePoint + a.midRange) / 400);
        this.releaseAt = act.meter.duration * act.meter.target + err;
      }
      cmd.shoot = act.t < this.releaseAt;
      return cmd;
    }
    this.releaseAt = null;
    if (act) return cmd;
    // dribble picked up (after a spin move / euro gather): no more dribbling — go up with it
    if (me.held && me.hasBall) { cmd.shoot = true; return cmd; }

    const toHx = hoop.x - me.pos.x, toHz = hoop.z - me.pos.z, dist = len(toHx, toHz);
    // streetball: after a defensive rebound or steal, take it back past the arc first
    if (this.match && this.match.mustClear(me.team)) {
      // take it back past the arc — out toward the top / wings, never into a corner (from the baseline the
      // straight-out point is out of bounds, and the CPU would stand in the corner holding the ball)
      const ox = -Math.sign(hoop.x || 1), ux = me.pos.x - hoop.x, uz = me.pos.z - hoop.z;
      const th = Math.max(-0.9, Math.min(0.9, Math.atan2(uz, ux * ox)));
      const R = COURT.threeR + 1.0;
      this.move(cmd, hoop.x + ox * Math.cos(th) * R, hoop.z + Math.sin(th) * R, true);
      return cmd;
    }
    const cover = sim.coverage(me);
    // holding the ball too long (standing around / jab-stepping in a corner): make something happen
    if (this.holdFor !== sim.ball.heldBy) { this.holdFor = sim.ball.heldBy; this.holdT = 0; this.stallAt = 2.5 + rng() * 2; }
    this.holdT += dt;
    const stalled = this.holdT > this.stallAt;
    // whichever runs out first: the shot clock or the game clock (end of a quarter)
    const clock = this.match ? Math.min(this.match.shotClock, this.match.gameClock ?? 99) : 99;
    // never jack it up from way out: only inside this player's range, unless time is about to run out
    // bigs (strong, tall, low-range players) play like bigs: post up and attack the rim instead of jacking jumpers
    const big = this.isBig();
    let maxD = shotRange(me.data) + 0.4;
    if (a.threePoint < (big ? 66 : 58)) maxD = Math.min(maxD, COURT.threeR - 0.35);   // no threes for non-shooters
    if (a.midRange < 45) maxD = Math.min(maxD, 3.4);                                    // can't shoot it: only from close
    const desperate = clock < 1.0;
    const inRange = dist <= maxD || desperate;
    const oppD0 = opp ? len(opp.pos.x - me.pos.x, opp.pos.z - me.pos.z) : 9;

    // post game: bigger, stronger players back their man down and go to work near the rim
    const postSkill = me.prof.post ?? 0;
    if (this.plan === 'post') {
      cmd.post = true;
      this.postT = (this.postT || 0) + dt;
      if (!me.posting && this.postT > 0.3) { this.plan = null; }           // couldn't get the post-up
      else {
        this.move(cmd, hoop.x, hoop.z, false, 0.05);                        // back him down
        if (this.postT > 0.8 && (dist < 3.0 || this.postT > 2.4 || clock < 4) && rng() < dt * 4) {
          let r = rng();
          if (dist > 3.4 && clock >= 4) r = 0.45 + r * 0.49;                // too far for a hook: work closer instead
          if (r >= 0.94 && a.midRange < 60) r = rng() * 0.45;               // no fadeaways without a jumper
          if (r < 0.45) cmd.shoot = true;                                   // hook
          else if (r < 0.7) cmd.move = 'cross';                             // drop step
          else if (r < 0.84) cmd.move = 'spin';                             // post spin
          else if (r < 0.94) cmd.move = 'hesi';                             // shimmy
          else cmd.move = 'stepback';                                       // fadeaway
          this.plan = cmd.move === 'cross' || cmd.move === 'spin' ? 'drive' : cmd.move === 'hesi' ? 'shoot' : null;
          this.planT = 0.6; this.postT = 0;
        }
        return cmd;
      }
    }
    if (opp && postSkill > 0.45 && dist < (big ? 6.4 : 5.6) && dist > 2.2 && oppD0 < 2.2 && this.plan !== 'drive' && this.planT <= 0 &&
        rng() < 0.3 + postSkill * 0.45 + (big ? 0.3 : 0)) { this.plan = 'post'; this.postT = 0; cmd.post = true; return cmd; }
    const zone = dist > COURT.threeR || Math.abs(me.pos.z) > COURT.threeCornerZ ? 'three' : dist < 3 ? 'close' : 'mid';
    const rating = zone === 'three' ? a.threePoint : zone === 'mid' ? a.midRange : a.closeShot;
    const oppD = opp ? len(opp.pos.x - me.pos.x, opp.pos.z - me.pos.z) : 9;
    const oppBetween = opp ? ((opp.pos.x - me.pos.x) * toHx + (opp.pos.z - me.pos.z) * toHz) / ((oppD || 1) * (dist || 1)) : -1;

    // drive finishing: shoot button near the rim turns into a layup/dunk
    if (this.plan === 'drive' && sim.autoFinish(me)) { cmd.shoot = true; this.plan = null; return cmd; }

    // shake a close defender with a dribble move (better handlers do it more and chain them)
    if (opp && oppD < 1.7 && oppBetween > 0.2 && !opp.stumble && me.moveCd <= 0 && dist > 2.5 &&
        rng() < dt * (a.ballHandle / 100) * 2.2 * (0.5 + d.iq) * (big ? 0.5 : 1)) {
      const shooter = a.threePoint > 70 || a.midRange > 70;
      const pool = ['cross', 'cross', 'btl', 'btb', 'hesi', 'dspin', ...(dist < 4.5 ? ['spin'] : []), ...(shooter ? ['stepback', 'stepback'] : [])];
      cmd.move = pool[Math.floor(rng() * pool.length)];
      cmd.moveX = (rng() - 0.5); cmd.moveZ = (rng() - 0.5);
      this.plan = cmd.move === 'stepback' && dist + 1.2 <= maxD ? 'shoot' : rng() < 0.6 ? 'drive' : null;
      this.driveSide = rng() < 0.5 ? 1 : -1;
      this.planT = 0.45;
      return cmd;
    }
    if (opp && opp.stumble > 0 && this.plan !== 'shoot') this.plan = dist < 6.5 || !inRange ? 'drive' : 'shoot'; // ankles gone: attack

    if (this.planT <= 0 || !this.plan) {
      this.planT = 0.35 + rng() * 0.4 + (1 - d.iq) * 0.3;
      const open = cover < 0.3 + (rating - 60) * 0.004;
      // right after the check, give the defense a second to get set (no instant snipes off the check)
      const settled = !this.match || this.match.liveAt == null || sim.time - this.match.liveAt > 1.1;
      const bar = big && zone !== 'close' ? (zone === 'three' ? 88 : 80) : 70;   // bigs mostly go inside
      const wantShoot = (open && settled && rating + rng() * 25 > bar && dist < Math.min(9, maxD)) || (clock < 3.5 && inRange);
      const beatDefender = !opp || oppBetween < 0.2 || oppD > 2.4 ||
        (rng() < 0.35 + (a.ballHandle + a.speedWithBall - (opp.data.attributes.perimeterDefense * 2)) * 0.004);
      const canFinish = a.drivingLayup > 55 || a.drivingDunk > 60;
      if (stalled) {
        // been holding it a while: take an open look in range, otherwise attack the rim for a closer shot
        this.plan = inRange && (open || dist < 5.5) && dist > 2.2 && !(big && zone !== 'close') ? 'shoot' : 'drive';
        this.driveSide = rng() < 0.5 ? 1 : -1; this.holdT = 0; this.stallAt = 2 + rng() * 2;
      }
      else if (wantShoot && dist > 2.2) this.plan = 'shoot';
      else if (dist < 3.2 && (oppD > 1.4 || oppBetween < 0.3)) this.plan = 'drive';
      else if ((canFinish || big) && (beatDefender || big) && rng() < 0.55 + d.iq * 0.2 + (big ? 0.2 : 0)) { this.plan = 'drive'; this.driveSide = rng() < 0.5 ? 1 : -1; }
      else { this.plan = 'jab'; this.spot = this.pickSpot(hoop, rating); }
    }

    if (this.plan === 'shoot' && !inRange) this.plan = 'drive'; // drifted out of range: attack instead
    if (this.plan === 'shoot') {
      if (me.onGround && len(me.vel.x, me.vel.z) < 2.5) { cmd.shoot = true; this.plan = null; }
      return cmd; // stop and rise up
    }
    if (this.plan === 'drive' && dist < 3.6 && dist > 2.0 && !(a.drivingLayup > 55 || a.drivingDunk > 60) && !sim.autoFinish(me)) this.plan = 'shoot';
    if (this.plan === 'drive') {
      // euro step past a defender who's in the way on the drive
      if (opp && dist < 5 && dist > 2.2 && oppD < 2 && oppBetween > 0.3 && me.moveCd <= 0 && rng() < dt * 3 * (1 + a.drivingLayup / 60)) {
        cmd.move = 'euro'; cmd.moveX = toHx / dist; cmd.moveZ = toHz / dist; return cmd;
      }
      // attack the rim, angling away from the defender
      const sx = -toHz / (dist || 1), sz = toHx / (dist || 1);
      const lean = dist > 2.5 ? 0.9 * (this.driveSide || 1) : 0;
      this.move(cmd, hoop.x + sx * lean - toHx / (dist || 1) * 0.6, hoop.z + sz * lean - toHz / (dist || 1) * 0.6, true, 0.05);
      return cmd;
    }
    // jab / reposition to a spot that suits this player
    if (this.spot) {
      const left = this.move(cmd, this.spot.x, this.spot.z, false, 0.3);
      if (left < 0.4) this.planT = Math.min(this.planT, 0.1);
    }
    return cmd;
  }

  /** A big: built to play inside (post skill from size + strength) and not a real outside shooter. */
  isBig() {
    const a = this.me.data.attributes, pos = this.me.data.position || '';
    return (this.me.prof.post ?? 0) > 0.5 && (/C|PF/.test(pos) || (this.me.data.heightIn ?? 76) >= 82) && a.threePoint < 78;
  }

  pickSpot(hoop, rating) {
    const a = this.me.data.attributes;
    const r = this.isBig() ? 3.2 + this.rng() * 0.8                                  // bigs: the block / short corner
      : a.threePoint > a.midRange + 5 && a.threePoint >= 58 ? COURT.threeR + 0.5 : a.midRange > 55 ? 5.2 : 3.6;
    const ang = (this.rng() - 0.5) * Math.PI * 0.6;   // wings / elbows / top of the key — not hiding in a deep corner
    return { x: hoop.x - Math.cos(ang) * r, z: Math.sin(ang) * r * 0.95 };
  }

  // ---------------- defense ----------------
  defense(cmd, h, hoop, dt) {
    const { me, d, rng } = this;
    const a = me.data.attributes;
    const hx = hoop.x - h.pos.x, hz = hoop.z - h.pos.z, hd = len(hx, hz) || 1;
    const dist = len(h.pos.x - me.pos.x, h.pos.z - me.pos.z);
    cmd.defend = true;
    cmd.face = Math.atan2(h.pos.x - me.pos.x, h.pos.z - me.pos.z);

    // contest / block shots — only real shots (and pump fakes, which look like one); a dribble move is NOT a shot:
    // jumping at a crossover just hands the ball handler space
    const act = h.action;
    const shotLike = act && ['jumpshot', 'layup', 'dunk', 'pumpfake'].includes(act.type);
    if (shotLike && !act.released) {
      if (this.lastOppAction !== act) {
        this.lastOppAction = act;
        const willContest = rng() < d.contest * (0.5 + a.block / 300) * (act.type === 'pumpfake' ? 0.6 : 1) && dist < 2.6;
        const delay = d.react * (0.6 + rng() * 0.6);
        this.jumpAt = willContest ? (act.type === 'jumpshot' ? Math.max(0.05, act.meter.duration * 0.55 - 0.12) + delay * 0.3 : delay * 0.5) : null;
      }
      this.move(cmd, h.pos.x + hx / hd * 0.55, h.pos.z + hz / hd * 0.55, true, 0.05);
      cmd.defend = false;
      if (this.jumpAt != null && act.t >= this.jumpAt && me.onGround) { cmd.jump = true; this.jumpAt = null; }
      return cmd;
    }
    this.lastOppAction = null;

    // stay between the ball and the rim; play tighter with better perimeter D, sag off far shooters
    let gap = 1.2 - (a.perimeterDefense - 50) * 0.006;
    if (hd > 8.5) gap += Math.min(1.5, (hd - 8.5) * 0.6);
    if (hd < 3) gap = 0.75;
    const tx = h.pos.x + hx / hd * gap, tz = h.pos.z + hz / hd * gap;
    // react with a small delay so a quick move can still get by
    if (this.reactT <= 0) { this.reactT = d.react * (1.1 - a.perimeterDefense / 200); this.target = { x: tx, z: tz }; }
    const t = this.target || { x: tx, z: tz };
    const away = this.move(cmd, t.x, t.z, false, 0.12);
    if (away > 1.6) { cmd.defend = false; cmd.sprint = true; }

    // reach for a steal now and then
    if (dist < 1.05 && !h.action && rng() < dt * d.stealAggro * (a.steal / 100) * 1.4) cmd.steal = true;
    return cmd;
  }

  // ---------------- loose ball ----------------
  chaseBall(cmd, hoop) {
    const b = this.sim.ball;
    const me = this.me;
    if (b.heldBy) { // a teammate has it (not in 1v1) — drift toward the arc
      return cmd;
    }
    if (this.role === 'defense' && b.shot && !b.shot.resolved) {
      // box out: get between the rim and where the shooter is
      this.move(cmd, hoop.x - 1.6, me.pos.z * 0.6, false);
      return cmd;
    }
    // go where the ball is heading
    const lead = b.pos.y > 1.5 ? 0.35 : 0.15;
    let px = b.pos.x + b.vel.x * lead, pz = b.pos.z + b.vel.z * lead;
    // 1v1: don't chase it out of bounds — grabbing it over the line is a turnover
    { const m = 0.35, lo = this.sim.halfCourt ? m : -COURT.halfL + m; px = Math.max(lo, Math.min(COURT.halfL - m, px)); pz = Math.max(-COURT.halfW + m, Math.min(COURT.halfW - m, pz)); }
    const dist = this.move(cmd, px, pz, true, 0.05);
    const reach = me.prof.reach;
    if (dist < 1.0 && b.pos.y > reach - 0.1 && b.pos.y < reach + me.prof.maxJump && b.vel.y < 1 && me.onGround) cmd.jump = true;
    return cmd;
  }
}
