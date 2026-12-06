// On-screen HUD: player chip, score, shot meter, feedback, prompts, controls overlay and pause menu.
import { avatarHtml, esc, keyLabel } from '../ui/common.js';
import { calcOverall } from '../data/attributes.js';
import { displayName } from '../store.js';

/** The controls list (shown on court with H, and in the pause menu). */
function controlsRows(k) {
  const r = (label, keys) => `<div class="r"><span>${label}</span><span>${keys}</span></div>`;
  return [
    r('Move', `${k('forward')} ${k('left')} ${k('back')} ${k('right')}`),
    r('Shoot — hold, release in the green', k('shoot')),
    r('Dunk — hold Shoot at the rim', k('shoot')),
    r('Layup / floater', k('finish')),
    r('Jump / contest · rebound when the ball is loose', k('jump')),
    r('Crossover', k('cross')),
    r('Hesitation', k('hesi')),
    r('Step-back', k('stepback')),
    r('Spin move · without the ball: set a screen', k('spin')),
    r('Spin dribble (keeps dribbling)', k('dspin')),
    r('Euro step (with the ball)', k('euro')),
    r('Behind the back', k('btb')),
    r('Between the legs', k('btl')),
    r('Defensive stance — hold: hands out, slows the ball handler', k('defend')),
    r('Pass to teammate #1 / #2 / #3 / #4 (number over their head)', '<kbd>1</kbd>–<kbd>4</kbd>'),
    r('Quick pass (to the teammate you point at)', k('freeThrow')),
    r('Pump fake: quick tap of Shoot', k('shoot')),
    r('Steal (on defense)', k('steal')),
    r('Post up (hold, with the ball near the rim)', k('steal')),
    r('…then hook / drop step / spin / shimmy / fade', `${k('shoot')} ${k('cross')} ${k('spin')} ${k('hesi')} ${k('stepback')}`),
    r('Shift lock on/off', k('shiftLock')),
    r('Camera', k('camera')),
    r('Free-throw line (Shootaround practice)', k('freeThrow')),
    r('Check ball (1v1)', k('shoot')),
    r('Pause', '<kbd>Esc</kbd>'),
  ].join('');
}

export class Hud {
  constructor(root, player, settings, handlers) {
    const mode = handlers.mode || 'shootaround';
    this.settings = settings;
    this.handlers = handlers;
    const kb = settings.keybinds;
    const k = (a) => `<kbd>${esc(keyLabel(kb[a]))}</kbd>`;
    const el = document.createElement('div');
    el.className = 'hud';
    el.innerHTML = `
      <div class="hud-player">${avatarHtml(player)}<div><b>${esc(displayName(player))}</b><small>#${esc(player.number)} · ${esc(player.position)} · ${calcOverall(player.attributes, player.position)} OVR <span class="hud-lv" id="hud-lv">Lv 1</span></small><div class="energy" title="Sprint energy"><i></i></div><div class="energy xp" title="XP to next level"><i id="hud-xp" style="background:linear-gradient(90deg,#ff9a3c,#ffd166)"></i></div></div></div>
      <div class="hud-match ${['shootaround', 'defender'].includes(mode) ? 'hidden' : ''}">
        <div class="side you"><small data-m="you">YOU</small><b data-m="s0">0</b></div>
        <div class="mid"><small data-m="to">TO 21</small><b data-m="clock">24</b><small>SHOT CLOCK</small></div>
        <div class="side them"><small data-m="them">CPU</small><b data-m="s1">0</b></div>
      </div>
      <div class="callout"></div>
      <div class="gameover hidden"><div class="panel">
        <h2 data-g="title">You win!</h2>
        <div class="go-score" data-g="score">21 – 15</div>
        <p class="muted" data-g="line"></p>
        <p data-g="xp" style="color:var(--accent);font-weight:700"></p>
        <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap">
          <button class="btn primary" data-h="restart">Play again</button>
          <button class="btn" data-h="quit">Main menu</button>
        </div>
      </div></div>
      <div class="hud-score ${['shootaround', 'defender'].includes(mode) ? '' : 'hidden'}">
        <div class="pts"><b data-s="pts">0</b><small>Points</small></div>
        <div><b data-s="fg">0/0</b><small>FG</small></div>
        <div><b data-s="tp">0/0</b><small>3PT</small></div>
        <div><b data-s="ft">0/0</b><small>FT</small></div>
        <div><b data-s="streak">0</b><small>Streak</small></div>
      </div>
      <div class="hud-btns"><button class="btn small" data-h="help">? Controls</button><button class="btn small" data-h="pause">❚❚ Pause</button></div>
      <div class="meter hidden"><div class="zone"></div><div class="zone dark"></div><div class="fill"></div></div>
      <div class="feedback"><div class="big"></div><div class="sub"></div></div>
      <div class="prompt hidden"></div>
      <div class="controls ${settings.showControls ? '' : 'hidden'}">
        <h4>Controls</h4>
        ${controlsRows(k)}
        <div class="r"><span>Hide this</span><span>${k('help')}</span></div>
      </div>
      <div class="shiftlock hidden"><span class="cross"></span></div>
      <div class="sl-pill" title="Shift lock">Shift Lock <b>OFF</b> <kbd>${esc(keyLabel(kb.shiftLock))}</kbd></div>
      <div class="hud-hint">${handlers.hint || (mode === '1v1' ? '1v1 vs CPU · 2s and 3s · make it take it, check it up top · stepping out = turnover · take it back after a stop · win by 2' : mode === 'defender' ? 'Shootaround with a CPU defender' : 'Shootaround · walk over a loose ball to pick it up')}</div>
      <div class="pause hidden">
        <div class="panel">
          <h2>Paused</h2>
          <button class="btn primary" data-h="resume">Resume</button>
          <button class="btn" data-h="restart">Restart session</button>
          <button class="btn" data-h="settings">Settings (controls)</button>
          <button class="btn" data-h="quit">Quit to menu</button>
          <p class="muted" style="font-size:12px;margin:6px 0 0">Your makes and misses are saved as you play.</p>
          <details class="pause-controls"><summary>Controls</summary>${controlsRows(k)}</details>
        </div>
      </div>`;
    root.appendChild(el);
    this.el = el;
    this.$ = (s) => el.querySelector(s);
    this.meter = this.$('.meter');
    this.fb = this.$('.feedback');
    this.prompt = this.$('.prompt');
    this.controls = this.$('.controls');
    this.pauseEl = this.$('.pause');
    this.energy = this.$('.energy i');
    this.meterHold = 0;
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-h]');
      if (!b) return;
      const h = b.dataset.h;
      if (h === 'help') this.toggleControls();
      else handlers[h]?.();
    });
  }

  setLevel(lv) {
    this.$('#hud-lv').textContent = `Lv ${lv.level}`;
    this.$('#hud-xp').style.width = `${Math.round(lv.progress * 100)}%`;
  }
  callout(text, kind = 'info') {
    const el = this.$('.callout');
    el.textContent = text; el.className = `callout show ${kind}`;
    clearTimeout(this._coT); this._coT = setTimeout(() => el.classList.remove('show'), 1600);
  }
  updateMatch(m) {
    const set = (k, v) => { const n = this.$(`[data-m="${k}"]`); if (n.textContent !== String(v)) n.textContent = v; };
    set('you', m.you.toUpperCase()); set('them', m.them.toUpperCase());
    set('s0', m.score[0]); set('s1', m.score[1]); set('to', m.label || `FIRST TO ${m.to}${m.winBy2 ? ' · WIN BY 2' : ''}`);
    set('clock', Math.max(0, Math.ceil(m.clock)));
    this.$('.hud-match .you').classList.toggle('poss', m.possession === 0);
    this.$('.hud-match .them').classList.toggle('poss', m.possession === 1);
    this.$('[data-m="clock"]').classList.toggle('low', m.clock < 5);
  }
  showGameOver(g) {
    const el = this.$('.gameover');
    el.querySelector('[data-g="title"]').textContent = g.won ? `${g.you} wins!` : `${g.them} wins`;
    el.querySelector('[data-g="score"]').textContent = `${g.score[0]} – ${g.score[1]}`;
    if (g.html) el.querySelector('[data-g="line"]').innerHTML = g.html; else el.querySelector('[data-g="line"]').textContent = g.line;
    el.querySelector('[data-g="xp"]').textContent = g.xp != null ? `+${g.xp} XP for ${g.won ? 'the win' : 'playing'}` : (g.note || '');
    if (g.restartLabel) el.querySelector('[data-h="restart"]').textContent = g.restartLabel;
    el.querySelector('[data-h="restart"]').hidden = !!g.noRestart;
    el.classList.remove('hidden');
  }
  hideGameOver() { this.$('.gameover').classList.add('hidden'); }
  setShiftLock(on) {
    this.$('.shiftlock').classList.toggle('hidden', !on);
    const p = this.$('.sl-pill'); p.classList.toggle('on', on); p.querySelector('b').textContent = on ? 'ON' : 'OFF';
  }
  toggleControls() { this.controls.classList.toggle('hidden'); }
  setPaused(p) { this.pauseEl.classList.toggle('hidden', !p); }

  updateStats(s) {
    const set = (k, v) => { const n = this.$(`[data-s="${k}"]`); if (n.textContent !== String(v)) n.textContent = v; };
    set('pts', s.pts); set('fg', `${s.fgm}/${s.fga}`); set('tp', `${s.tpm}/${s.tpa}`); set('ft', `${s.ftm}/${s.fta}`); set('streak', s.streak);
  }

  setEnergy(e) { this.energy.style.width = `${Math.round(e * 100)}%`; }

  /** Meter next to the player. screen = {x,y} in px or null. */
  updateMeter(act, screen, dt) {
    const m = this.meter;
    if (act && (act.type === 'jumpshot' || act.type === 'freethrow') && screen) {
      if (!act.released) {
        m.classList.remove('hidden', 'green');
        const z = act.meter;
        const zone = this.$('.meter .zone'), dark = this.$('.meter .zone.dark');
        zone.style.bottom = `${(z.target - z.window) * 100}%`;
        zone.style.height = `${z.window * 2 * 100}%`;
        dark.style.bottom = `${(z.target - z.dark) * 100}%`;
        dark.style.height = `${Math.max(0.6, z.dark * 2 * 100)}%`;
        this.$('.meter .fill').style.height = `${Math.min(1, act.fill || 0) * 100}%`;
        this.meterHold = 0.7;
      }
    }
    if (this.meterHold > 0) {
      this.meterHold -= dt;
      if (screen) { m.style.left = `${screen.x + 70}px`; m.style.top = `${screen.y}px`; }
      if (this.meterHold <= 0) m.classList.add('hidden');
    }
  }
  meterResult(fill, green) {
    this.$('.meter .fill').style.height = `${Math.min(1, fill) * 100}%`;
    this.meter.classList.toggle('green', green);
    this.meterHold = 0.7;
  }

  feedback(big, sub, cls, ms = 1400) {
    clearTimeout(this._fbT);
    this.fb.className = `feedback show ${cls}`;
    this.fb.querySelector('.big').textContent = big;
    this.fb.querySelector('.sub').textContent = sub || '';
    this._fbT = setTimeout(() => this.fb.classList.remove('show'), ms);
  }

  setPrompt(html) {
    if (!html) { this.prompt.classList.add('hidden'); return; }
    if (this.prompt.innerHTML !== html) this.prompt.innerHTML = html;
    this.prompt.classList.remove('hidden');
  }

  dispose() { clearTimeout(this._fbT); this.el.remove(); }
}
