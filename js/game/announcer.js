// The live announcer: turns game events into spoken play-by-play with the browser's built-in voice
// (Web Speech API — real text-to-speech, free, no API key, nothing to keep secret).
//  - one line at a time; important moments (game winners, dunks, ankles) jump the line and can cut in
//  - a cooldown so it doesn't talk constantly; routine baskets only get called now and then
//  - no line repeats until lots of others have played
//  - official players get their own nickname, phrases and jokes (Admin → Announcer, saved in Supabase)
import { GENERIC, PLAYER_DEFAULTS } from '../data/announcer-lines.js';

const P = { low: 1, mid: 2, high: 3, huge: 4, max: 5 };
const supported = () => typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';

let voicePick = null;
function pickVoice() {
  if (!supported()) return null;
  const vs = speechSynthesis.getVoices();
  if (!vs.length) return null;
  const en = vs.filter(v => /^en[-_]/i.test(v.lang));
  const pref = [/daniel/i, /google uk english male/i, /alex/i, /aaron/i, /fred/i, /guy/i, /arthur/i, /google us english/i, /microsoft (david|mark|guy)/i, /samantha/i];
  for (const re of pref) { const v = en.find(x => re.test(x.name)); if (v) return v; }
  return en.find(v => /en-us/i.test(v.lang)) || en[0] || vs[0];
}
if (supported()) { speechSynthesis.onvoiceschanged = () => { voicePick = pickVoice(); }; voicePick = pickVoice(); }

export class Announcer {
  /**
   * @param who(actorId) -> { name, full, officialId, team, me } | null
   * @param teamName(team) -> string
   * @param lines  per-player custom lines from Supabase ({ [officialId]: {...} }) — override the defaults
   */
  constructor({ who, teamName, lines = {}, volume = 0.9, enabled = true, mode = '1v1' }) {
    this.who = who; this.teamName = teamName; this.lines = lines; this.mode = mode;
    this.volume = volume; this.enabled = enabled && supported() && volume > 0;
    this.queue = []; this.current = null; this.lastEnd = 0; this.lastLow = 0; this.lastJoke = 0;
    this.recent = []; this.misses = {}; this.makes = {}; this.run = { team: null, pts: 0 }; this.closeSaid = 0; this.gamePointSaid = -1;
    this.pendingAssist = null; this.dead = false;
    this._tick = setInterval(() => this._pump(), 150);
  }
  setLines(lines) { this.lines = lines || {}; }
  setEnabled(v) { this.enabled = !!v && supported() && this.volume > 0; if (!this.enabled) this.stop(); }
  stop() { this.queue = []; if (supported()) speechSynthesis.cancel(); this.current = null; }
  dispose() { this.dead = true; clearInterval(this._tick); this.stop(); }

  /** Lines for one player in a category: their custom lines (Supabase → defaults). */
  _custom(officialId, key) {
    if (!officialId) return [];
    const db = this.lines[officialId]?.[key], def = PLAYER_DEFAULTS[officialId]?.[key];
    const v = db != null ? db : def;
    return Array.isArray(v) ? v.filter(Boolean) : [];
  }
  /** Name the announcer uses: admin nickname → default nickname → first name. */
  nameOf(p) {
    if (!p) return 'He';
    const nick = (this.lines[p.officialId]?.nickname ?? PLAYER_DEFAULTS[p.officialId]?.nickname ?? '').trim();
    return nick || p.name || 'He';
  }
  /** Pick a line that hasn't been said yet — or, when they've all been used, the one said longest ago. */
  _pick(list) {
    this.used ||= new Map();
    const unused = list.filter(l => !this.used.has(l));
    const line = unused.length ? unused[Math.floor(Math.random() * unused.length)]
      : [...list].sort((a, b) => this.used.get(a) - this.used.get(b))[Math.floor(Math.random() * Math.min(2, list.length))];
    this.used.set(line, performance.now());
    return line;
  }
  _fresh(list) { this.used ||= new Map(); return list.filter(l => !this.used.has(l) || performance.now() - this.used.get(l) > 90000); }
  _fill(t, vars) { return t.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? '')); }
  /** Choose a line: the player's own lines (most of the time, when they have some) or the generic ones. */
  _line(key, p, vars = {}, customChance = 0.65) {
    // the player's own lines, unless they were all used recently (then the generic ones, so nothing repeats)
    const mine = this._fresh(this._custom(p?.officialId, key));
    const list = mine.length && (Math.random() < customChance || !GENERIC[key]) ? mine : (GENERIC[key] || this._custom(p?.officialId, key));
    if (!list?.length) return null;
    return this._fill(this._pick(list), { name: this.nameOf(p), full: p?.full || p?.name || '', team: p ? this.teamName(p.team) : '', ...vars });
  }
  say(text, prio = P.mid, energy = 1) {
    if (!this.enabled || !text || this.dead) return;
    const now = performance.now();
    if (prio <= P.low && (now - this.lastLow < 6000 || this.current || this.queue.length)) return;
    if (prio <= P.low) this.lastLow = now;
    // something much bigger just happened: cut in
    if (this.current && prio >= P.huge && prio > this.current.prio) { speechSynthesis.cancel(); this.current = null; }
    this.queue = this.queue.filter(q => q.prio >= prio && now - q.at < 2500);
    this.queue.push({ text, prio, energy, at: now });
    this.queue.sort((a, b) => b.prio - a.prio);
    this.queue = this.queue.slice(0, 2);
    this._pump();
  }
  _pump() {
    if (!this.enabled || this.current || !this.queue.length || this.dead) return;
    const now = performance.now();
    const q = this.queue[0];
    if (now - q.at > (q.prio >= P.huge ? 4000 : 2500)) { this.queue.shift(); return; } // too late to say it
    if (now - this.lastEnd < (q.prio >= P.high ? 250 : 900)) return;                       // breathe between lines
    this.queue.shift();
    const u = new SpeechSynthesisUtterance(q.text);
    if (!voicePick) voicePick = pickVoice();
    if (voicePick) u.voice = voicePick;
    u.lang = voicePick?.lang || 'en-US';
    u.volume = Math.max(0, Math.min(1, this.volume));
    u.rate = Math.min(1.35, 1.02 + 0.09 * (q.energy - 1));
    u.pitch = Math.min(1.3, 0.95 + 0.08 * (q.energy - 1));
    const done = () => { if (this.current?.u === u) { this.current = null; this.lastEnd = performance.now(); } };
    u.onend = done; u.onerror = done;
    this.current = { u, prio: q.prio };
    try { speechSynthesis.speak(u); } catch { done(); }
    setTimeout(done, 9000); // safety: some browsers never fire onend
  }

  // ---------------- game events ----------------
  /** @param state { score:[a,b], target, clockLeft (5v5, seconds left in the game), period, over, winnerTeam } */
  tipoff(home, away) { this.say(this._fill(this._pick(GENERIC.tipoff), { home, away }), P.mid, 1.4); }
  intro(p) { const l = this._custom(p?.officialId, 'intro'); if (l.length) this.say(this._fill(this._pick(l), { name: this.nameOf(p) }), P.mid, 1.3); }

  handle(events, state = {}) {
    if (!this.enabled) { this._track(events); return; }
    for (const ev of events) {
      const p = ev.actorId ? this.who(ev.actorId) : null;
      switch (ev.type) {
        case 'assist': this.pendingAssist = { passer: ev.actorId, to: ev.to, at: performance.now() }; break;
        case 'score': {
          this.misses[ev.actorId] = 0;
          const streak = (this.makes[ev.actorId] = (this.makes[ev.actorId] || 0) + 1);
          this._runAdd(p?.team, ev.value);
          const winner = state.over && state.lastScorer === ev.actorId && Math.abs((state.score?.[0] || 0) - (state.score?.[1] || 0)) <= ev.value + 1;
          if (winner && !this.winnerSaid) { this.winnerSaid = true; this._gameWinner(p, state); break; }
          if (state.over || this.winnerSaid) break; // after the final buzzer: no more play-by-play
          if (ev.kind === 'ft') break;
          const pa = this.pendingAssist && this.pendingAssist.to === ev.actorId && performance.now() - this.pendingAssist.at < 1500 ? this.who(this.pendingAssist.passer) : null;
          this.pendingAssist = null;
          if (ev.kind === 'dunk') this.say(this._line('dunk', p), P.high, 1.8);
          else if (ev.value === 3 && (ev.dist || 0) > 9.2) this.say(this._line('deep', p), P.high, 1.9);
          else if (ev.value === 3) this.say(this._line('three', p), P.mid, 1.5);
          else if (pa && Math.random() < 0.6) this.say(this._line('assist', pa, { passer: this.nameOf(pa), name: this.nameOf(p) }) || this._line('assist', p, { passer: this.nameOf(pa) }), P.mid, 1.3);
          else this.say(this._line(ev.kind === 'layup' ? 'layup' : 'bucket', p), P.low, 1.1);
          if (streak === 3 || streak === 5) setTimeout(() => this.say(this._line('hotStreak', p, { n: streak }), P.mid, 1.6), 400);
          const pts = state.points?.(ev.actorId) || 0;
          if ([20, 30, 40].some(m => pts >= m && pts - ev.value < m)) setTimeout(() => this.say(this._line('scoring', p, { n: pts }), P.mid, 1.4), 900);
          this._situation(state);
          break;
        }
        case 'miss': {
          if (ev.blocked) break;
          const n = (this.misses[ev.actorId] = (this.misses[ev.actorId] || 0) + 1);
          this.makes[ev.actorId] = 0;
          const now = performance.now();
          if (n >= 3 && now - this.lastJoke > 20000) {
            this.lastJoke = now;
            const joke = this._custom(p?.officialId, 'miss');
            this.say(joke.length && Math.random() < 0.7 ? this._fill(this._pick(joke), { name: this.nameOf(p) }) : this._line('coldStreak', p, { n }), P.mid, 1.1);
          } else if (now - this.lastJoke > 25000 && Math.random() < 0.12 && this._custom(p?.officialId, 'miss').length) {
            this.lastJoke = now; this.say(this._fill(this._pick(this._custom(p.officialId, 'miss')), { name: this.nameOf(p) }), P.low + 0.5, 1.05);
          } else if (Math.random() < 0.15) this.say(this._pick(GENERIC.miss), P.low, 1);
          break;
        }
        case 'block': this._runReset(); this.say(this._line('block', p), P.high, 1.8); break;
        case 'steal': if (Math.random() < (ev.intercept ? 0.35 : 0.5)) this.say(this._line('steal', p), P.low + 0.5, 1.5); break;
        case 'ankles': this.say(this._line('ankles', p), P.high, 2); break;
        case 'foul': if (ev.kind === 'shooting' && Math.random() < 0.4) this.say(`Foul on the shot. ${this.nameOf(this.who(ev.on))} heads to the line.`, P.low, 1); break;
      }
    }
  }
  _track(events) { for (const ev of events) if (ev.type === 'score') { this.misses[ev.actorId] = 0; } }
  _runAdd(team, v) {
    if (team == null) return;
    if (this.run.team === team) this.run.pts += v; else this.run = { team, pts: v };
    if ([6, 8, 10].includes(this.run.pts) || (this.run.pts > 10 && this.run.pts % 4 === 0)) {
      setTimeout(() => this.say(this._fill(this._pick(GENERIC.run), { team: this.teamName(team), n: this.run.pts }), P.mid, 1.5), 1200);
    }
  }
  _runReset() { /* a stop doesn't break a run by itself */ }
  _situation(state) {
    const [a, b] = state.score || [0, 0];
    const now = performance.now();
    if (state.target) {
      const lead = a >= b ? 0 : 1, top = Math.max(a, b);
      if (top >= state.target - 2 && Math.abs(a - b) <= 2 && now - this.closeSaid > 25000) { this.closeSaid = now; setTimeout(() => this.say(this._pick(GENERIC.close), P.mid, 1.4), 1500); }
      else if (top >= state.target - 1 && Math.abs(a - b) >= 1 && this.gamePointSaid !== top) { this.gamePointSaid = top; setTimeout(() => this.say(this._fill(this._pick(GENERIC.gamePoint), { team: this.teamName(lead) }), P.mid, 1.5), 1500); }
    } else if (state.clockLeft != null && state.period >= 4 && state.clockLeft < 60 && Math.abs(a - b) <= 4 && now - this.closeSaid > 20000) {
      this.closeSaid = now; setTimeout(() => this.say(this._pick(GENERIC.close), P.mid, 1.5), 1200);
    }
  }
  _gameWinner(p, state) {
    const buzzer = state.clockLeft != null && state.clockLeft < 1.5;
    const mine = this._custom(p?.officialId, 'gameWinner');
    const list = buzzer ? GENERIC.buzzer : (mine.length && Math.random() < 0.8 ? mine : GENERIC.gameWinner);
    this.say(this._fill(this._pick(list), { name: this.nameOf(p) }), P.max, 2.4);
  }
  /** After the final buzzer. */
  final({ winnerTeam, score, star, championship }) {
    const w = this.teamName(winnerTeam);
    setTimeout(() => {
      if (championship) this.say(this._fill(this._pick(GENERIC.championship), { winner: w }), P.huge, 2.2);
      else this.say(this._fill(this._pick(GENERIC.final), { winner: w, score: `${Math.max(...score)} to ${Math.min(...score)}` }), P.high, 1.3);
      if (star) setTimeout(() => this.say(this._line('bigGame', star), P.high, 1.3), 300);
    }, 2600);
  }
}
export const announcerSupported = supported;
