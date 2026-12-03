// Tiny synthesized sound effects (Web Audio) — no audio files.
export class Sfx {
  constructor(volume = 0.7) {
    this.volume = volume;
    this.ctx = null;
    this.last = {};
  }
  _ctx() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(this.ctx.destination);
      this.noiseBuf = this.ctx.createBuffer(1, this.ctx.sampleRate * 0.5, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  }
  unlock() { this._ctx(); }
  _throttle(name, ms) {
    const now = performance.now();
    if (this.last[name] && now - this.last[name] < ms) return true;
    this.last[name] = now; return false;
  }
  _tone(freq, dur, type = 'sine', gain = 0.5, slide = 0) {
    const c = this._ctx(); if (!c || this.volume <= 0) return;
    const t = c.currentTime;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t + dur);
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + dur + 0.02);
  }
  _noise(dur, freq, q, gain) {
    const c = this._ctx(); if (!c || this.volume <= 0) return;
    const t = c.currentTime;
    const s = c.createBufferSource(); s.buffer = this.noiseBuf;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(this.master); s.start(t); s.stop(t + dur);
  }
  play(type, data = {}) {
    switch (type) {
      case 'dribble': if (!this._throttle('d', 60)) { this._tone(140, 0.09, 'sine', 0.5, 0.5); this._noise(0.04, 900, 2, 0.15); } break;
      case 'floor': if (!this._throttle('f', 50)) { const k = Math.min(1, (data.speed || 3) / 7); this._tone(130, 0.12, 'sine', 0.55 * k, 0.5); this._noise(0.05, 800, 2, 0.2 * k); } break;
      case 'rim': if (!this._throttle('r', 60)) { const k = Math.min(1, (data.speed || 3) / 6); this._tone(720, 0.35, 'triangle', 0.22 * k, 0.97); this._tone(1180, 0.25, 'sine', 0.1 * k); this._noise(0.06, 2500, 4, 0.2 * k); } break;
      case 'board': if (!this._throttle('b', 60)) { this._tone(220, 0.16, 'square', 0.12, 0.6); this._noise(0.08, 1200, 1, 0.3); } break;
      case 'swish': this._noise(0.32, 4200, 0.7, 0.35); break;
      case 'green': this._tone(880, 0.12, 'sine', 0.25); setTimeout(() => this._tone(1320, 0.22, 'sine', 0.25), 70); break;
      case 'dunk': this._tone(90, 0.25, 'sine', 0.6, 0.6); this._tone(520, 0.5, 'triangle', 0.18, 0.95); break;
      case 'land': if (!this._throttle('l', 120)) this._noise(0.06, 500, 1.5, 0.12); break;
      case 'score': this._tone(660, 0.08, 'sine', 0.12); break;
    }
  }
  dispose() { try { this.ctx?.close(); } catch {} }
}
