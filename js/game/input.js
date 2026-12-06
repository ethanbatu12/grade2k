// Input sources. Anything with poll() -> command can drive a player in GameSim:
//   KeyboardMouseInput (this file), a future CpuInput (Stage 2), or a NetworkInput (online play).
// Command shape (world space, see sim.js EMPTY_COMMAND):
//   { moveX, moveZ, sprint, jump, shoot, finish, freeThrow }
// `shoot` is held-state; jump/finish/freeThrow are one-shot presses.

const norm = (c) => ({ ShiftRight: 'ShiftLeft', MetaRight: 'MetaLeft', ControlRight: 'ControlLeft', AltRight: 'AltLeft' }[c] || c);

export class KeyboardMouseInput {
  /**
   * @param {HTMLElement} target   element that receives mouse clicks (the game canvas)
   * @param {object} binds         action -> code ('KeyW', 'Mouse0', ...)
   * @param {() => number} getCameraYaw  so W always means "away from the camera"
   */
  constructor(target, binds, getCameraYaw) {
    this.binds = Object.fromEntries(Object.entries(binds).map(([a, c]) => [a, norm(c)]));
    this.getCameraYaw = getCameraYaw;
    this.down = new Set();
    this.pressed = new Set();   // edges since the last poll
    this.enabled = true;
    this.onAction = null;       // optional callback for UI actions (camera, help)

    // Left/right modifier keys count as the same key (either Shift sprints, either ⌘ toggles shift lock).
    this.duringMeta = new Set(); // keys pressed while ⌘ was down (macOS never sends their keyup)
    this._kd = (e) => {
      if (!this.enabled) return;
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return; // typing in a box (chat)
      if (e.code === 'Escape') return;
      const code = norm(e.code);
      if (this._isBound(code)) e.preventDefault();
      if (e.metaKey && code !== 'MetaLeft') this.duringMeta.add(code);
      if (!this.down.has(code)) this._press(code);
      this.down.add(code);
    };
    // On a Mac, keys pressed while Cmd is held never send keyup, so drop those when Cmd goes up.
    this._ku = (e) => {
      const code = norm(e.code);
      if (code === 'MetaLeft') { this.duringMeta.forEach(c => this.down.delete(c)); this.duringMeta.clear(); }
      this.down.delete(code);
    };
    this._md = (e) => {
      if (!this.enabled) return;
      const code = `Mouse${e.button}`;
      if (this._isBound(code)) e.preventDefault();
      this._press(code);
      this.down.add(code);
    };
    this._mu = (e) => this.down.delete(`Mouse${e.button}`);
    this._blur = () => this.down.clear();
    this._ctx = (e) => e.preventDefault();

    window.addEventListener('keydown', this._kd);
    window.addEventListener('keyup', this._ku);
    target.addEventListener('mousedown', this._md);
    window.addEventListener('mouseup', this._mu);
    window.addEventListener('blur', this._blur);
    target.addEventListener('contextmenu', this._ctx);
    this.target = target;
  }

  _isBound(code) { return Object.values(this.binds).includes(code); }
  _press(code) {
    this.pressed.add(code);
    if (this.onAction) for (const a of ['camera', 'help', 'shiftLock']) if (this.binds[a] === code) this.onAction(a);
  }
  _held(action) { return this.down.has(this.binds[action]); }
  _hit(action) { return this.pressed.has(this.binds[action]); }

  poll() {
    let f = 0, r = 0;
    if (this.enabled) {
      if (this._held('forward')) f += 1;
      if (this._held('back')) f -= 1;
      if (this._held('right')) r += 1;
      if (this._held('left')) r -= 1;
    }
    // camera-relative -> world. Camera looks along (sin yaw, cos yaw); its right is (-cos, sin).
    const yaw = this.getCameraYaw();
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = -Math.cos(yaw), rz = Math.sin(yaw);
    let mx = fx * f + rx * r, mz = fz * f + rz * r;
    const l = Math.hypot(mx, mz);
    if (l > 1) { mx /= l; mz /= l; }
    const cmd = {
      moveX: mx, moveZ: mz,
      sprint: this.enabled && this._held('sprint'),
      jump: this.enabled && this._hit('jump'),
      shoot: this.enabled && this._held('shoot'),
      finish: this.enabled && this._hit('finish'),
      freeThrow: this.enabled && this._hit('freeThrow'),
      defend: this.enabled && this._held('defend'),
      steal: this.enabled && this._hit('steal'),
      post: this.enabled && this._held('steal'), // same key: with the ball, hold it to post up
      move: this.enabled ? (['cross', 'btl', 'btb', 'spin', 'dspin', 'hesi', 'stepback', 'euro'].find(m => this._hit(m)) || null) : null,
      face: this.getFacing ? this.getFacing() : null, // shift lock: face where the camera aims
      human: true, // a person: E at the rim = dunk only, G = layups / floaters only (CPU keeps the old auto-finish)
    };
    // a quick tap of shoot between two polls still counts as held for this tick
    if (this.enabled && this._hit('shoot')) cmd.shoot = true;
    this.pressed.clear();
    return cmd;
  }

  setEnabled(v) { this.enabled = v; if (!v) { this.down.clear(); this.pressed.clear(); } }

  dispose() {
    window.removeEventListener('keydown', this._kd);
    window.removeEventListener('keyup', this._ku);
    this.target.removeEventListener('mousedown', this._md);
    window.removeEventListener('mouseup', this._mu);
    window.removeEventListener('blur', this._blur);
    this.target.removeEventListener('contextmenu', this._ctx);
  }
}
