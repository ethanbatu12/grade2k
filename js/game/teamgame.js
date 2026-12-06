// Team game screen: 1v1 / 2v2 / 3v3 (half court) and 5v5 (full court), played locally vs CPUs or online.
//   role 'local'  — this browser runs everything (you + CPU teammates/opponents)
//   role 'host'   — this browser runs the official game: applies everyone's controls, sends the state out
//   role 'client' — sends your controls to the host and draws the state it sends back
//   role 'replay' — plays back recorded game state (a highlight): draws it exactly like a client would
import * as THREE from 'three';
import { GameSim, EMPTY_COMMAND } from './sim.js';
import { TeamBrain } from './teamai.js';
import { HalfCourtTeamMatch, FullCourtMatch } from './teammatch.js';
import { KeyboardMouseInput } from './input.js';
import { buildArena, animateNets } from './court.js';
import { buildCharacter } from './character/rig.js';
import { CharacterAnimator } from './character/animator.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ballTexture, ballMaterial } from './textures.js';
import { Hud } from './hud.js';
import { Sfx } from './sfx.js';
import { BALL, SIM_HZ, ARENA, GRAVITY } from './constants.js';
import { getSettings, displayName, updateStats, addXp, getProg } from '../store.js';
import { levelFromXp, DUNK_PACKAGES, DRIBBLE_MOVES } from '../data/levels.js';
import { toast, keyLabel, esc } from '../ui/common.js';
import { Announcer } from './announcer.js';
import { HighlightRecorder } from './highlights.js';
import { prepareMixamoBody, attachMixamoBody } from './mixamo.js';

// the follow camera sits farther back with a longer (narrower) lens: same framing, but much less of the
// near-big / far-small stretch — otherwise the player you control (closest to the camera) looks taller than
// everyone else, even players who are really taller
const CAM_DIST = { close: 6.8, default: 9.5, far: 12.5 };
const FOLLOW_FOV = 34, WIDE_FOV = 58;
export const TEAM_COLORS = [{ jersey: '#1d4ed8', jerseyAccent: '#ffffff' }, { jersey: '#dc2626', jerseyAccent: '#111827' }];
const SNAP_HZ = { '1v1': 20, '2v2': 15, '3v3': 12, '5v5': 10 };
const NET_EVENTS = new Set(['poster', 'screened', 'screenFought', 'screenSet', 'shot', 'score', 'miss', 'block', 'steal', 'stealMiss', 'pass', 'catch', 'assist', 'ankles', 'violation', 'foul', 'bite', 'pumpfake', 'swish', 'rim', 'board', 'dunk', 'euroBeat', 'fumble', 'dribbleMove', 'pickup']);

/**
 * @param opts { mode, roster:[{slot, team, kind:'human'|'cpu', cid, name, userId, playerId, build}], mySlot,
 *               role, net, config:{ to, quarterLen, diff }, matchKey, onExit(), onResult(result) }
 */
export async function startTeamGame(app, opts) {
  const { mode, roster, role, net } = opts;
  const cfg = opts.config || {};
  const settings = getSettings();
  const isReplay = role === 'replay';
  const isClient = role === 'client' || isReplay;
  const mySlot = opts.mySlot;
  const spectate = !!opts.spectate && role === 'local';   // watching two CPUs play (nobody is controlled)
  const watch = isReplay || spectate;
  const teamName = (t) => opts.teamNames?.[t] || (t ? 'Red' : 'Blue');

  app.innerHTML = `<div class="game-root"><div class="loading">Loading court…</div></div>`;
  const root = app.querySelector('.game-root');
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ antialias: settings.quality === 'high', powerPreference: 'high-performance' }); }
  catch { root.innerHTML = `<div class="loading"><div class="error-box">3D graphics (WebGL) aren't available in this browser.<br><br><button class="btn" onclick="location.hash='#/'">Back</button></div></div>`; return; }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, settings.quality === 'high' ? 2 : 1));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = settings.shadows; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  renderer.domElement.className = 'three';
  root.innerHTML = ''; root.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOLLOW_FOV, window.innerWidth / window.innerHeight, 0.05, 300);
  const { nets, keyLight } = buildArena(scene, renderer, settings);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex; scene.environmentIntensity = 0.35;

  // ---------- simulation (everyone builds the same one; only the host/local steps it) ----------
  const players = roster.map(r => ({ ...r.build, baseId: r.build.id, id: `s${r.slot}`, team: r.team, appearance: { ...(r.build.appearance || {}), ...TEAM_COLORS[r.team] } }));
  const humans = new Set(roster.filter(r => r.kind === 'human').map(r => `s${r.slot}`));
  let sim, match, brains;
  function newGame() {
    sim = new GameSim({ players, halfCourt: mode !== '5v5' });
    sim.kotc = !!cfg.kotc;   // King of the Court: 1s and 2s
    match = isClient ? null : mode === '5v5' ? new FullCourtMatch(sim, { quarterLen: cfg.quarterLen || 150, humans }) : new HalfCourtTeamMatch(sim, { to: cfg.to || 11, humans });
    if (isClient) { sim.halfCourt = mode !== '5v5'; if (mode === '5v5') sim.attack = { 0: 1, 1: -1 }; }
    brains = isClient ? [] : roster.filter(r => r.kind === 'cpu').map(r => ({ slot: r.slot, brain: new TeamBrain(sim, sim.actors[r.slot], { difficulty: cfg.diff || 'pro', match }) }));
  }
  newGame();
  // watching: the camera and HUD follow whoever has the ball
  let focusI = mySlot;
  let me = () => { if (spectate) { const i = sim.actors.findIndex(a => a.hasBall); if (i >= 0) focusI = i; return sim.actors[focusI]; } return sim.actors[mySlot]; };
  const myRow = roster[mySlot];
  // play log (Admin Dashboard): this account started a game with this player, in this mode
  if (!watch) {
    const where = role === 'local' ? 'vs CPU' : 'online';
    const logMode = opts.logMode || (cfg.kotc ? `King of the Court · ${where}` : `${mode} · ${where}`);
    const opps = roster.filter(r => r.team !== myRow.team).map(r => r.name || displayName(r.build || {})).join(', ');
    import('../cloud/cloud.js').then(m => m.logPlay({ playerId: myRow.playerId || myRow.build?.id || null, playerName: displayName(myRow.build || {}) || myRow.name || '', mode: logMode, opponent: opps, matchKey: role === 'local' ? null : opts.matchKey, team: myRow.team })).catch(() => {});
  }

  // ---------- models ----------
  const mkBlob = (H) => { const m = new THREE.Mesh(new THREE.CircleGeometry(H * 0.2, 24), new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.3, depthWrite: false })); m.rotation.x = -Math.PI / 2; return m; };
  const views = players.map((p, i) => {
    const ch = buildCharacter(p, { shadows: settings.shadows && players.length <= 4, detail: settings.quality === 'high' && players.length <= 6 ? 'high' : 'low' });
    const v = { char: ch, anim: new CharacterAnimator(ch, p), blob: mkBlob(ch.dims.H), H: ch.dims.H };
    scene.add(ch.root, v.blob);
    return v;
  });
  // Mixamo bodies (Settings → Mixamo): the game's own animations drive realistic Mixamo characters
  try {
    if (await prepareMixamoBody({ players })) for (let i = 0; i < views.length; i++) await attachMixamoBody(views[i].char, players[i], { mine: i === mySlot && !watch, shadows: settings.shadows && players.length <= 4 });
  } catch (e) { console.warn('mixamo', e); }
  // name tags over teammates / opponents
  const tags = document.createElement('div'); tags.className = 'name-tags'; root.appendChild(tags);
  // pass numbers: my teammates are 1, 2, 3, 4 (roster order) — press that number to pass to them
  const passSlots = roster.map((r, i) => i).filter(i => i !== mySlot && roster[i].team === roster[mySlot].team);
  const jersey = (r) => { const n = r.build?.number; return n == null || n === '' ? '' : `#${n} `; };
  const tagEls = roster.map((r, i) => {
    const t = document.createElement('div'); t.className = `ntag t${r.team} ${i === mySlot ? 'me' : ''}`;
    const pn = passSlots.indexOf(i);
    if (pn >= 0) { const b = document.createElement('span'); b.className = 'pnum'; b.textContent = pn + 1; t.appendChild(b); }
    t.appendChild(document.createTextNode(i === mySlot && !watch ? `YOU ${jersey(r)}`.trim() : jersey(r) + (r.name || displayName(r.build))));
    tags.appendChild(t); return t;
  });
  const ballMesh = new THREE.Mesh(new THREE.SphereGeometry(BALL.r, 32, 20), ballMaterial());
  ballMesh.castShadow = settings.shadows; scene.add(ballMesh);
  const ballShadow = new THREE.Mesh(new THREE.CircleGeometry(BALL.r * 1.1, 16), new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.35, depthWrite: false }));
  ballShadow.rotation.x = -Math.PI / 2; scene.add(ballShadow);

  // ---------- camera (same feel as the 1v1 camera) ----------
  let camMode = spectate ? 'broadcast' : 'follow', camYaw = me().facing, camPitch = 0.42, shiftLock = false, camInit = false;
  const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
  const dist = CAM_DIST[settings.cameraDistance] || CAM_DIST.default;
  function updateCamera(dt) {
    const a = me(), h = sim.targetHoop(a), p = a.pos;
    const toHoop = Math.hypot(h.x - p.x, h.z - p.z);
    let wantPos, wantLook;
    if (camMode === 'follow' && shiftLock) {
      const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
      wantPos = new THREE.Vector3(p.x - fx * dist * Math.cos(camPitch * 0.6), 0.9 + dist * 0.6 * Math.sin(camPitch) + p.y * 0.5, p.z - fz * dist * Math.cos(camPitch * 0.6));
      wantLook = new THREE.Vector3(p.x + fx * 4, 1.5 + p.y * 0.4 - (camPitch - 0.42) * 2, p.z + fz * 4);
    } else if (camMode === 'follow') {
      const w = Math.max(0, Math.min(1, (4.5 - toHoop) / 3)) * 2.5;
      const want = Math.atan2((h.x - p.x) / Math.max(toHoop, 0.01) + h.side * w, (h.z - p.z) / Math.max(toHoop, 0.01));
      let d = want - camYaw; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      camYaw += d * Math.min(1, dt * 3);
      const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
      wantPos = new THREE.Vector3(p.x - fx * dist, 1.0 + dist * 0.25 + p.y * 0.5, p.z - fz * dist);
      wantLook = new THREE.Vector3(p.x + fx * 3.5, 1.5 + p.y * 0.4, p.z + fz * 3.5);
    } else {
      camYaw = 0;
      wantPos = new THREE.Vector3(p.x * 0.8, mode === '5v5' ? 9 : 6.5, -16.5);
      wantLook = new THREE.Vector3(p.x * 0.9, 1.2, p.z * 0.5);
    }
    wantPos.x = Math.max(-14.6, Math.min(14.6, wantPos.x));
    wantPos.z = Math.max(-ARENA.halfZ - 6, Math.min(ARENA.halfZ - 0.5, wantPos.z));
    if (!camInit) { camPos.copy(wantPos); camLook.copy(wantLook); camInit = true; }
    camPos.lerp(wantPos, shiftLock ? 1 : Math.min(1, dt * 6));
    camLook.lerp(wantLook, shiftLock ? 1 : Math.min(1, dt * 8));
    camera.position.copy(camPos); camera.lookAt(camLook);
    const fov = camMode === 'follow' ? FOLLOW_FOV : WIDE_FOV;
    if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
  }

  // ---------- input / HUD / sound ----------
  const input = new KeyboardMouseInput(renderer.domElement, settings.keybinds, () => camYaw);
  const sfx = new Sfx(settings.volume);
  let paused = false;
  const setPaused = (v) => { if (role !== 'local') { paused = false; hud.setPaused(v); input.setEnabled(!v); return; } paused = v; hud.setPaused(v); input.setEnabled(!v); if (v && document.pointerLockElement) document.exitPointerLock?.(); };
  const label = { '1v1': '1v1', '2v2': '2v2', '3v3': '3v3', '5v5': '5v5' }[mode];
  const hint = isReplay ? '' : opts.hint ? opts.hint : mode === '5v5' ? `5v5 full court · ${role === 'local' ? 'vs CPU' : 'online'} · 1-4 pass to a teammate's number · 4 quarters, fouls, shot clock`
    : `${label} half court · ${role === 'local' ? 'vs CPU' : 'online'} · ${label === '1v1' ? '' : `1-${label === '2v2' ? 1 : 2} pass to a teammate's number · `}make it take it · take it back after a stop · win by 2`;
  const hud = new Hud(root, myRow.build, settings, {
    mode: label, hint,
    pause: () => setPaused(true), resume: () => setPaused(false),
    restart: () => { if (opts.onRestart) opts.onRestart(); else if (role === 'local') { newGame(); gameOver = false; hud.hideGameOver(); setPaused(false); } else exit(); },
    settings: () => exit('#/settings'),
    quit: () => exit(),
  });
  hud.setLevel(levelFromXp(opts.xp ?? getProg(myRow.playerId || myRow.build.id).xp));

  // ---------- announcer (spoken play-by-play) ----------
  /** Who is this actor? (name the announcer uses, their official player id for custom lines, team) */
  function who(id) {
    const i = sim.actors.findIndex(a => a.id === id); if (i < 0) return null;
    const r = roster[i], b = r.build || {};
    const name = r.kind === 'cpu' ? (b.nickname || b.name || 'the CPU') : (b.nickname || b.name || r.name || 'Player');
    return { name, full: b.name || name, officialId: b.id || r.playerId || null, team: r.team, slot: i };
  }
  const annOn = settings.announcer !== false && opts.announce !== false && (settings.announcerVolume ?? 0.9) > 0;
  let announcer = annOn ? new Announcer({ who, teamName, lines: opts.lines || {}, volume: settings.announcerVolume ?? 0.9, mode }) : null;
  if (announcer && !opts.lines) import('../cloud/career.js').then(m => m.loadAnnouncerLines()).then(l => announcer?.setLines(l)).catch(() => {});
  if (announcer && !isReplay) setTimeout(() => {
    announcer?.tipoff(teamName(0), teamName(1));
    if (opts.introSlot != null) setTimeout(() => announcer?.intro(who(sim.actors[opts.introSlot]?.id)), 3500);
  }, 1200);
  function announceState(events) {
    const scores = events.filter(e => e.type === 'score');
    const lastScorer = scores.length ? scores[scores.length - 1].actorId : null;
    const ms = isClient ? lastSnap?.m : null;
    const score = isClient ? (ms?.hud?.score || [0, 0]) : [...match.score];
    const over = isReplay ? (['winner', 'buzzer'].includes(opts.replay?.kind) && lastScorer === sim.actors[opts.replay.focusSlot]?.id && scores.length > 0)
      : !isClient && !!match.over;
    const full = mode === '5v5';
    return {
      score, over, lastScorer, target: full ? null : (cfg.to || 11),
      clockLeft: full && !isClient ? (match.period >= 4 ? match.gameClock : null) : null, period: full && !isClient ? match.period : null,
      points: (id) => sim.actors.find(a => a.id === id)?.stats?.pts || 0,
    };
  }

  // ---------- highlights: record the real game state, cut clips around big moments ----------
  const recorder = opts.record && !isClient ? new HighlightRecorder({ who }) : null;
  const clockText = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  function recordCtx(evs) {
    const scores = evs.filter(e => e.type === 'score');
    const full = mode === '5v5', h = match.hud();
    return { score: [...match.score], label: full ? h.label : `${clockText(sim.time)} into the game`, gameOver: !!match.over,
      lastScorer: scores.length ? scores[scores.length - 1].actorId : null,
      clockLeft: full && match.period >= 4 ? match.gameClock : null, quarterLeft: full ? match.gameClock : null };
  }

  // ---------- replay playback (a saved highlight) ----------
  const rp = isReplay ? opts.replay : null;
  let rpT = 0, rpI = -1, rpSpeed = 1, rpDone = false, replayBar = null;
  function replayTick(dt) {
    if (paused || !rp) return;
    rpT += dt * rpSpeed;
    while (rpI + 1 < rp.frames.length && rp.frames[rpI + 1].t <= rpT) {
      rpI++;
      const f = rp.frames[rpI];
      lastSnap = { s: f.s, m: f.m, ev: f.ev || [] }; snapAt = performance.now();
      applySnapEvents(lastSnap);
    }
    if (!rpDone && rpT > rp.frames[rp.frames.length - 1].t + 0.8) { rpDone = true; replayBar?.classList.add('done'); }
  }
  function restartReplay() { rpT = 0; rpI = -1; rpDone = false; clientTick.applied = null; lastSnap = null; announcer?.stop(); replayBar?.classList.remove('done'); }
  if (isReplay) {
    hud.controls?.classList.add('hidden');
    replayBar = document.createElement('div');
    replayBar.className = 'replay-bar';
    replayBar.innerHTML = `<span class="rb-tag">▶ REPLAY</span><b>${esc(opts.replayTitle || 'Highlight')}</b>
      <button class="btn small" data-r="again">↺ Watch again</button><button class="btn small" data-r="slow">½ Slow-mo</button>
      ${opts.replayActions || ''}<button class="btn small" data-r="close">✕ Close</button>`;
    root.appendChild(replayBar);
    replayBar.addEventListener('click', (e) => {
      const b = e.target.closest('[data-r]'); if (!b) return;
      if (b.dataset.r === 'again') restartReplay();
      if (b.dataset.r === 'slow') { rpSpeed = rpSpeed === 1 ? 0.5 : 1; b.classList.toggle('primary', rpSpeed < 1); }
      if (b.dataset.r === 'close') exit();
      opts.onReplayAction?.(b.dataset.r, b);
    });
  }
  const lockMouse = () => { try { const r = renderer.domElement.requestPointerLock?.({ unadjustedMovement: true }); r?.catch?.(() => { try { renderer.domElement.requestPointerLock?.()?.catch?.(() => {}); } catch {} }); } catch {} };
  const setShiftLock = (on) => { shiftLock = on; hud.setShiftLock(on); if (on) { camMode = 'follow'; camYaw = me().facing; lockMouse(); } else if (document.pointerLockElement) document.exitPointerLock?.(); };
  let hadLock = false;
  const onLockChange = () => { if (document.pointerLockElement) { hadLock = true; return; } if (hadLock && shiftLock) { shiftLock = false; hud.setShiftLock(false); } hadLock = false; };
  const onMouseMove = (e) => { if (!shiftLock || paused) return; camYaw -= e.movementX * 0.0042 * (settings.mouseSens || 1); camPitch = Math.max(0.05, Math.min(1.1, camPitch + e.movementY * 0.003 * (settings.mouseSens || 1))); };
  document.addEventListener('pointerlockchange', onLockChange);
  window.addEventListener('mousemove', onMouseMove);
  const onCanvasClick = () => { if (shiftLock && !document.pointerLockElement) lockMouse(); };
  renderer.domElement.addEventListener('click', onCanvasClick);
  input.getFacing = () => (shiftLock ? camYaw : null);
  input.onAction = (a) => {
    if (a === 'shiftLock') setShiftLock(!shiftLock);
    if (a === 'help') hud.toggleControls();
    if (a === 'camera') { camMode = camMode === 'follow' ? 'broadcast' : 'follow'; if (camMode === 'follow') camYaw = me().facing; }
  };
  let passPick = null; // teammate picked with a number key, sent with the next command
  const onKey = (e) => {
    sfx.unlock(); if (chat?.isOpen()) return;
    if (e.code === 'Escape') { e.preventDefault(); setPaused(!paused); return; }
    const m = /^(?:Digit|Numpad)([1-4])$/.exec(e.code);
    if (m && !e.repeat && !e.metaKey && !e.ctrlKey && passSlots[m[1] - 1] != null) { e.preventDefault(); passPick = sim.actors[passSlots[m[1] - 1]].id; }
  };
  const onMouse = () => sfx.unlock();
  window.addEventListener('keydown', onKey); window.addEventListener('mousedown', onMouse);
  // online: chat (Enter to type). Your controls pause while the chat box is open.
  let chat = null;
  if (net) import('../ui/chat.js').then(({ mountGameChat }) => {
    if (!alive) return;
    chat = mountGameChat(root, net, { setTyping: (v) => { input.setEnabled(!v && !paused); if (v) input.down?.clear?.(); } });
  }).catch(e => console.warn('chat', e));
  const onBeforeUnload = (e) => { if (!gameOver && !isReplay) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', onBeforeUnload);

  // ---------- commands ----------
  /** This browser's controls → a command for the sim (T passes in team games). */
  function myCommand() {
    const c = input.poll();
    c.pass = c.freeThrow; c.freeThrow = false;
    if (passPick != null) { c.pass = true; c.passTo = passPick; passPick = null; }
    return c;
  }
  const toWire = (c) => ({ mx: Math.round(c.moveX * 100) / 100, mz: Math.round(c.moveZ * 100) / 100, sp: c.sprint ? 1 : 0, sh: c.shoot ? 1 : 0, df: c.defend ? 1 : 0, po: c.post ? 1 : 0, hu: c.human ? 1 : 0, fa: c.face == null ? null : Math.round(c.face * 1000) / 1000 });
  const fromWire = (w) => ({ ...EMPTY_COMMAND(), moveX: w.mx || 0, moveZ: w.mz || 0, sprint: !!w.sp, shoot: !!w.sh, defend: !!w.df, post: !!w.po, human: !!w.hu, face: w.fa ?? null });
  // remote players' latest controls (host only) + their one-shot presses, applied once each
  const remote = new Map(); // slot -> { cmd, once: {...}, waitShoot }
  let onceSeq = 0, pendingOnce = null;

  // ---------- networking ----------
  let lastSnap = null, snapAt = 0, sendT = 0, snapT = 0, snapN = 0, lastSent = '';
  const outEvents = [];
  const offs = [];
  if (net) {
    offs.push(net.on('input', (m) => {
      if (isClient) return;
      const r = remote.get(m.slot) || { cmd: EMPTY_COMMAND(), once: null, seq: 0, waitShoot: false };
      if (m.c) r.cmd = fromWire(m.c);
      if (m.once && m.once.seq > r.seq) { r.seq = m.once.seq; r.once = { ...(r.once || {}), ...m.once }; }
      remote.set(m.slot, r);
    }));
    offs.push(net.on('snap', (m) => { if (!isClient) return; lastSnap = m; snapAt = performance.now(); applySnapEvents(m); }));
    offs.push(net.on('end', (m) => { if (isClient) showEnd(m); }));
    offs.push(net.on('left', (m) => { if (m.host && isClient && !gameOver) { try { opts.onHostLeft?.(lastSnap); } catch (e) { console.error(e); } toast('The host left — game over'); exit(); } }));
  }
  function sendInput(c, force) {
    if (!net) return;
    const once = (c.jump || c.steal || c.move || c.pass || c.finish || checkPress) ? { seq: ++onceSeq, jump: c.jump, steal: c.steal, move: c.move, pass: c.pass, passTo: c.passTo ?? null, finish: c.finish, check: checkPress } : null;
    checkPress = false;
    const w = toWire(c), key = JSON.stringify(w);
    sendT -= 1;
    if (once || force || key !== lastSent || sendT <= 0) {
      net.send('input', { slot: mySlot, c: w, once });
      lastSent = key; sendT = 12;
    }
  }

  // ---------- results ----------
  let gameOver = false;
  const startedAt = Date.now();
  // the host can end the game early when the other player disconnects (King of the Court forfeits)
  if (opts.controller) opts.controller.forfeit = (team) => { if (isClient || !match || match.over || gameOver) return; match.over = true; match.winner = team; match.forfeit = true; };
  function boxScore() {
    return roster.map((r, i) => {
      const s = sim.actors[i].stats || {};
      return { slot: r.slot, team: r.team, name: r.name || displayName(r.build), kind: r.kind, userId: r.userId || null, playerId: r.playerId || null,
        pts: s.pts | 0, fgm: s.fgm | 0, fga: s.fga | 0, tpm: s.tpm | 0, tpa: s.tpa | 0, ftm: s.ftm | 0, fta: s.fta | 0,
        reb: s.reb | 0, ast: s.ast | 0, stl: s.stl | 0, blk: s.blk | 0, tov: s.tov | 0, pf: s.pf | 0, greens: s.greens | 0, dunks: s.dunks | 0, ankles: s.ankles | 0,
        kpts: s.kotcPts | 0 };
    });
  }
  function boxHtml(box, score, winner) {
    const pct = (m, a) => (a ? Math.round(m / a * 100) + '%' : '—');
    const team = (t) => `<div class="box-team"><b style="color:${TEAM_COLORS[t].jersey}">${opts.teamNames ? esc(teamName(t)) : `Team ${t + 1}`}${winner === t ? ' 🏆' : ''}</b> <span>${score[t]}</span></div>
      <table class="tbl box"><thead><tr><th>Player</th><th>PTS</th><th>REB</th><th>AST</th><th>STL</th><th>BLK</th><th>FG</th><th>3PT</th><th>FT</th><th>TO</th>${mode === '5v5' ? '<th>PF</th>' : ''}</tr></thead><tbody>
      ${box.filter(r => r.team === t).map(r => `<tr class="${r.slot === mySlot ? 'mine' : ''}"><td>${esc(r.name)}${r.kind === 'cpu' ? ' <span class="muted">CPU</span>' : ''}</td><td>${r.pts}</td><td>${r.reb}</td><td>${r.ast}</td><td>${r.stl}</td><td>${r.blk}</td>
        <td>${r.fgm}/${r.fga} <span class="muted">${pct(r.fgm, r.fga)}</span></td><td>${r.tpm}/${r.tpa}</td><td>${r.ftm}/${r.fta}</td><td>${r.tov}</td>${mode === '5v5' ? `<td>${r.pf}</td>` : ''}</tr>`).join('')}</tbody></table>`;
    return `<div class="box-wrap">${team(0)}${team(1)}</div>`;
  }
  function showEnd(m) {
    if (gameOver) return;
    gameOver = true;
    const myTeam = roster[mySlot].team, won = m.winner === myTeam;
    const custom = opts.onEnd ? opts.onEnd(m, { won, myTeam, root, exit, restart: () => { if (role === 'local') { newGame(); gameOver = false; hud.hideGameOver(); setPaused(false); } } }) : false;
    if (!custom) hud.showGameOver({ won, score: [m.score[myTeam], m.score[1 - myTeam]], you: opts.teamNames ? teamName(myTeam) : `Team ${myTeam + 1}`, them: opts.teamNames ? teamName(1 - myTeam) : `Team ${2 - myTeam}`,
      html: boxHtml(m.box, m.score, m.winner), note: m.saved || '', restartLabel: opts.restartLabel || (role === 'local' ? 'Play again' : 'Back to lobby') });
    // the announcer calls the final (and names the star of the game)
    const starLine = [...m.box].sort((a, b) => (b.pts + b.reb + b.ast) - (a.pts + a.reb + a.ast))[0];
    announcer?.final({ winnerTeam: m.winner, score: m.score, star: starLine ? who(sim.actors[starLine.slot]?.id) : null, championship: !!opts.championship && won });
    sfx.play(won ? 'green' : 'rim');
    // my own player: local career stats + XP
    const mine = m.box.find(r => r.slot === mySlot);
    const pid = myRow.playerId;
    if (mine && pid && pid !== 'rookie' && !opts.skipLocalStats) {
      updateStats(pid, (t) => {
        for (const k of ['pts', 'fgm', 'fga', 'tpm', 'tpa', 'ftm', 'fta', 'reb', 'stl', 'blk', 'greens', 'dunks']) t[k] = (t[k] || 0) + (mine[k] || 0);
        t.ast = (t.ast || 0) + (mine.ast || 0); t.games = (t.games || 0) + 1; if (won) t.wins = (t.wins || 0) + 1; t.sessions = (t.sessions || 0) + 1;
      });
      const r = addXp((won ? 100 : 40) + mine.pts * 3 + mine.ast * 6 + (mine.reb + mine.stl + mine.blk) * 4, pid);
      hud.setLevel(levelFromXp(r.xp));
      if (r.after > r.before) setTimeout(() => hud.feedback(`Level ${r.after}!`, `${displayName(myRow.build)} leveled up`, 'green dark', 2200), 600);
    }
  }
  function finish() {
    const box = boxScore();
    const m = { score: [...match.score], winner: match.winner, box, mode, duration: Math.round((Date.now() - startedAt) / 1000), forfeit: !!match.forfeit,
      gameWinnerSlot: lastScore && sim.time - lastScore.t < 0.6 && lastScore.team === match.winner && Math.abs(match.score[0] - match.score[1]) <= lastScore.value + 1 ? lastScore.slot : null };
    if (role !== 'client' && opts.onResult) {
      opts.onResult({ ...m, matchKey: opts.matchKey, target: mode === '5v5' ? null : (cfg.to || 11) })
        .then((note) => { if (note) hud.callout(note, 'good'); })
        .catch((e) => hud.callout(`Stats not saved online: ${e.message}`, 'bad'));
    }
    if (net) net.send('end', m);
    showEnd(m);
    // highlights: let the last play's follow-through record, then hand the clips over
    if (recorder) setTimeout(deliverHighlights, 3600);
  }
  let delivered = false;
  function deliverHighlights() {
    if (delivered || !recorder) return; delivered = true;
    try { opts.onHighlights?.(recorder.finish(sim.time), { score: [...match.score], winner: match.winner }); } catch (e) { console.error(e); }
  }

  // ---------- events → feedback ----------
  const showDetails = settings.showShotDetails;
  function feedback(events) {
    const myId = watch ? '__replay__' : me().id;
    if (announcer && events.length) announcer.handle(events, announceState(events));
    for (const ev of events) {
      const mine = ev.actorId === myId;
      const actorName = (id) => { const i = sim.actors.findIndex(a => a.id === id); return i === mySlot && !watch ? 'You' : (roster[i]?.name || displayName(roster[i]?.build || {})); };
      switch (ev.type) {
        case 'swish': { const net2 = nets[ev.hoopSide > 0 ? 1 : 0]; net2.userData.swish = 1; net2.userData.dirty = true; sfx.play('swish'); break; }
        case 'rim': case 'board': sfx.play(ev.type, ev); break;
        case 'dunk': sfx.play('dunk'); break;
        case 'poster': sfx.play('dunk'); if (mine) hud.feedback('POSTERIZED!', `on ${actorName(ev.victim)}`, 'green dark', 1600); else if (ev.victim === myId) hud.callout('You got posterized!', 'bad'); else hud.callout(`${actorName(ev.actorId)} posterized ${actorName(ev.victim)}!`, sim.actors.find(a => a.id === ev.actorId)?.team === me().team ? 'good' : 'bad'); break;
        case 'pass': sfx.play('dribble'); break;
        case 'assist': if (mine) hud.callout('Assist!', 'good'); break;
        case 'violation': hud.callout(`${actorName(ev.actorId)}: ${ev.kind === 'travel' ? 'traveling' : 'double dribble'}`, mine ? 'bad' : 'info'); break;
        case 'foul': hud.callout(`Foul on ${actorName(ev.actorId)}${ev.kind === 'shooting' ? ' (shooting)' : ''}`, ev.actorId === myId ? 'bad' : 'info'); break;
        case 'steal': if (mine) { hud.callout(ev.intercept ? 'Picked off!' : 'Steal!', 'good'); sfx.play('board'); } else if (ev.from === myId) hud.callout(ev.intercept ? 'Pass intercepted' : 'Stripped!', 'bad'); break;
        case 'block': sfx.play('board'); if (mine) hud.callout('Rejected!', 'good'); break;
        case 'bite': if (mine) hud.callout('He bit on the fake!', 'good'); else if (ev.victim === myId) hud.callout('You bit on the fake!', 'bad'); break;
        case 'ankles': if (mine) { hud.feedback('Ankles!', `${DRIBBLE_MOVES[ev.move]?.name || 'Move'}`, 'green dark', 1200); sfx.play('green'); } else if (ev.victim === myId) hud.callout('They broke your ankles!', 'bad'); break;
        case 'euroBeat': if (mine) hud.callout('Euro! He went the wrong way', 'good'); break;
        case 'screened': if (mine) hud.callout('Great screen!', 'good'); else if (ev.victim === myId) hud.callout('Screened!', 'bad'); break;
        case 'screenFought': if (ev.actorId === myId) hud.callout('Fought over the screen', 'good'); break;
        case 'stealMiss': if (mine && ev.why === 'far') hud.callout('Too far to reach — get closer'); break;
        case 'shot': if (mine) {
          if (ev.kind === 'dunk' || ev.kind === 'layup') hud.feedback(ev.grade || (ev.kind === 'dunk' ? 'Dunk!' : 'Layup'), showDetails ? `${Math.round(ev.chance * 100)}% make chance` : '', 'make', 900);
          else {
            hud.meterResult(ev.fill, ev.green); if (ev.green) sfx.play('green');
            const sub = `${ev.kind === 'ft' ? 'Free throw' : `${ev.value === 3 ? 'Three' : 'Two'} · ${ev.coverageLabel}`}${showDetails ? ` · ${ev.dark ? 'auto make' : Math.round(ev.chance * 100) + '%'}` : ''}`;
            hud.feedback(ev.dark ? 'Perfect!' : ev.green ? 'Green' : ev.grade, sub, ev.dark ? 'green dark' : ev.green ? 'green' : 'miss', 1200);
          }
        } break;
        case 'score': sfx.play('score');
          if (mine) hud.feedback(ev.kind === 'dunk' ? (ev.pkg && ev.pkg !== 'twohand' ? `${DUNK_PACKAGES.find(p => p.id === ev.pkg)?.name}!` : 'Slam!') : `+${ev.value}`, 'Bucket', ev.green ? 'green' : 'make', 1100);
          else hud.callout(`${actorName(ev.actorId)} +${ev.value}`, sim.actors.find(a => a.id === ev.actorId)?.team === me().team ? 'good' : 'bad');
          break;
        case 'miss': if (mine) hud.feedback(ev.blocked ? 'Blocked' : 'Miss', '', 'miss', 800); break;
      }
    }
  }
  function applySnapEvents(m) {
    feedback(m.ev || []);
    for (const msg of m.msg || []) hud.callout(msg.text, msg.kind);
    if (m.box) { /* full stats arrive with the end message */ }
  }

  // ---------- loop ----------
  const STEP = 1 / SIM_HZ;
  let acc = 0, last = performance.now(), raf = 0, alive = true, stepsThisFrame = 0, waitShoot = false, checkPress = false;
  const tmp = new THREE.Vector3();
  const pk = (k) => esc(keyLabel(settings.keybinds[k]));
  function hostTick(dt, myCmd) {
    acc += dt; stepsThisFrame = 0;
    let first = true;
    const evs = [];
    while (acc >= STEP) {
      const cmds = sim.actors.map((a, i) => {
        let c;
        const r = roster[i];
        if (i === mySlot && !spectate) { c = first ? myCmd : { ...myCmd, jump: false, finish: false, steal: false, move: null, pass: false, passTo: null }; }
        else if (r.kind === 'cpu') c = brains.find(b => b.slot === i).brain.poll(STEP);
        else {
          const rm = remote.get(i);
          c = rm ? { ...rm.cmd } : EMPTY_COMMAND();
          if (rm?.once?.check && match.waitingFor === a.id) { match.checkIn(a.id); rm.waitShoot = true; }
          if (rm?.once) { Object.assign(c, { jump: !!rm.once.jump, steal: !!rm.once.steal, move: rm.once.move || null, pass: !!rm.once.pass, passTo: rm.once.passTo ?? null, finish: !!rm.once.finish }); rm.once = null; }
          // remote player's check-ball
          if (match.waitingFor === a.id && c.shoot) { match.checkIn(a.id); if (rm) rm.waitShoot = true; }
          if (rm?.waitShoot) { if (c.shoot || match.frozen) c.shoot = false; else rm.waitShoot = false; }
        }
        if (!match.canAct(a) || gameOver) return EMPTY_COMMAND();
        if (match.phase === 'ft') { c.moveX = 0; c.moveZ = 0; c.sprint = false; c.pass = false; c.move = null; }
        return c;
      });
      sim.step(STEP, cmds);
      const ev = sim.drainEvents();
      match.update(STEP, ev);
      for (const e of ev) evs.push(e);
      first = false; acc -= STEP; stepsThisFrame++;
    }
    for (const e of evs) if (e.type === 'score') { const i = sim.actors.findIndex(a => a.id === e.actorId); if (i >= 0) lastScore = { slot: i, team: roster[i].team, t: sim.time, value: e.value }; }
    if (recorder) {
      const ctx = recordCtx(evs);
      recorder.detect(sim.time, evs, ctx);
      recorder.frame(sim.time, () => ({ s: sim.netState(false), m: matchState() }), evs.filter(e => NET_EVENTS.has(e.type)));
    }
    feedback(evs);
    const msgs = match.drainMessages();
    for (const m of msgs) hud.callout(m.text, m.kind);
    if (net) {
      for (const e of evs) if (NET_EVENTS.has(e.type)) outEvents.push(e);
      snapT -= dt;
      if (snapT <= 0) {
        snapT = 1 / (SNAP_HZ[mode] || 12);
        snapN++;
        net.send('snap', { s: sim.netState(snapN % 8 === 0), m: matchState(), ev: outEvents.splice(0, 40), msg: msgs.length ? msgs : (pendingMsgs.length ? pendingMsgs.splice(0) : undefined) });
      } else if (msgs.length) pendingMsgs.push(...msgs);
    }
    if (match.over && !gameOver) finish();
  }
  const pendingMsgs = [];
  let lastScore = null;
  function matchState() {
    return { hud: match.hud(), phase: match.phase, wf: match.waitingFor, clear: match.clearTeam ?? null, poss: match.possession, ft: match.ft?.shooter || null };
  }
  /** Client: draw the latest state from the host, smoothed and nudged forward to hide the network gap. */
  function clientTick(dt, myCmd) {
    sendInput(myCmd);
    if (!lastSnap) return;
    const st = lastSnap.s, age = Math.min(0.2, (performance.now() - snapAt) / 1000);
    if (st !== clientTick.applied) {
      // copy everything except positions, which we blend toward
      const keep = sim.actors.map(a => ({ ...a.pos }));
      const bkeep = { ...sim.ball.pos };
      sim.applyNetState(st);
      sim.actors.forEach((a, i) => { a._tgt = { ...a.pos }; a.pos = clientTick.applied ? keep[i] : a.pos; });
      sim.ball._tgt = { ...sim.ball.pos }; if (clientTick.applied) sim.ball.pos = bkeep;
      clientTick.applied = st;
    } else sim.actors.forEach(a => { if (a.action) a.action.t += dt; });
    const k = Math.min(1, dt * 14);
    for (const a of sim.actors) {
      if (!a._tgt) continue;
      const want = { x: a._tgt.x + a.vel.x * age, y: Math.max(0, a._tgt.y + a.vel.y * age), z: a._tgt.z + a.vel.z * age };
      if (Math.hypot(want.x - a.pos.x, want.z - a.pos.z) > 2.5) a.pos = want;
      else a.pos = { x: a.pos.x + (want.x - a.pos.x) * k, y: a.pos.y + (want.y - a.pos.y) * k, z: a.pos.z + (want.z - a.pos.z) * k };
    }
    // shift lock: my own player faces where my camera aims immediately (the host catches up a moment later)
    const mine = me();
    if (myCmd.face != null && !mine.action && !mine.posting && !mine.stumble) mine.facing = myCmd.face;
    const b = sim.ball;
    if (b._tgt) {
      if (b.heldBy) { const h = sim.actorById(b.heldBy); b.pos = h ? { x: b._tgt.x + (h.pos.x - h._tgt.x), y: b._tgt.y, z: b._tgt.z + (h.pos.z - h._tgt.z) } : b._tgt; }
      else b.pos = { x: b._tgt.x + b.vel.x * age, y: Math.max(BALL.r, b._tgt.y + b.vel.y * age - 0.5 * GRAVITY * age * age), z: b._tgt.z + b.vel.z * age };
    }
  }
  clientTick.applied = null;

  function tick(dt) {
    let c = watch ? (spectate && myCommand(), EMPTY_COMMAND()) : myCommand();
    if (isReplay) replayTick(dt);
    const ms = isClient ? lastSnap?.m : matchState();
    // check ball: Shoot checks it in (and isn't a shot until you let go)
    if (ms && ms.wf === me().id && c.shoot && !gameOver && !waitShoot) { if (!isClient) match.checkIn(me().id); else checkPress = true; waitShoot = true; }
    if (waitShoot) { if (c.shoot || (ms && ms.phase !== 'live' && ms.phase !== 'ft')) c.shoot = false; else waitShoot = false; }
    if (pendingOnce) { for (const k of ['jump', 'steal', 'pass', 'finish']) c[k] = c[k] || pendingOnce[k]; c.move = c.move || pendingOnce.move; if (c.passTo == null) c.passTo = pendingOnce.passTo; pendingOnce = null; }
    if (!isClient && acc + dt < STEP && (c.jump || c.steal || c.move || c.pass || c.finish)) pendingOnce = { jump: c.jump, steal: c.steal, move: c.move, pass: c.pass, passTo: c.passTo, finish: c.finish };
    if (paused) c = EMPTY_COMMAND();
    if (isClient) clientTick(dt, c); else if (!paused && !skipping) hostTick(dt * (spectate ? watchSpeed : 1), c);

    // ---- draw ----
    sim.actors.forEach((a, i) => {
      const v = views[i];
      v.anim.update(a, sim.ball, dt);
      v.blob.position.set(a.pos.x, 0.006, a.pos.z);
      const s2 = Math.max(0.4, 1 - a.pos.y * 0.5); v.blob.scale.set(s2, s2, s2);
    });
    const meA = me();
    if (keyLight && settings.shadows) { keyLight.position.set(meA.pos.x + 6, 22, meA.pos.z + 9); keyLight.target.position.set(meA.pos.x, 0, meA.pos.z); }
    const b = sim.ball;
    ballMesh.position.set(b.pos.x, b.pos.y, b.pos.z); ballMesh.rotation.set(b.rot.x, b.rot.y || 0, b.rot.z);
    ballShadow.position.set(b.pos.x, 0.007, b.pos.z);
    const bs = Math.max(0.3, 1 - b.pos.y * 0.15); ballShadow.scale.set(bs, bs, bs); ballShadow.material.opacity = 0.35 * bs;
    animateNets(nets, dt);
    updateCamera(dt);
    // name tags
    sim.actors.forEach((a, i) => {
      tmp.set(a.pos.x, a.pos.y + views[i].H * 1.12, a.pos.z).project(camera);
      const el = tagEls[i];
      if (tmp.z > 1 || i === mySlot && camMode === 'follow' && !spectate) { el.style.display = 'none'; return; }
      el.style.display = ''; el.style.transform = `translate(${(tmp.x * 0.5 + 0.5) * window.innerWidth}px, ${(-tmp.y * 0.5 + 0.5) * window.innerHeight}px) translate(-50%, -100%)`;
      el.classList.toggle('ball', a.hasBall);
    });
    // HUD
    tmp.set(meA.pos.x, meA.pos.y + views[mySlot].H * 0.85, meA.pos.z).project(camera);
    const screen = tmp.z < 1 ? { x: (tmp.x * 0.5 + 0.5) * window.innerWidth, y: (-tmp.y * 0.5 + 0.5) * window.innerHeight } : null;
    hud.updateMeter(spectate ? null : meA.action, screen, dt);
    hud.setEnergy(meA.energy ?? 1);
    if (ms) {
      const myTeam = roster[mySlot].team, hs = ms.hud;
      hud.updateMatch({ you: opts.teamNames ? teamName(myTeam).toUpperCase() : `TEAM ${myTeam + 1}`, them: opts.teamNames ? teamName(1 - myTeam).toUpperCase() : `TEAM ${2 - myTeam}`, score: [hs.score[myTeam], hs.score[1 - myTeam]], label: hs.label, clock: hs.clock, possession: hs.possession === myTeam ? 0 : 1 });
      const mates = sim.actors.filter(a => a.team === myTeam);
      const holder = sim.actors.find(a => a.hasBall);
      if (gameOver || watch) hud.setPrompt('');
      else if (ms.wf === meA.id) hud.setPrompt(`Check ball — press <kbd>${pk('shoot')}</kbd> to check it`);
      else if (ms.phase === 'check') hud.setPrompt('Checking the ball…');
      else if (ms.phase === 'ft') hud.setPrompt(ms.ft === meA.id ? `Free throw — hold <kbd>${pk('shoot')}</kbd>, release in the green` : 'Free throws…');
      else if (ms.phase !== 'live') hud.setPrompt('');
      else if (ms.clear === myTeam && holder?.team === myTeam) hud.setPrompt('Take it back past the 3-point line!');
      else if (meA.held && meA.hasBall) hud.setPrompt(mates.length > 1 ? `Dribble picked up — shoot, pass (<kbd>1</kbd>${mates.length > 2 ? `–<kbd>${mates.length - 1}</kbd>` : ''} or <kbd>${pk('freeThrow')}</kbd>) or pivot (moving = travel)` : 'Dribble picked up — shoot or pivot (moving = travel)');
      else if (meA.posting) hud.setPrompt(`Posting up · <kbd>${pk('shoot')}</kbd> hook · <kbd>${pk('cross')}</kbd> drop step · <kbd>${pk('spin')}</kbd> spin · <kbd>${pk('hesi')}</kbd> shimmy · <kbd>${pk('stepback')}</kbd> fade`);
      else if (meA.hasBall && mates.length > 1) hud.setPrompt(`<kbd>1</kbd>${mates.length > 2 ? `–<kbd>${mates.length - 1}</kbd>` : ''} pass to that teammate · <kbd>${pk('freeThrow')}</kbd> quick pass · <kbd>${pk('shoot')}</kbd> shoot · quick tap = pump fake`);
      else if (holder && holder.team === myTeam && holder !== meA) hud.setPrompt(`Off the ball: <kbd>${pk('spin')}</kbd> set a screen on his defender`);
      else if (!holder && !sim.ball.dead) hud.setPrompt(`Loose ball — <kbd>${pk('jump')}</kbd> to go up for the rebound!`);
      else if (holder && holder.team !== myTeam) hud.setPrompt(`Defense: hold <kbd>${pk('defend')}</kbd> hands out (slows him) · <kbd>${pk('steal')}</kbd> steal · <kbd>${pk('jump')}</kbd> contest`);
      else hud.setPrompt('');
    }
    renderer.render(scene, camera);
  }
  function frame(now) { if (!alive) return; raf = requestAnimationFrame(frame); const dt = Math.min(0.1, (now - last) / 1000); last = now; tick(dt); }
  raf = requestAnimationFrame(frame);
  // ---------- watching: speed and skip ----------
  let watchSpeed = 1, skipping = false;
  if (spectate) {
    hud.controls?.classList.add('hidden');   // nothing to control while watching
    const bar = document.createElement('div'); bar.className = 'replay-bar watch-bar';
    bar.innerHTML = `<span class="rb-tag">👀 WATCHING</span><b>${esc(opts.watchTitle || 'CPU game')}</b>
      <span class="watch-speeds">${[1, 2, 4].map(x => `<button class="btn small ${x === 1 ? 'primary' : ''}" data-ws="${x}">${x}×</button>`).join('')}</span>
      <button class="btn small" data-ws="skip">Skip to the end ⏭</button>`;
    root.appendChild(bar);
    bar.querySelectorAll('[data-ws]').forEach(b => b.onclick = async () => {
      if (b.dataset.ws !== 'skip') { watchSpeed = +b.dataset.ws; bar.querySelectorAll('[data-ws]').forEach(x => x.classList.toggle('primary', x === b)); b.blur(); return; }
      if (skipping || gameOver) return;
      skipping = true; b.disabled = true; b.textContent = 'Finishing…';
      const muted = announcer; announcer = null;
      let n = 0;
      while (!match.over && sim.time < 3600 && alive) {
        const cmds = sim.actors.map((a, i) => match.canAct(a) ? brains.find(x => x.slot === i).brain.poll(STEP) : EMPTY_COMMAND());
        sim.step(STEP, cmds); const ev = sim.drainEvents(); match.update(STEP, ev);
        for (const e of ev) if (e.type === 'score') { const i = sim.actors.findIndex(a => a.id === e.actorId); if (i >= 0) lastScore = { slot: i, team: roster[i].team, t: sim.time, value: e.value }; }
        if (++n % 3000 === 0) await new Promise(r => setTimeout(r, 0));
      }
      match.drainMessages(); announcer = muted; skipping = false; bar.remove();
      if (!alive) return;
      if (!match.over) { match.over = true; match.winner = match.score[0] >= match.score[1] ? 0 : 1; }
      finish();
    });
  }
  if (opts.introHtml) {
    const intro = document.createElement('div'); intro.className = 'kotc-intro'; intro.innerHTML = opts.introHtml; root.appendChild(intro);
    setTimeout(() => intro.classList.add('out'), opts.introMs || 3400);
    setTimeout(() => intro.remove(), (opts.introMs || 3400) + 700);
  }
  // a host in a background tab keeps the game running (browsers pause animation frames there)
  // (a tiny worker keeps time: workers aren't slowed down like background-tab timers are)
  let bgTimer = null;
  if (role === 'host') {
    try {
      bgTimer = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 33)'], { type: 'text/javascript' })));
      bgTimer.onmessage = () => { if (document.hidden && alive) { const now = performance.now(); const dt = Math.min(0.1, (now - last) / 1000); last = now; tick(dt); } };
    } catch { bgTimer = null; }
  }

  const onResize = () => { camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix(); renderer.setSize(window.innerWidth, window.innerHeight); };
  window.addEventListener('resize', onResize);
  window.__grade2k = { get sim() { return sim; }, get match() { return match; }, get me() { return me(); }, input, views, advance: (secs, step = 1 / 60) => { for (let t = 0; t < secs; t += step) tick(step); }, roster, role };

  let exited = false;
  function exit(to) { if (exited) return; exited = true; opts.onExit ? opts.onExit(to) : (location.hash = to || '#/'); }
  return () => {
    alive = false; exited = true; cancelAnimationFrame(raf); if (bgTimer) bgTimer.terminate();
    if (document.pointerLockElement) document.exitPointerLock?.();
    document.removeEventListener('pointerlockchange', onLockChange);
    window.removeEventListener('mousemove', onMouseMove); window.removeEventListener('beforeunload', onBeforeUnload);
    window.removeEventListener('keydown', onKey); window.removeEventListener('mousedown', onMouse); window.removeEventListener('resize', onResize);
    renderer.domElement.removeEventListener('click', onCanvasClick);
    input.dispose(); hud.dispose(); sfx.dispose();
    envTex.dispose(); pmrem.dispose();
    scene.traverse(o => { o.geometry?.dispose?.(); const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : []; mats.forEach(m => { m.map?.dispose?.(); m.dispose?.(); }); });
    renderer.dispose(); renderer.forceContextLoss?.();
    delete window.__grade2k;
    offs.forEach(f => f());
    chat?.dispose();
    announcer?.dispose();
    if (recorder && match?.over) deliverHighlights();
    replayBar?.remove();
  };
}
