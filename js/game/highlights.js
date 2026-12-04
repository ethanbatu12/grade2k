// Automatic highlights. While a game runs, this keeps the last ~8 seconds of REAL game state (the same
// snapshots an online game sends to the other players: every player's position, pose, action, the ball,
// the scoreboard and the sound events). When something exciting happens it waits a moment, then cuts the
// recorded frames around it into a clip — a replay of the actual play, not a fake animation.
const PRE = 4.5, POST = 2.2, FPS = 15, KEEP = 9;

export const HL_LABEL = {
  dunk: 'Dunk', poster: 'Poster', ankles: 'Ankle breaker', block: 'Block', steal: 'Steal', three: 'Three', deep: 'Deep three',
  pass: 'Dime', winner: 'Game winner', buzzer: 'Buzzer beater', run: 'Scoring run', and1: 'And one',
};

export class HighlightRecorder {
  constructor({ who }) {
    this.who = who;           // actorId -> { name, team, slot }
    this.buf = [];            // { t, s, m, ev }
    this.pending = [];        // detected moments waiting for their post-roll
    this.clips = [];
    this.nextT = 0; this.evBuf = [];
    this.run = { team: null, pts: 0 };
    this.assist = null;
  }
  /** Call every frame on the host/local game with the current game time and a function that makes a snapshot. */
  frame(t, snap, events) {
    for (const e of events) this.evBuf.push(e);
    if (t >= this.nextT) {
      this.nextT = t + 1 / FPS;
      const s = snap();
      this.buf.push({ t, ...s, ev: this.evBuf.splice(0) });
      while (this.buf.length && t - this.buf[0].t > KEEP) this.buf.shift();
    }
    this._cut(t, false);
  }
  /** Look at this frame's events for highlight moments. ctx = { score:[a,b], label:'Q4 0:03'…, clockLeft, gameOver, lastScorer } */
  detect(t, events, ctx) {
    for (const ev of events) {
      const p = ev.actorId ? this.who(ev.actorId) : null;
      const add = (kind, weight, actorId = ev.actorId, extra = {}) => this._add({ t, kind, weight, actorId, who: this.who(actorId), score: [...(ctx.score || [0, 0])], label: ctx.label || '', ...extra });
      switch (ev.type) {
        case 'assist': this.assist = { passer: ev.actorId, to: ev.to, t }; break;
        case 'score': {
          if (p) { if (this.run.team === p.team) this.run.pts += ev.value; else this.run = { team: p.team, pts: ev.value }; }
          const passer = this.assist && this.assist.to === ev.actorId && t - this.assist.t < 1.5 ? this.assist.passer : null;
          this.assist = null;
          // a game winner only counts if the game was close (the last shot decided it)
          if (ctx.gameOver && ctx.lastScorer === ev.actorId && Math.abs(ctx.score[0] - ctx.score[1]) <= ev.value + 1) {
            const buzzer = ctx.clockLeft != null && ctx.clockLeft < 1.5;
            add(buzzer ? 'buzzer' : 'winner', 10, ev.actorId, { post: 3.2 });
          } else if (ctx.clockLeft != null && ctx.quarterLeft != null && ctx.quarterLeft < 1.2 && ev.kind !== 'ft') add('buzzer', 8);
          else if (ev.kind === 'dunk') add('dunk', 6);
          else if (ev.value === 3 && (ev.dist || 0) > 9.2) add('deep', 5);
          else if (ev.value === 3) add('three', 3);
          if (passer && (ev.kind === 'dunk' || ev.value === 3)) add('pass', 4, passer, { to: ev.actorId });
          if (this.run.pts >= 8 && this.run.pts - ev.value < 8) add('run', 4, ev.actorId, { runPts: this.run.pts, team: p?.team });
          break;
        }
        case 'ankles': add('ankles', 7); break;
        case 'poster': add('poster', 9, ev.actorId, { victimId: ev.victim }); break;
        case 'block': add('block', 5); break;
        case 'steal': add('steal', ev.intercept ? 2.5 : 3); break;
        case 'foul': break;
      }
    }
  }
  _add(m) {
    // two moments close together become one clip (keep the bigger one, remember the rest)
    const near = this.pending.find(x => Math.abs(x.t - m.t) < 2.5) || this.clips.find(x => Math.abs(x.t - m.t) < 2.5 && x.open);
    if (near) {
      if (m.weight > near.weight) { const also = [near.kind, ...(near.also || [])]; Object.assign(near, m, { also, post: Math.max(near.post || 0, m.post || 0) || undefined }); }
      else near.also = [...(near.also || []), m.kind];
      near.weight = Math.max(near.weight, m.weight) + 0.5;
      return;
    }
    this.pending.push(m);
  }
  _cut(t, force) {
    for (const m of [...this.pending]) {
      if (!force && t < m.t + (m.post || POST)) continue;
      const from = m.t - PRE, to = m.t + (m.post || POST);
      const frames = this.buf.filter(f => f.t >= from && f.t <= to);
      if (frames.length > 10) {
        const t0 = frames[0].t;
        this.clips.push({ ...m, frames: frames.map(f => ({ t: Math.round((f.t - t0) * 1000) / 1000, s: f.s, m: f.m, ev: slimEvents(f.ev) })), at: m.t - t0 });
      }
      this.pending.splice(this.pending.indexOf(m), 1);
    }
  }
  /** Game over: cut whatever is still waiting (after its post-roll if the game keeps running). */
  finish(t) { this._cut(t, true); return this.best(); }
  best(n = 6) { return [...this.clips].sort((a, b) => b.weight - a.weight).slice(0, n); }
}

const KEEP_EV = new Set(['shot', 'score', 'miss', 'block', 'steal', 'pass', 'assist', 'ankles', 'swish', 'rim', 'board', 'dunk', 'dribbleMove']);
function slimEvents(evs) {
  return (evs || []).filter(e => KEEP_EV.has(e.type)).map(e => {
    const o = { type: e.type };
    for (const k of ['actorId', 'value', 'kind', 'pkg', 'green', 'hoopSide', 'intercept', 'move', 'victim', 'blocked', 'to', 'from', 'dist', 'grade', 'dark', 'fill', 'coverageLabel', 'chance']) if (e[k] !== undefined) o[k] = e[k];
    return o;
  }).slice(0, 12);
}

/** Describe a clip in words. */
export function describe(clip, nameOf) {
  const n = nameOf(clip.actorId) || 'Someone';
  switch (clip.kind) {
    case 'dunk': return `${n} throws it down`;
    case 'poster': return `${n} posterizes ${nameOf(clip.victimId) || 'his defender'}`;
    case 'ankles': return `${n} breaks his defender's ankles`;
    case 'block': return `${n} with the rejection`;
    case 'steal': return `${n} takes it away`;
    case 'three': return `${n} drains a three`;
    case 'deep': return `${n} hits from way downtown`;
    case 'pass': return `${n} with the dime to ${nameOf(clip.to) || 'a teammate'}`;
    case 'winner': return `${n} hits the game winner`;
    case 'buzzer': return `${n} beats the buzzer`;
    case 'run': return `${n} caps a ${clip.runPts}-0 run`;
    default: return `${n} makes a play`;
  }
}
