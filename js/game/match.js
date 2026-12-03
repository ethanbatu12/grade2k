// Game-mode rules that sit on top of GameSim (scoring, possession, check ball, win).
// Pure logic: reads sim events, moves players for check-ball, reports what the HUD should say.
import { HOOPS, COURT } from './constants.js';

const TOP = (hoop) => ({ x: hoop.x - 8.3, z: 0 });

/**
 * 1v1 streetball: 2s and 3s, first to `to` points (default 11, win by 2), make it take it,
 * and you must take it back past the arc after a defensive rebound or steal. 24-second shot clock.
 *
 * Every dead ball goes through the same sequence, so possession can't be "stolen" in between:
 *   'dead'  — just scored / violation: the ball is dead (nobody can pick it up), everyone is frozen.
 *   'check' — the offense (the scorer, after a make) stands at the top of the key with the ball, the defender in front.
 *             You press Shoot to check it (the CPU checks on its own). The ball goes to the
 *             defender and back, then:
 *   'live'  — play on.
 */
export class Match1v1 {
  constructor(sim, { to = 11, winBy2 = true, firstBall = 0 } = {}) {
    this.sim = sim; this.to = to; this.winBy2 = winBy2;
    this.hoop = HOOPS[1];
    this.score = [0, 0];               // by team
    this.possession = firstBall;
    this.clearTeam = null;              // team that must take it back before a basket counts
    this.shotClock = 24;
    this.phase = 'live'; this.phaseT = 0; this.toss = null;
    this.over = false; this.winner = null;
    this.messages = [];
    sim.deadBallOnScore = true;         // the sim kills the ball the instant it goes through the net
    this.check(firstBall, 'Check ball');
  }
  /** Anything other than live play freezes both players (game.js and the CPU read this). */
  get frozen() { return this.phase === 'live' ? 0 : 1; }
  /** Is it your turn to check the ball? (show the prompt) */
  get waitingForYou() { return this.phase === 'check' && !this.toss && this.possession === 0; }
  mustClear(team) { return this.clearTeam === team; }
  say(text, kind = 'info') { this.messages.push({ text, kind }); }
  drainMessages() { const m = this.messages; this.messages = []; return m; }

  /** Dead ball now; after `delay` seconds `team` checks it up top. */
  deadBall(team, delay, why) {
    this.sim.ball.dead = true;
    this.phase = 'dead'; this.phaseT = delay; this.nextTeam = team;
    if (why) this.say(why, 'info');
  }

  /** Offense at the top of the key with the ball, defender between them and the rim. Waits for the check. */
  check(team, why) {
    const off = this.sim.actors.find(a => a.team === team), def = this.sim.actors.find(a => a.team !== team);
    const top = TOP(this.hoop);
    this.sim.placeWithBall(off, top, this.hoop);
    if (def) {
      def.pos = { x: top.x + 1.5, y: 0, z: 0 }; def.vel = { x: 0, y: 0, z: 0 };
      def.facing = Math.atan2(top.x - def.pos.x, 0); def.hasBall = false; def.action = null; def.stumble = 0;
    }
    this.sim.ball.dead = true;          // can't be touched until it's checked
    this.possession = team; this.clearTeam = null; this.shotClock = 24;
    this.phase = 'check'; this.toss = null;
    this.phaseT = team === 0 ? 6 : 0.9; // you get a few seconds (then it auto-checks); the CPU checks quickly
    this.checkPair = { off, def };
    if (why) this.say(why);
    if (team === 0) this.say('Your ball — press Shoot to check it', 'good');
  }

  /** Called by game.js when you press Shoot during your check. */
  checkIn() { if (this.waitingForYou) this._startToss(); }

  _startToss() { this.toss = { t: 0 }; }

  /** Ball goes offense -> defender -> offense in two short bounce passes. */
  _tossPos(k) {
    const { off, def } = this.checkPair;
    const leg = k < 0.5 ? 0 : 1, u = k < 0.5 ? k / 0.5 : (k - 0.5) / 0.5;
    const A = leg === 0 ? off : def, B = leg === 0 ? def : off;
    const hA = A.prof.heightM * 0.62, hB = B.prof.heightM * 0.62;
    const fx = (B.pos.x - A.pos.x), fz = (B.pos.z - A.pos.z);
    // a chest-high pass with a little arc
    return { x: A.pos.x + fx * (0.15 + 0.7 * u), y: hA + (hB - hA) * u + Math.sin(u * Math.PI) * 0.25, z: A.pos.z + fz * (0.15 + 0.7 * u) };
  }

  update(dt, events) {
    if (this.over) return;
    const b = this.sim.ball;
    // ---- dead ball / check ball ----
    if (this.phase === 'dead') {
      this.phaseT -= dt;
      if (this.phaseT <= 0) this.check(this.nextTeam, null);
      return;
    }
    if (this.phase === 'check') {
      if (this.toss) {
        this.toss.t += dt;
        const k = Math.min(1, this.toss.t / 0.8);
        b.override = this._tossPos(k);
        if (k >= 1) {
          b.override = null; b.dead = false;
          this.phase = 'live'; this.toss = null; this.shotClock = 24;
          this.say('Ball in!', 'good');
        }
      } else {
        this.phaseT -= dt;
        if (this.phaseT <= 0) this._startToss();
      }
      return;
    }

    const holder = this.sim.holder();
    this.shotClock -= dt;
    for (const e of events) {
      if (e.type === 'score') {
        const a = this.sim.actorById(e.actorId);
        if (this.clearTeam === a.team) {
          // it doesn't count, so it's a missed shot in the box score (keeps points == score)
          const s = a.stats;
          s.pts -= e.value;
          if (e.kind === 'ft') s.ftm--; else { s.fgm--; if (e.value === 3) s.tpm--; }
          if (e.kind === 'dunk') s.dunks--;
          if (e.kind === 'layup') s.layups--;
          this.deadBall(1 - a.team, 1.1, 'No basket — you have to take it back past the arc first!');
          return;
        }
        this.score[a.team] += e.value;
        if (this.checkWin(a.team)) return;
        // make it, take it: the ball is dead (nobody can grab it), then the scorer checks it up top again
        this.deadBall(a.team, 1.3, null);
        return;
      }
      if (e.type === 'pickup') {
        const a = this.sim.actorById(e.actorId);
        if (a.team !== this.possession) {
          this.possession = a.team; this.shotClock = 24;
          this.clearTeam = a.team;
          this.say(a.team === 0 ? 'Your ball — take it back!' : 'CPU ball', a.team === 0 ? 'good' : 'info');
        } else if (e.rebound) { this.shotClock = 24; }
      }
      if (e.type === 'shot') this.shotClock = 24;
      if (e.type === 'steal') this.say(this.sim.actorById(e.actorId).team === 0 ? 'Steal!' : 'Stripped!', this.sim.actorById(e.actorId).team === 0 ? 'good' : 'bad');
      if (e.type === 'block') this.say(this.sim.actorById(e.actorId).team === 0 ? 'Rejected!' : 'Blocked!', this.sim.actorById(e.actorId).team === 0 ? 'good' : 'bad');
    }
    // cleared the arc?
    if (holder && this.clearTeam === holder.team) {
      const d = Math.hypot(holder.pos.x - this.hoop.x, holder.pos.z - this.hoop.z);
      if (d > COURT.threeR + 0.15 || Math.abs(holder.pos.z) > COURT.threeCornerZ + 0.1) { this.clearTeam = null; if (holder.team === 0) this.say('Cleared', 'good'); }
    }
    // stepping on/over a line with the ball (sideline, baseline or back past half court) = turnover
    if (holder && holder.onGround && !holder.action?.released) {
      const foot = 0.12; // your foot reaches the line before your body does
      const side = Math.abs(holder.pos.z) > COURT.halfW - foot, base = holder.pos.x > COURT.halfL - foot, back = holder.pos.x < foot;
      if (side || base || back) {
        holder.stats.tov = (holder.stats.tov || 0) + 1;
        this.deadBall(1 - holder.team, 0.9, back ? 'Over half court — turnover!' : 'Stepped out of bounds — turnover!');
        return;
      }
    }
    // loose ball lands out of bounds: whoever touched it last loses it
    if (!holder && b.pos.y < 0.6 && (b.pos.x < 0 || Math.abs(b.pos.z) > COURT.halfW + 0.12 || b.pos.x > COURT.halfL + 0.12)) {
      const lost = b.lastTouchTeam ?? this.possession;
      if (b.shot && !b.shot.resolved) { /* a shot still in the air off the rim: wait for it */ }
      else { this.deadBall(1 - lost, 0.8, lost === 0 ? 'Out of bounds — turnover!' : 'Out of bounds — your ball'); return; }
    }
    if (holder && this.shotClock <= 0) this.deadBall(1 - holder.team, 0.8, 'Shot clock violation');
  }

  checkWin(team) {
    const s = this.score[team], o = this.score[1 - team];
    if (s >= this.to && (!this.winBy2 || s - o >= 2)) { this.over = true; this.winner = team; this.sim.ball.dead = true; return true; }
    if (this.winBy2 && Math.max(s, o) >= this.to) this.say(`${Math.max(s, o)}–${Math.min(s, o)} · win by 2!`, 'info');
    return false;
  }
}

/** Shootaround with a CPU defender: no score, the defender just guards you and hands the ball back. */
export class DefenderPractice {
  constructor(sim) { this.sim = sim; this.hoop = HOOPS[1]; this.shotClock = 99; this.frozen = 0; this.messages = []; this.pending = null; }
  mustClear() { return false; }
  say(text, kind = 'info') { this.messages.push({ text, kind }); }
  drainMessages() { const m = this.messages; this.messages = []; return m; }
  update(dt, events) {
    if (this.frozen > 0) this.frozen = Math.max(0, this.frozen - dt);
    for (const e of events) {
      const a = e.actorId && this.sim.actorById(e.actorId);
      if (e.type === 'pickup' && a && a.team === 1) this.pending = 0.6;
      if (e.type === 'steal' && a && a.team === 1) this.say('Stripped! Ball back to you…', 'bad');
      if (e.type === 'block' && a && a.team === 1) this.say('Blocked!', 'bad');
    }
    // ball out of play (past half court / out of bounds) or rolling around too long: hand it back
    const b = this.sim.ball;
    if (!b.heldBy && this.pending == null) {
      this.looseT = (this.looseT || 0) + dt;
      const out = (b.pos.x < 0.4 || Math.abs(b.pos.z) > COURT.halfW + 0.6 || b.pos.x > COURT.halfL + 0.8) && b.pos.y < 2;
      if (out || this.looseT > 7) { this.pending = 0.3; if (out) this.say('Out of bounds — your ball'); }
    } else if (b.heldBy) this.looseT = 0;
    if (this.pending != null) {
      this.pending -= dt;
      if (this.pending <= 0) {
        this.pending = null;
        const me = this.sim.actors[0], def = this.sim.actors[1];
        const ang = (Math.random() - 0.5) * 1.6, r = 7.6;
        const spot = { x: this.hoop.x - Math.cos(ang) * r, z: Math.sin(ang) * r };
        this.sim.placeWithBall(me, spot, this.hoop);
        def.pos = { x: spot.x + (this.hoop.x - spot.x) * 0.2, y: 0, z: spot.z * 0.8 };
        this.frozen = 0.5;
      }
    }
  }
}
