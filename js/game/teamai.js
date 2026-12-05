// CPU teammates / opponents for team games (2v2, 3v3, 5v5, and CPU fill-ins online).
// Builds on the 1v1 CpuBrain (shooting, driving, moves, on-ball defense) and adds team play:
// passing to open teammates, spacing and cuts off the ball, guarding an assigned man, help defense,
// rebounding, and shooting free throws.
import { CpuBrain } from './ai.js';
import { EMPTY_COMMAND } from './sim.js';
import { COURT } from './constants.js';
import { calcOverall } from '../data/attributes.js';
const ovr = (a) => a.data.overall || (a.data._ovr ??= calcOverall(a.data.attributes, a.data.position));

const len = (x, z) => Math.hypot(x, z);

export class TeamBrain extends CpuBrain {
  constructor(sim, actor, opts = {}) {
    super(sim, actor, opts);
    this.passT = 0.6; this.cutT = 0; this.cut = false;
  }
  mates() { return this.sim.actors.filter(a => a.team === this.me.team); }
  opps() { return this.sim.actors.filter(a => a.team !== this.me.team); }
  nearestOpp(p = this.me.pos) {
    let best = null, bd = Infinity;
    for (const o of this.opps()) { const d = len(o.pos.x - p.x, o.pos.z - p.z); if (d < bd) { bd = d; best = o; } }
    return best;
  }
  openness(a) { return Math.min(6, ...this.opps().map(o => len(o.pos.x - a.pos.x, o.pos.z - a.pos.z))); }
  /** The man I guard: same roster position on the other team. */
  myMan() { const ms = this.mates(), os = this.opps(); return os[ms.indexOf(this.me)] || this.nearestOpp(); }

  poll(dt) {
    const { sim, me, match } = this;
    const cmd = EMPTY_COMMAND();
    this.planT -= dt; this.reactT -= dt;
    if (match && !match.canAct(me)) return cmd;
    // free throw: step up and shoot (the release timing is handled like any jumper)
    if (me.ftMode && me.hasBall) {
      if (me.action) return this.offense(cmd, null, sim.targetHoop(me), dt);
      cmd.shoot = true; return cmd;
    }
    const hoop = sim.targetHoop(me);
    const holder = sim.holder();
    if (me.hasBall) {
      const to = this.choosePass(dt);
      if (to) { cmd.pass = true; const dx = to.pos.x - me.pos.x, dz = to.pos.z - me.pos.z, l = len(dx, dz) || 1; cmd.moveX = dx / l; cmd.moveZ = dz / l; return cmd; }
      return this.stayInBounds(this.offense(cmd, this.nearestOpp(), hoop, dt));
    }
    // a pass is coming to me: go meet it
    const b = sim.ball;
    if (b.pass && b.pass.to === me.id) { this.move(cmd, b.pos.x + b.vel.x * 0.15, b.pos.z + b.vel.z * 0.15, false, 0.1); return cmd; }
    if (holder && holder.team === me.team) return this.offBall(cmd, holder, hoop, dt);
    if (holder) {
      const man = this.myMan();
      const theirHoop = sim.targetHoop(holder);
      if (man === holder) return this.defense(cmd, holder, theirHoop, dt);
      return this.deny(cmd, man, holder, theirHoop);
    }
    // loose ball / rebound: the two closest on each team go for it, everyone else gets in position
    const rank = this.mates().map(a => [a, len(b.pos.x - a.pos.x, b.pos.z - a.pos.z)]).sort((x, y) => x[1] - y[1]).findIndex(x => x[0] === me);
    if (rank < 2 || this.mates().length <= 2) return this.chaseBall(cmd, hoop);
    const man = this.myMan();
    if (match && match.possession !== me.team && man) return this.deny(cmd, man, null, this.sim.targetHoop(man));
    return this.offBall(cmd, null, hoop, dt);
  }

  /** Should the ball handler move it? Better passers and smarter CPUs find the open man. */
  choosePass(dt) {
    const { me, rng, d, match } = this;
    this.passT -= dt;
    if (this.passT > 0 || me.action || me.posting) return null;
    this.passT = 0.35 + rng() * 0.35;
    const mates = this.mates().filter(a => a !== me);
    if (!mates.length) return null;
    if (match && match.mustClear && match.mustClear(me.team)) return null;
    const hoop = this.sim.targetHoop(me);
    const myOpen = this.openness(me), myDist = len(hoop.x - me.pos.x, hoop.z - me.pos.z);
    // stars get the ball: how much better is the best teammate than me? (CPU role players defer to stars)
    const topMate = Math.max(...mates.map(ovr)), gap = topMate - ovr(me);
    let best = null, bestV = -Infinity;
    const opps = this.opps();
    for (const m of mates) {
      const open = this.openness(m), dist = len(hoop.x - m.pos.x, hoop.z - m.pos.z);
      // skip passes through traffic
      const ox = m.pos.x - me.pos.x, oz = m.pos.z - me.pos.z, dd = len(ox, oz) || 1;
      const blocked = opps.some(o => { const t = ((o.pos.x - me.pos.x) * ox + (o.pos.z - me.pos.z) * oz) / (dd * dd); return t > 0.08 && t < 0.95 && len(me.pos.x + ox * t - o.pos.x, me.pos.z + oz * t - o.pos.z) < 1.0; });
      if (blocked) continue;
      const shooter = Math.max(m.data.attributes.threePoint, m.data.attributes.midRange) / 100;
      // better players are worth finding even when they're not wide open
      const val = open * 0.7 - dist * 0.06 + shooter * 0.8 + Math.max(-1, (ovr(m) - ovr(me)) * 0.05);
      if (val > bestV) { bestV = val; best = m; }
    }
    if (!best) return null;
    const pa = (me.data.attributes.passAccuracy ?? 60) / 100;
    const clock = match ? match.shotClock : 24;
    const bestOpen = this.openness(best);
    const bestGap = ovr(best) - ovr(me);
    let p = 0.22;                                              // keep the ball moving
    if (bestGap >= 6 && bestOpen > 1.2) p = 0.55 + Math.min(0.3, bestGap * 0.015); // get it to the star
    else if (gap < 0 || ovr(me) >= topMate) p = 0.13 + (bestOpen > myOpen + 0.8 ? 0.22 : 0) + (bestGap > -10 ? 0.06 : 0); // the star still moves it (more to another star / an open man)
    if (bestOpen > 2.2 && myOpen < 1.6) p = Math.max(p, 0.55); // I'm covered and he's open
    if (myDist > 15 && len(hoop.x - best.pos.x, hoop.z - best.pos.z) < myDist - 4 && bestOpen > 2.5) p = 0.6; // hit the man ahead
    if (clock < 5 && bestOpen > myOpen + 0.8) p = 0.7;
    if ((this.holdT ?? 0) > 2.5) p = Math.max(p, 0.6);      // been holding it: move the ball
    return rng() < p * (0.5 + pa) * (0.6 + d.iq * 0.5) ? best : null;
  }

  /** Off the ball on offense: space the floor, bigs in the post, cut when your man ball-watches. */
  offBall(cmd, holder, hoop, dt) {
    const { me, rng } = this;
    // now and then go set a screen on the ball handler's defender (smarter CPUs do it more)
    if (holder && !me.action) {
      this.screenT = (this.screenT ?? 2 + rng() * 3) - dt;
      if (this.screenT <= 0 && !this.screening) { this.screenT = 4 + rng() * 5; if (rng() < 0.35 * (0.5 + this.d.iq)) this.screening = 2.5; }
      if (this.screening > 0) {
        this.screening -= dt;
        const opp = this.opps().map(o => [o, len(o.pos.x - holder.pos.x, o.pos.z - holder.pos.z)]).sort((x, y) => x[1] - y[1])[0];
        if (opp && opp[1] < 3) {
          const d = opp[0];
          // stand on the defender's side, between him and where the handler wants to go (the rim)
          const hx = hoop.x - holder.pos.x, hz = hoop.z - holder.pos.z, hl = len(hx, hz) || 1;
          const side = (me.pos.z - d.pos.z) >= 0 ? 1 : -1;
          const tx = d.pos.x + (-hz / hl) * 0.75 * side, tz = d.pos.z + (hx / hl) * 0.75 * side;
          const away = this.move(cmd, tx, tz, false, 0.2);
          if (away < 0.45) { cmd.move = 'spin'; this.screening = 0; }
          return cmd;
        }
        this.screening = 0;
      }
    }
    const s = hoop.side;
    const mates = this.mates().filter(a => a !== holder);
    const i = Math.max(0, mates.indexOf(me));
    const big = ['C', 'PF'].includes(me.data.position);
    const spots = [[6.4, 4.7], [6.4, -4.7], [1.0, 6.5], [1.0, -6.5], [2.6, 2.2]];
    let [dx, dz] = big && i === mates.length - 1 ? [2.4, me.pos.z > 0 ? 2.0 : -2.0] : spots[i % spots.length];
    // don't stand on top of the ball
    if (holder && len(hoop.x - s * dx - holder.pos.x, dz - holder.pos.z) < 2.5) dz = -dz;
    // basket cut now and then
    this.cutT -= dt;
    if (this.cutT <= 0) { this.cutT = 1.2 + rng() * 1.5; this.cut = rng() < 0.18 * (0.5 + this.d.iq); }
    if (this.cut) { dx = 1.4; dz = me.pos.z > 0 ? 0.8 : -0.8; }
    let tx = hoop.x - s * dx, tz = dz;
    tx = Math.max(-COURT.halfL + 0.8, Math.min(COURT.halfL - 0.8, tx));
    const far = this.move(cmd, tx, tz, false, 0.3);
    cmd.sprint = far > 4;
    return cmd;
  }

  /** Guard your man off the ball: between him and the rim, shaded toward the ball; help on drives. */
  deny(cmd, man, holder, hoop) {
    const { me } = this;
    if (holder) {
      const hd = len(hoop.x - holder.pos.x, hoop.z - holder.pos.z);
      // help: the ball is driving at the rim and I'm the closest helper
      if (hd < 3.2) {
        const helpers = this.mates().filter(a => a !== me).map(a => len(a.pos.x - holder.pos.x, a.pos.z - holder.pos.z));
        const mine = len(me.pos.x - holder.pos.x, me.pos.z - holder.pos.z);
        if (helpers.every(h => h > mine) || mine < 2) return this.defense(cmd, holder, hoop, 0.016);
      }
    }
    const hx = hoop.x - man.pos.x, hz = hoop.z - man.pos.z, l = len(hx, hz) || 1;
    let tx = man.pos.x + hx / l * 1.3, tz = man.pos.z + hz / l * 1.3;
    if (holder) { tx += (holder.pos.x - tx) * 0.22; tz += (holder.pos.z - tz) * 0.22; }
    const away = this.move(cmd, tx, tz, false, 0.15);
    cmd.defend = away < 1.2;
    cmd.sprint = away > 3;
    if (cmd.defend) cmd.face = Math.atan2(man.pos.x - me.pos.x, man.pos.z - me.pos.z);
    return cmd;
  }
}
