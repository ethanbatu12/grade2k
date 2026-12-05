import { calcOverall } from '../data/attributes.js';
// Rules for team games (local vs CPU and online): half-court 1v1 / 2v2 / 3v3 and full-court 5v5.
// Pure game logic on top of GameSim: reads sim events, places players for checks / inbounds / free throws,
// keeps the score, clocks and fouls, and tells the HUD what to say. The host runs this; clients only draw it.
import { HOOPS, COURT } from './constants.js';

const v = (x, z) => ({ x, y: 0, z });
const MSG = { travel: 'Traveling!', 'double dribble': 'Double dribble!' };

class Rules {
  constructor(sim, { humans = new Set() } = {}) {
    this.sim = sim; this.humans = humans;
    this.score = [0, 0];
    this.messages = [];
    this.over = false; this.winner = null;
    this.phase = 'live'; this.phaseT = 0;
    this.shotClock = 24;
    this.possession = 0;
  }
  say(text, kind = 'info') { this.messages.push({ text, kind }); }
  drainMessages() { const m = this.messages; this.messages = []; return m; }
  team(t) { return this.sim.actors.filter(a => a.team === t); }
  get frozen() { return this.phase === 'live' ? 0 : 1; }
  /** May this actor move / act right now? (free throws: only the shooter) */
  canAct(a) { return this.phase === 'live' || (this.phase === 'ft' && a.id === this.ft?.shooter); }
  mustClear() { return false; }
  /** Best ball handler on a team (prefers a human so people get to bring it up). */
  handler(t, prefer = null) {
    const ts = this.team(t);
    if (prefer) { const p = ts.find(a => a.id === prefer); if (p) return p; }
    const hum = ts.filter(a => this.humans.has(a.id));
    const pool = hum.length ? hum : ts;
    // the team's best player brings it up (overall counts as much as handles), not just the best dribbler
    const score = (a) => (a.data.attributes.ballHandle ?? 50) * 0.5 + (a.data.overall || calcOverall(a.data.attributes, a.data.position)) * 0.7;
    return pool.reduce((b, a) => (score(a) > score(b) ? a : b), pool[0]);
  }
  /** Defender i guards offensive player i (by roster order on each team). */
  matchup(off) {
    const offs = this.team(off.team), defs = this.team(1 - off.team);
    return defs[Math.max(0, offs.indexOf(off))] || defs[0];
  }
  /** The score is always the sum of the players' points (so it can never drift from the box score). */
  syncScore() { const k = this.sim.kotc ? 'kotcPts' : 'pts'; this.score = [0, 1].map(t => this.team(t).reduce((s, a) => s + (a.stats[k] || 0), 0)); }
  turnover(a, kind) { if (a) a.stats.tov = (a.stats.tov || 0) + 1; this.say(MSG[kind] || kind, a && this.humans.has(a.id) ? 'bad' : 'info'); }
}

/**
 * Half court (1v1, 2v2, 3v3): 2s and 3s, first to `to` (win by 2), make it take it.
 * Made basket / violation / out of bounds → dead ball, then a check at the top of the key.
 * Defensive rebound or steal → live, but you have to take it back past the arc before a basket counts.
 */
export class HalfCourtTeamMatch extends Rules {
  constructor(sim, { to = 11, winBy2 = true, humans, firstBall = 0 } = {}) {
    super(sim, { humans });
    this.to = to; this.winBy2 = winBy2;
    this.hoop = HOOPS[1];
    this.clearTeam = null; this.toss = null;
    sim.halfCourt = true; sim.attack = null; sim.deadBallOnScore = true; sim.violations = true; sim.fouls = false;
    this.check(firstBall, null, 'Check ball');
  }
  get label() { return this.sim.kotc ? `KING OF THE COURT · TO ${this.to} · WIN BY 2` : `FIRST TO ${this.to} · WIN BY 2`; }
  mustClear(team) { return this.clearTeam === team; }
  get waitingFor() { return this.phase === 'check' && !this.toss ? this.checker : null; }

  deadBall(team, delay, why, handlerId = null) {
    this.sim.ball.dead = true;
    this.phase = 'dead'; this.phaseT = delay; this.next = { team, handlerId };
    if (why) this.say(why, 'info');
  }

  /** Offense lines up (ball handler at the top), each defender on his man; waits for the check. */
  check(team, handlerId, why) {
    const h = this.hoop, offs = this.team(team), defs = this.team(1 - team);
    const ball = this.handler(team, handlerId);
    const others = offs.filter(a => a !== ball);
    const spots = [v(h.x - 6.3, 4.6), v(h.x - 6.3, -4.6), v(h.x - 1.2, 6.4), v(h.x - 1.2, -6.4)];
    this.sim.placeWithBall(ball, v(h.x - 8.3, 0), h);
    others.forEach((a, i) => { a.pos = { ...spots[i % spots.length] }; a.facing = Math.atan2(h.x - a.pos.x, h.z - a.pos.z); a.hasBall = false; });
    // ball handler first so defenders line up in the same order
    const order = [ball, ...others];
    defs.forEach((d, i) => {
      const m = order[i] || ball;
      const dx = h.x - m.pos.x, dz = h.z - m.pos.z, l = Math.hypot(dx, dz) || 1;
      d.pos = { x: m.pos.x + dx / l * 1.4, y: 0, z: m.pos.z + dz / l * 1.4 }; d.vel = { x: 0, y: 0, z: 0 };
      d.facing = Math.atan2(-dx, -dz); d.hasBall = false; d.action = null; d.stumble = 0;
    });
    this.checker = ball.id; this.checkDef = defs[0]?.id;
    this.sim.ball.dead = true;
    this.possession = team; this.clearTeam = null; this.shotClock = 24;
    this.phase = 'check'; this.toss = null;
    this.phaseT = this.humans.has(ball.id) ? 6 : 0.9;
    if (why) this.say(why);
  }
  checkIn(actorId) { if (this.waitingFor === actorId) this.toss = { t: 0 }; }

  _tossPos(k) {
    const off = this.sim.actorById(this.checker), def = this.sim.actorById(this.checkDef) || off;
    const A = k < 0.5 ? off : def, B = k < 0.5 ? def : off, u = k < 0.5 ? k / 0.5 : (k - 0.5) / 0.5;
    const hA = A.prof.heightM * 0.62, hB = B.prof.heightM * 0.62;
    return { x: A.pos.x + (B.pos.x - A.pos.x) * (0.15 + 0.7 * u), y: hA + (hB - hA) * u + Math.sin(u * Math.PI) * 0.25, z: A.pos.z + (B.pos.z - A.pos.z) * (0.15 + 0.7 * u) };
  }

  update(dt, events) {
    if (this.over) return;
    const b = this.sim.ball;
    this.syncScore();
    if (this.phase === 'dead') { this.phaseT -= dt; if (this.phaseT <= 0) this.check(this.next.team, this.next.handlerId, null); return; }
    if (this.phase === 'check') {
      if (this.toss) {
        this.toss.t += dt;
        const k = Math.min(1, this.toss.t / 0.8);
        b.override = this._tossPos(k);
        if (k >= 1) { b.override = null; b.dead = false; this.phase = 'live'; this.toss = null; this.shotClock = 24; this.liveAt = this.sim.time; this.say('Ball in!', 'good'); }
      } else { this.phaseT -= dt; if (this.phaseT <= 0) this.toss = { t: 0 }; }
      return;
    }
    const holder = this.sim.holder();
    this.shotClock -= dt;
    for (const e of events) {
      const a = e.actorId != null ? this.sim.actorById(e.actorId) : null;
      if (e.type === 'score' && a) {
        if (this.clearTeam === a.team) {
          const s = a.stats; s.pts -= e.value; s.kotcPts = (s.kotcPts || 0) - (e.kotcValue || 0); s.fgm--; if (e.value === 3) s.tpm--; if (e.kind === 'dunk') s.dunks--; if (e.kind === 'layup') s.layups--;
          this.deadBall(1 - a.team, 1.1, 'No basket — take it back past the arc first!');
          return;
        }
        this.syncScore();
        if (this.checkWin(a.team)) return;
        this.deadBall(a.team, 1.3, null, a.id); // make it, take it
        return;
      }
      if (e.type === 'violation' && a) { this.turnover(a, e.kind); this.deadBall(1 - a.team, 1.0, null); return; }
      if (e.type === 'pickup' && a) {
        if (a.team !== this.possession) {
          this.possession = a.team; this.shotClock = 24; this.clearTeam = a.team;
          this.say(this.humans.has(a.id) ? 'Your ball — take it back!' : 'Change of possession', this.humans.has(a.id) ? 'good' : 'info');
        } else if (e.rebound) this.shotClock = 24;
      }
      if (e.type === 'shot') this.shotClock = 24;
    }
    if (holder && this.clearTeam === holder.team) {
      const d = Math.hypot(holder.pos.x - this.hoop.x, holder.pos.z - this.hoop.z);
      if (d > COURT.threeR + 0.15 || Math.abs(holder.pos.z) > COURT.threeCornerZ + 0.1) { this.clearTeam = null; this.say('Cleared', 'good'); }
    }
    if (holder && holder.onGround && !holder.action?.released) {
      const f = 0.12;
      if (Math.abs(holder.pos.z) > COURT.halfW - f || holder.pos.x > COURT.halfL - f || holder.pos.x < f) {
        this.turnover(holder, holder.pos.x < f ? 'Over half court — turnover!' : 'Stepped out of bounds — turnover!');
        this.deadBall(1 - holder.team, 0.9, null); return;
      }
    }
    if (!holder && b.pos.y < 0.6 && !(b.shot && !b.shot.resolved) && (b.pos.x < 0 || Math.abs(b.pos.z) > COURT.halfW + 0.12 || b.pos.x > COURT.halfL + 0.12)) {
      const lost = b.lastTouchTeam ?? this.possession;
      this.deadBall(1 - lost, 0.8, 'Out of bounds'); return;
    }
    if (holder && this.shotClock <= 0) { this.turnover(holder, 'Shot clock violation'); this.deadBall(1 - holder.team, 0.8, null); }
  }

  checkWin(team) {
    const s = this.score[team], o = this.score[1 - team];
    if (s >= this.to && (!this.winBy2 || s - o >= 2)) { this.over = true; this.winner = team; this.sim.ball.dead = true; return true; }
    if (this.winBy2 && Math.max(s, o) >= this.to) this.say(`${Math.max(s, o)}–${Math.min(s, o)} · win by 2!`);
    return false;
  }
  hud() { return { score: this.score, label: this.label, clock: Math.max(0, Math.ceil(this.shotClock)), period: null, possession: this.possession }; }
}

/**
 * Full court 5v5: teams attack opposite baskets (and switch at halftime). Four quarters + overtime,
 * game clock and 24-second shot clock, made basket → the other team inbounds, travel / double dribble /
 * out of bounds / shot clock turnovers, reach-in and shooting fouls, team fouls + bonus, free throws.
 */
export class FullCourtMatch extends Rules {
  constructor(sim, { quarterLen = 150, humans } = {}) {
    super(sim, { humans });
    this.quarterLen = quarterLen;
    this.period = 1; this.gameClock = quarterLen;
    this.teamFouls = [0, 0]; this.pending = null; this.ft = null;
    sim.halfCourt = false; sim.attack = { 0: 1, 1: -1 }; sim.deadBallOnScore = true; sim.violations = true; sim.fouls = true;
    this.inbound(0, 'Tip-off — Team 1 ball');
  }
  get label() { return this.period > 4 ? `OT${this.period > 5 ? this.period - 4 : ''}` : `Q${this.period}`; }
  get waitingFor() { return null; }
  checkIn() {}
  canAct(a) { return this.phase === 'live' || (this.phase === 'ft' && a.id === this.ft?.shooter && !this.ft.wait); }

  dir(team) { return this.sim.attack[team]; }   // +1 = attacks the right hoop

  /** Team brings it up from its own end: handler near its own baseline, everyone else spread out. */
  inbound(team, why, spot = null) {
    const d = this.dir(team), atk = this.sim.targetHoop({ team }), own = this.sim.defendHoop(team);
    const ball = this.handler(team);
    const start = spot || v(own.x + d * 1.6, 1.2);
    this.sim.placeWithBall(ball, start, atk);
    const offs = this.team(team).filter(a => a !== ball), defs = this.team(1 - team);
    const lanes = [-5.2, 5.2, -2.4, 2.4];
    offs.forEach((a, i) => { a.pos = v(start.x + d * (3 + i * 1.6), lanes[i % 4]); a.facing = Math.atan2(atk.x - a.pos.x, -a.pos.z); });
    defs.forEach((a, i) => { a.pos = v(atk.x - d * (4 + (i % 3) * 2.2), [-4, 4, 0, -2, 2][i % 5]); a.facing = Math.atan2(-d, 0); a.hasBall = false; a.action = null; });
    this.possession = team; this.shotClock = 24;
    this.phase = 'dead'; this.phaseT = 1.0; this.next = 'live';
    this.sim.ball.dead = true;
    if (why) this.say(why);
  }
  /** Ball out of bounds / non-shooting foul: inbound at a spot on the sideline (inside the line). */
  sideInbound(team, at, why) {
    const atk = this.sim.targetHoop({ team });
    const x = Math.max(-COURT.halfL + 1.5, Math.min(COURT.halfL - 1.5, at.x));
    const z = Math.sign(at.z || 1) * (COURT.halfW - 0.6);
    const ball = this.handler(team);
    this.sim.placeWithBall(ball, v(x, z), atk);
    this.possession = team; this.shotClock = Math.max(this.shotClock, 14);
    this.phase = 'dead'; this.phaseT = 0.9; this.next = 'live';
    this.sim.ball.dead = true;
    if (why) this.say(why);
  }

  freeThrows(shooterId, n, why) {
    const sh = this.sim.actorById(shooterId);
    this.ft = { shooter: shooterId, left: n, total: n, made: 0, wait: false };
    this.phase = 'ft';
    if (why) this.say(why, 'info');
    this._setupFt();
  }
  _setupFt() {
    const sh = this.sim.actorById(this.ft.shooter), hoop = this.sim.targetHoop(sh), s = hoop.side;
    const spot = v(hoop.x - s * (COURT.ftFromBaseline - COURT.hoopFromBaseline + 0.25), 0);
    this.sim.placeWithBall(sh, spot, hoop);
    sh.ftMode = true;
    // everyone else on the lane lines / behind the arc
    let i = 0;
    for (const a of this.sim.actors) {
      if (a === sh) continue;
      const slot = i++;
      if (slot < 4) a.pos = v(hoop.x - s * (1.4 + (slot >> 1) * 1.1), (slot % 2 ? 1 : -1) * 2.3);
      else a.pos = v(hoop.x - s * (8.2 + (slot % 2) * 0.8), (slot % 3 - 1) * 3.5);
      a.facing = Math.atan2(hoop.x - a.pos.x, hoop.z - a.pos.z); a.vel = { x: 0, y: 0, z: 0 };
    }
    this.sim.ball.dead = false;
    this.say(`Free throw ${this.ft.total - this.ft.left + 1} of ${this.ft.total}`);
  }

  foul(byId, onId, kind) {
    const by = this.sim.actorById(byId), on = this.sim.actorById(onId);
    by.stats.pf = (by.stats.pf || 0) + 1;
    this.teamFouls[by.team]++;
    const name = by.data.nickname || by.data.name || 'Defender';
    if (by.stats.pf >= 6) this.say(`${name} has fouled out (6 fouls)`, 'bad');
    return { by, on, name };
  }

  update(dt, events) {
    if (this.over) return;
    const sim = this.sim, b = sim.ball;
    this.syncScore();
    if (this.phase === 'dead' || this.phase === 'break') {
      this.phaseT -= dt;
      if (this.phaseT <= 0) {
        if (this.phase === 'break') { this.inbound(this.period % 2 === 1 ? 0 : 1, `${this.label} — go!`); return; }
        this.phase = 'live'; b.dead = false;
      }
      return;
    }
    // ---- free throws ----
    if (this.phase === 'ft') {
      for (const e of events) {
        if ((e.type === 'score' || e.type === 'miss') && e.kind === 'ft' && e.actorId === this.ft.shooter) {
          if (e.type === 'score') this.ft.made++;
          this.ft.left--;
          if (this.ft.left > 0) { this.ft.wait = true; this.ftT = 0.9; }
          else {
            const t = sim.actorById(this.ft.shooter).team;
            sim.actorById(this.ft.shooter).ftMode = false;
            if (e.type === 'score') { this.ft = null; this.deadAfterScore = 1.1; this.phase = 'dead'; this.phaseT = 1.1; b.dead = true; this._afterMake = 1 - t; }
            else { this.ft = null; this.phase = 'live'; this.say('Rebound!'); }
          }
        }
      }
      if (this.ft?.wait) { this.ftT -= dt; if (this.ftT <= 0) { this.ft.wait = false; this._setupFt(); } }
      return;
    }
    if (this._afterMake != null) { const t = this._afterMake; this._afterMake = null; this.inbound(t, null); return; }

    // ---- clocks ----
    const holder = sim.holder();
    this.gameClock = Math.max(0, this.gameClock - dt);
    this.shotClock -= dt;

    for (const e of events) {
      const a = e.actorId != null ? sim.actorById(e.actorId) : null;
      if (e.type === 'score' && a) {
        if (e.kind === 'ft') continue;
        if (this.pending && this.pending.shooter === a.id) { // and-one
          const p = this.pending; this.pending = null;
          this.freeThrows(a.id, 1, `And one! Foul on ${p.name}`); return;
        }
        this.phase = 'dead'; this.phaseT = 1.2; b.dead = true; this._afterMake = 1 - a.team;
        this.next = null; return;
      }
      if (e.type === 'miss' && a && this.pending && this.pending.shooter === a.id) {
        const p = this.pending; this.pending = null;
        this.freeThrows(a.id, p.value, `Shooting foul on ${p.name} — ${p.value} free throws`); return;
      }
      if (e.type === 'foul') {
        const f = this.foul(e.actorId, e.on, e.kind);
        if (e.kind === 'shooting') { this.pending = { shooter: e.on, value: e.value || 2, name: f.name }; this.say(`Foul on ${f.name}!`, 'info'); continue; }
        // reach-in: bonus → 2 FTs, otherwise side inbound
        if (this.teamFouls[f.by.team] >= 5) { this.freeThrows(e.on, 2, `Reach-in on ${f.name} — in the bonus, 2 shots`); return; }
        this.sideInbound(f.on.team, f.on.pos, `Reach-in foul on ${f.name}`); return;
      }
      if (e.type === 'violation' && a) { this.turnover(a, e.kind); this.sideInbound(1 - a.team, a.pos, null); return; }
      if (e.type === 'pickup' && a) {
        if (a.team !== this.possession) { this.possession = a.team; this.shotClock = 24; }
        else if (e.rebound) this.shotClock = Math.max(this.shotClock, 14);
      }
    }
    // stepping out with the ball / loose ball out of bounds
    if (holder && holder.onGround && !holder.action?.released && (Math.abs(holder.pos.z) > COURT.halfW - 0.1 || Math.abs(holder.pos.x) > COURT.halfL - 0.1)) {
      this.turnover(holder, 'Stepped out of bounds — turnover!'); this.sideInbound(1 - holder.team, holder.pos, null); return;
    }
    if (!holder && b.pos.y < 0.6 && !(b.shot && !b.shot.resolved) && (Math.abs(b.pos.z) > COURT.halfW + 0.12 || Math.abs(b.pos.x) > COURT.halfL + 0.12)) {
      const lost = b.lastTouchTeam ?? this.possession;
      this.sideInbound(1 - lost, b.pos, 'Out of bounds'); return;
    }
    if (holder && this.shotClock <= 0) { this.turnover(holder, 'Shot clock violation'); this.sideInbound(1 - holder.team, holder.pos, null); return; }
    // end of the period (a shot already in the air still counts)
    if (this.gameClock <= 0 && !(b.shot && !b.shot.resolved)) this.endPeriod();
  }

  endPeriod() {
    this.syncScore();
    const [a, c] = this.score;
    if (this.period >= 4 && a !== c) { this.over = true; this.winner = a > c ? 0 : 1; this.phase = 'over'; this.sim.ball.dead = true; this.say('Final!'); return; }
    this.period++;
    this.teamFouls = [0, 0];
    this.gameClock = this.period > 4 ? 60 : this.quarterLen;
    if (this.period === 3) { this.sim.attack = { 0: -this.sim.attack[0], 1: -this.sim.attack[1] }; this.say('Halftime — teams switch ends'); }
    else this.say(this.period > 4 ? 'Tied — overtime!' : `End of Q${this.period - 1}`);
    this.phase = 'break'; this.phaseT = this.period === 3 ? 4 : 2.5;
    this.sim.ball.dead = true; this.sim.ball.heldBy && (this.sim.holder().hasBall = false); this.sim.ball.heldBy = null;
  }

  hud() {
    const m = Math.floor(this.gameClock / 60), s = Math.floor(this.gameClock % 60);
    return { score: this.score, label: `${this.label} ${m}:${String(s).padStart(2, '0')}`, clock: Math.max(0, Math.ceil(this.shotClock)), period: this.period, possession: this.possession, fouls: this.teamFouls };
  }
}
