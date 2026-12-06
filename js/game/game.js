import { getOfficialPlayer } from '../cloud/official.js';
// Game screen: wires GameSim (rules + physics) to three.js rendering, input, HUD, sound and saved stats.
import * as THREE from 'three';
import { GameSim, EMPTY_COMMAND } from './sim.js';
import { CpuBrain, DIFFICULTY } from './ai.js';
import { Match1v1, DefenderPractice } from './match.js';
import { KeyboardMouseInput } from './input.js';
import { buildArena, animateNets } from './court.js';
import { buildCharacter } from './character/rig.js';
import { CharacterAnimator } from './character/animator.js';
import { prepareMixamoBody, attachMixamoBody } from './mixamo.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ballTexture, ballMaterial } from './textures.js';
import { Hud } from './hud.js';
import { Sfx } from './sfx.js';
import { BALL, HOOPS, SIM_HZ, ARENA, COURT } from './constants.js';
import { TEMPLATES } from '../data/attributes.js';
import { getPlayer, getSettings, updateStats, newPlayer, displayName, getProfile, getProg, addXp, logSession, checkAchievements } from '../store.js';
import { XP, levelFromXp, rankFor, activeForm, FORMS, activePackages, cpuPackages, LAYUP_PACKAGES, DUNK_PACKAGES, DRIBBLE_MOVES } from '../data/levels.js';
import { toast } from '../ui/common.js';
import { getMode, recordGame, logPlay } from '../cloud/cloud.js';
import { flushNow, getSyncUser } from '../cloud/sync.js';
import { keyLabel, esc } from '../ui/common.js';

// the follow camera sits farther back with a longer (narrower) lens: same framing, but much less of the
// near-big / far-small stretch — otherwise the player you control (closest to the camera) looks taller than
// everyone else, even players who are really taller
const CAM_DIST = { close: 6.8, default: 9.5, far: 12.5 };
const FOLLOW_FOV = 34, WIDE_FOV = 58;

export async function startGame(app, playerId) {
  const settings = getSettings();
  let player = playerId === 'rookie' ? Object.assign(newPlayer(), { id: 'rookie', name: 'Rookie', number: 0 }) : getPlayer(playerId) || getOfficialPlayer(playerId);
  if (!player) { location.hash = '#/play'; return; }
  const saveStats = player.id !== 'rookie';
  // your account level shapes your jump-shot form (bigger green windows, faster release)
  // this player's own level shapes their jump-shot form and finishing packages
  player = { ...player, form: activeForm(getProg(player.id)), pkgs: activePackages(getProg(player.id), player.attributes) };
  let startedAt = Date.now();
  let sessionXp = 0;

  // ---------- mode: shootaround, shootaround + CPU defender, or 1v1 vs CPU ----------
  const cfg = readMatchConfig();
  const mode = cfg.mode;
  let opp = null;
  if (mode !== 'shootaround') {
    const src = cfg.opp && cfg.opp !== 'cpu' ? getPlayer(cfg.opp) || getOfficialPlayer(cfg.opp) : null;
    opp = structuredClone(src || makeCpuPlayer(cfg.diff));
    opp.id = `cpu_${opp.id || 'x'}`;
    opp.team = 1;
    opp.pkgs = cpuPackages(opp.attributes, { rookie: 6, pro: 18, allstar: 30, hof: 50 }[cfg.diff] ?? 18);
    if (!src) opp.name = `${DIFFICULTY[cfg.diff]?.name || 'Pro'} CPU`;
    // make sure the jerseys don't match
    if ((opp.appearance?.jersey || '').toLowerCase() === (player.appearance?.jersey || '').toLowerCase()) opp.appearance = { ...opp.appearance, jersey: player.appearance?.jersey === '#f8fafc' ? '#dc2626' : '#f8fafc', jerseyAccent: '#111827' };
  }
  player.team = 0;
  // play log (Admin Dashboard): this account started a game with this player, in this mode
  logPlay({ playerId: player.id === 'rookie' ? null : player.id, playerName: displayName(player), mode: { shootaround: 'Shootaround', defender: 'Shootaround + defender', '1v1': '1v1 · vs CPU' }[mode] || mode, opponent: opp ? opp.name || '' : '' });

  app.innerHTML = `<div class="game-root"><div class="loading">Loading court…</div></div>`;
  const root = app.querySelector('.game-root');
  try { await document.fonts?.ready; } catch {}

  // ---------- renderer ----------
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: settings.quality === 'high', powerPreference: 'high-performance' });
  } catch (e) {
    root.innerHTML = `<div class="loading"><div class="error-box">3D graphics (WebGL) aren't available in this browser window. In Safari, check Settings → Advanced and make sure WebGL isn't turned off, then reload.<br><br><button class="btn" onclick="location.hash='#/'">Back to menu</button></div></div>`;
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, settings.quality === 'high' ? 2 : 1));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = settings.shadows;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.domElement.className = 'three';
  root.innerHTML = '';
  root.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOLLOW_FOV, window.innerWidth / window.innerHeight, 0.05, 300);
  const { nets, keyLight } = buildArena(scene, renderer, settings);
  // soft image-based reflections so skin, fabric and the floor pick up the arena light
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  scene.environmentIntensity = 0.35;

  // ---------- simulation ----------
  let sim, actor, cpu, match, brain;
  function newGame() {
    sim = new GameSim({ players: opp ? [player, opp] : [player], halfCourt: !!opp });
    actor = sim.actors[0];
    cpu = sim.actors[1] || null;
    match = mode === '1v1' ? new Match1v1(sim, { to: cfg.to || 11, winBy2: true, firstBall: 0 }) : mode === 'defender' ? new DefenderPractice(sim) : null;
    if (mode === 'defender') {
      const h = HOOPS[1];
      sim.placeWithBall(actor, { x: h.x - 7.8, z: 1.2 }, h);
      cpu.pos = { x: h.x - 6.5, y: 0, z: 1.0 };
    }
    brain = cpu ? new CpuBrain(sim, cpu, { difficulty: cfg.diff, match, role: mode === 'defender' ? 'defense' : 'full' }) : null;
  }
  newGame();

  // ---------- models ----------
  const character = buildCharacter(player, { shadows: settings.shadows, detail: settings.quality === 'high' ? 'high' : 'low' });
  let animator = new CharacterAnimator(character, player);
  let model = { root: character.root, H: character.dims.H };
  // Mixamo body (Settings → Mixamo): the game's own animations drive a realistic Mixamo character
  try { if (await prepareMixamoBody()) await attachMixamoBody(character, player, { mine: true, shadows: settings.shadows }); }
  catch (e) { console.warn(e); toast(`Mixamo body not used: ${e.message}`); }
  const mkBlob = (H) => { const m = new THREE.Mesh(new THREE.CircleGeometry(H * 0.2, 24), new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.3, depthWrite: false })); m.rotation.x = -Math.PI / 2; return m; };
  const blob = mkBlob(model.H);
  scene.add(model.root, blob);
  let oppView = null;
  if (opp) {
    const oc = buildCharacter(opp, { shadows: settings.shadows, detail: settings.quality === 'high' ? 'high' : 'low' });
    oppView = { char: oc, anim: new CharacterAnimator(oc, opp), blob: mkBlob(oc.dims.H) };
    await attachMixamoBody(oc, opp, { mine: false, shadows: settings.shadows }).catch(() => {});
    scene.add(oc.root, oppView.blob);
  }
  const ballMesh = new THREE.Mesh(
    new THREE.SphereGeometry(BALL.r, 32, 20),
    ballMaterial()
  );
  ballMesh.castShadow = settings.shadows;
  scene.add(ballMesh);
  const ballShadow = new THREE.Mesh(new THREE.CircleGeometry(BALL.r * 1.1, 16), new THREE.MeshBasicMaterial({ color: '#000', transparent: true, opacity: 0.35, depthWrite: false }));
  ballShadow.rotation.x = -Math.PI / 2;
  scene.add(ballShadow);

  // ---------- camera ----------
  let camMode = 'follow';
  let camYaw = actor.facing;
  const camPos = new THREE.Vector3();
  const camLook = new THREE.Vector3();
  let camInit = false;
  const dist = CAM_DIST[settings.cameraDistance] || CAM_DIST.default;

  function updateCamera(dt) {
    const h = sim.targetHoop(actor);
    const p = actor.pos;
    const toHoop = Math.hypot(h.x - p.x, h.z - p.z);
    let wantPos, wantLook;
    if (camMode === 'follow' && shiftLock) {
      // shift lock: camera locked centered behind you, turned by the mouse; you face where it points
      const fx = Math.sin(camYaw), fz = Math.cos(camYaw), rx = -Math.cos(camYaw), rz = Math.sin(camYaw);
      const side = 0;
      wantPos = new THREE.Vector3(p.x - fx * dist * Math.cos(camPitch * 0.6) + rx * side, 0.9 + dist * 0.6 * Math.sin(camPitch) + p.y * 0.5, p.z - fz * dist * Math.cos(camPitch * 0.6) + rz * side);
      wantLook = new THREE.Vector3(p.x + fx * 4 + rx * side, 1.5 + p.y * 0.4 - (camPitch - 0.42) * 2, p.z + fz * 4 + rz * side);
    } else if (camMode === 'follow') {
      // keep the hoop in front of you; near the rim, lean toward "facing the baseline"
      // so the camera never swings behind the backboard
      const w = Math.max(0, Math.min(1, (4.5 - toHoop) / 3)) * 2.5;
      const vx = (h.x - p.x) / Math.max(toHoop, 0.01) + h.side * w;
      const vz = (h.z - p.z) / Math.max(toHoop, 0.01);
      const want = Math.atan2(vx, vz);
      let d = want - camYaw;
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      camYaw += d * Math.min(1, dt * 3);
      const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
      wantPos = new THREE.Vector3(p.x - fx * dist, 1.0 + dist * 0.25 + p.y * 0.5, p.z - fz * dist);
      wantLook = new THREE.Vector3(p.x + fx * 3.5, 1.5 + p.y * 0.4, p.z + fz * 3.5);
    } else {
      // broadcast: from the sideline, slightly elevated
      camYaw = 0;
      wantPos = new THREE.Vector3(p.x * 0.8, 6.5, -15.5);
      wantLook = new THREE.Vector3(p.x * 0.9, 1.2, p.z * 0.5);
    }
    wantPos.x = Math.max(-14.6, Math.min(14.6, wantPos.x)); // stay in front of the stanchions
    wantPos.z = Math.max(-ARENA.halfZ - 6, Math.min(ARENA.halfZ - 0.5, wantPos.z));
    if (!camInit) { camPos.copy(wantPos); camLook.copy(wantLook); camInit = true; }
    // shift lock: camera is welded behind you (no lag); otherwise it eases along
    const k = shiftLock ? 1 : Math.min(1, dt * 6);
    camPos.lerp(wantPos, k);
    camLook.lerp(wantLook, shiftLock ? 1 : Math.min(1, dt * 8));
    camera.position.copy(camPos);
    camera.lookAt(camLook);
    const fov = camMode === 'follow' ? FOLLOW_FOV : WIDE_FOV;
    if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
  }

  // ---------- input / HUD / sound ----------
  const input = new KeyboardMouseInput(renderer.domElement, settings.keybinds, () => camYaw);
  const sfx = new Sfx(settings.volume);
  let paused = false;
  const setPaused = (v) => { paused = v; hud.setPaused(v); input.setEnabled(!v); if (v && document.pointerLockElement) document.exitPointerLock?.(); };
  const hud = new Hud(root, player, settings, {
    mode, opponent: opp,
    pause: () => setPaused(true),
    resume: () => setPaused(false),
    restart: () => { commitStats(); endSession(); newGame(); saved = { ...actor.stats }; counted = false; gameOverShown = false; hud.hideGameOver(); setPaused(false); hud.updateStats(actor.stats); },
    settings: () => { location.hash = '#/settings'; },
    quit: () => { location.hash = '#/'; },
  });
  // ---------- shift lock: mouse turns the camera, your player faces where you aim ----------
  hud.setLevel(levelFromXp(getProg(player.id).xp));
  let shiftLock = false, camPitch = 0.42;
  // grab the mouse (hidden cursor, unlimited turning). Raw movement where the browser supports it.
  const lockMouse = () => {
    const el = renderer.domElement;
    try {
      const r = el.requestPointerLock?.({ unadjustedMovement: true });
      if (r?.catch) r.catch(() => { try { el.requestPointerLock?.()?.catch?.(() => {}); } catch {} });
    } catch { try { el.requestPointerLock?.(); } catch {} }
  };
  const setShiftLock = (on) => {
    shiftLock = on;
    hud.setShiftLock(on);
    if (on) { camMode = 'follow'; camYaw = actor.facing; lockMouse(); }
    else if (document.pointerLockElement) document.exitPointerLock?.();
  };
  let hadLock = false;
  const onLockChange = () => {
    if (document.pointerLockElement) { hadLock = true; return; }
    if (hadLock && shiftLock) { shiftLock = false; hud.setShiftLock(false); }
    hadLock = false;
  };
  const onMouseMove = (e) => {
    if (!shiftLock || paused) return;
    camYaw -= e.movementX * 0.0042 * (settings.mouseSens || 1);
    camPitch = Math.max(0.05, Math.min(1.1, camPitch + e.movementY * 0.003 * (settings.mouseSens || 1)));
  };
  document.addEventListener('pointerlockchange', onLockChange);
  // if the browser didn't grab the mouse from the key press, a click on the court does it
  const onCanvasClick = () => { if (shiftLock && !document.pointerLockElement) lockMouse(); };
  renderer.domElement.addEventListener('click', onCanvasClick);
  // ⌘W / Ctrl+W during a game asks first instead of closing the tab
  const onBeforeUnload = (e) => { if (!gameOverShown) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', onBeforeUnload);
  window.addEventListener('mousemove', onMouseMove);
  input.getFacing = () => (shiftLock ? camYaw : null);
  input.onAction = (a) => {
    if (a === 'shiftLock') setShiftLock(!shiftLock);
    if (a === 'help') hud.toggleControls();
    if (a === 'camera') { camMode = camMode === 'follow' ? 'broadcast' : 'follow'; if (camMode === 'follow') camYaw = actor.facing; }
  };
  const onKey = (e) => {
    sfx.unlock();
    if (e.code === 'Escape') { e.preventDefault(); setPaused(!paused); }
  };
  const onMouse = () => sfx.unlock();
  window.addEventListener('keydown', onKey);
  window.addEventListener('mousedown', onMouse);
  const onVis = () => { if (document.hidden && !paused && !window.__grade2k?.noAutoPause) setPaused(true); };
  document.addEventListener('visibilitychange', onVis);

  // ---------- saved stats: written as you play ----------
  let saved = { ...actor.stats };
  let counted = false;
  function commitStats() {
    if (!saveStats) return;
    const s = actor.stats;
    const keys = ['pts', 'fgm', 'fga', 'tpm', 'tpa', 'ftm', 'fta', 'greens', 'dunks', 'layups', 'reb', 'stl', 'blk'];
    if (!keys.some(k => s[k] !== saved[k])) return;
    updateStats(player.id, (t) => {
      for (const k of keys) t[k] = (t[k] || 0) + (s[k] - (saved[k] || 0));
      t.bestStreak = Math.max(t.bestStreak, s.bestStreak);
      if (!counted) { t.sessions += 1; counted = true; }
    });
    saved = { ...s };
  }

  // ---------- XP, level-ups, achievements ----------
  function gainXp(amount) {
    sessionXp += amount;
    const r = addXp(amount, saveStats ? player.id : null);
    hud.setLevel(levelFromXp(r.xp));
    if (r.after > r.before) {
      const unlocked = FORMS.find(f => f.level > r.before && f.level <= r.after);
      setTimeout(() => {
        hud.feedback(`Level ${r.after}!`, unlocked ? `New jump-shot form unlocked: ${unlocked.name}` : `${rankFor(r.after).name} · your form improved`, 'green dark', 2200);
        sfx.play('green');
      }, 900);
      player.form = activeForm(getProg(player.id));
      actor.data.form = player.form;
    }
    for (const a of checkAchievements()) setTimeout(() => toast(`🏆 Achievement: ${a.name}`), 600);
  }
  let matchResult = null;
  function endSession() {
    const s = actor.stats;
    if (s.fga + s.fta === 0) return;
    gainXp(XP.session);
    logSession({ playerId: player.id, playerName: displayName(player), rookie: !saveStats, mode, result: matchResult, opponent: opp ? displayName(opp) : null, pts: s.pts, fgm: s.fgm, fga: s.fga, tpm: s.tpm, tpa: s.tpa, ftm: s.ftm, fta: s.fta, greens: s.greens, dunks: s.dunks, xp: sessionXp, seconds: Math.round((Date.now() - startedAt) / 1000) });
    saveGameOnline(s, matchResult, Math.round((Date.now() - startedAt) / 1000));
    sessionXp = 0; matchResult = null; startedAt = Date.now();
  }

  /** Signed in? Send this game to the central database (the server checks it before it counts). */
  function saveGameOnline(s, result, seconds) {
    if (!saveStats || player.official || getMode() !== 'cloud' || !getSyncUser()) return; // official players: stats stay on this device
    const is1v1 = mode === '1v1' && match;
    const payload = {
      player_id: player.id, mode, duration_s: Math.max(10, seconds),
      pts: s.pts, fgm: s.fgm, fga: s.fga, tpm: s.tpm, tpa: s.tpa, ftm: s.ftm, fta: s.fta,
      reb: s.reb || 0, ast: 0, stl: s.stl || 0, blk: s.blk || 0, greens: s.greens || 0, dunks: s.dunks || 0,
      opponent: opp ? displayName(opp) : null, difficulty: opp ? cfg.diff : null,
    };
    if (seconds < 10) return; // too short to count
    if (is1v1) Object.assign(payload, { target: match.to, team_score: match.score[0], opp_score: match.score[1], won: result === 'W', forfeit: !result });
    // the server takes one game per 10 s (anti-spam): if we're too quick, wait and try once more
    const send = () => recordGame(payload).catch(e => /slow down/i.test(e.message || '') ? new Promise(r => setTimeout(r, 11000)).then(() => recordGame(payload)) : Promise.reject(e));
    flushNow().then(send)
      .then(() => toast('Game saved to your online career'))
      .catch(e => { console.warn('Online game save failed', e); toast(`Couldn't save this game online: ${e.message}`); });
  }

  // ---------- events -> HUD + sound ----------
  const showDetails = settings.showShotDetails;
  function handleEvents() {
    const events = sim.drainEvents();
    if (match) {
      match.update(STEP * stepsThisFrame, events);
      for (const m of match.drainMessages()) hud.callout(m.text, m.kind);
    }
    for (const ev of events) {
      const mine = !ev.actorId || ev.actorId === actor.id;
      if (!mine) {
        if (ev.type === 'score') { hud.callout(`${displayName(opp)} scores +${ev.value}${ev.pkg && ev.kind === 'dunk' ? ' — ' + (DUNK_PACKAGES.find(p => p.id === ev.pkg)?.name || '') : ''}`, 'bad'); sfx.play('score'); }
        else if (ev.type === 'ankles' && ev.victim === actor.id) { hud.callout('They broke your ankles!', 'bad'); }
        else if (ev.type === 'poster' && ev.victim === actor.id) { hud.callout('You got posterized!', 'bad'); sfx.play('dunk'); }
        else if (ev.type === 'dribbleMove') sfx.play('dribble');
        else if (ev.type === 'dunk') sfx.play('dunk');
        else if (['dribble', 'land'].includes(ev.type)) sfx.play(ev.type, ev);
        continue;
      }
      switch (ev.type) {
        case 'steal': sfx.play('board'); if (ev.actorId === actor.id) gainXp(10); break;
        case 'euroBeat': hud.callout(ev.actorId === actor.id ? 'Euro! He went the wrong way' : 'Caught on the euro step!', ev.actorId === actor.id ? 'good' : 'bad'); break;
        case 'postFar': if (ev.actorId === actor.id) hud.callout('Get inside the arc, near the basket, to post up', 'info'); break;
        case 'bite': hud.callout(ev.actorId === actor.id ? 'He bit on the fake!' : 'You bit on the fake!', ev.actorId === actor.id ? 'good' : 'bad'); break;
        case 'stealMiss': if (ev.actorId === actor.id && ev.why !== 'noball') hud.callout(ev.why === 'far' ? 'Too far to reach — get closer' : ev.why === 'shooting' ? 'Can\'t steal a shot — jump to block it' : ev.why === 'noball' ? '' : 'Reached… missed', 'info'); break;
        case 'dribbleMove': sfx.play('dribble'); if (ev.chain >= 2) hud.callout(`${ev.chain + 1}-move combo`, 'good'); break;
        case 'ankles': hud.feedback('Ankles!', `${DRIBBLE_MOVES[ev.move]?.name || 'Move'} broke them down · +15 XP`, 'green dark', 1300); sfx.play('green'); gainXp(15); break;
        case 'fumble': hud.callout('Lost the handle!', 'bad'); break;
        case 'block': sfx.play('board'); if (ev.actorId === actor.id) gainXp(12); break;
        case 'pickup': if (ev.rebound) gainXp(4); break;
        case 'shot': {
          if (ev.kind === 'dunk' || ev.kind === 'layup') {
            hud.feedback(ev.grade || (ev.kind === 'dunk' ? 'Dunk!' : 'Layup'), showDetails ? `${Math.round(ev.chance * 100)}% make chance` : '', 'make', 900);
          } else {
            hud.meterResult(ev.fill, ev.green);
            if (ev.green) sfx.play('green');
            const ft = Math.round((ev.dist || 0) * 3.281);
            const where = ev.kind === 'ft' ? 'Free throw' : `${ev.stepback ? 'Step-back ' : ''}${ev.value === 3 ? 'Three' : ev.kind === 'close' ? 'Close shot' : 'Mid-range'} · ${ft} ft · ${ev.coverageLabel}`;
            const sub = `${where}${showDetails ? ` · ${ev.dark ? 'auto make' : Math.round(ev.chance * 100) + '% make chance'}` : ''}`;
            hud.feedback(ev.dark ? 'Perfect!' : ev.green ? 'Green' : ev.grade, sub, ev.dark ? 'green dark' : ev.green ? 'green' : 'miss', 1300);
          }
          commitStats();
          gainXp(XP.attempt);
          break;
        }
        case 'score': {
          const label = ev.kind === 'dunk' ? (ev.pkg && ev.pkg !== 'twohand' ? `${DUNK_PACKAGES.find(p => p.id === ev.pkg)?.name}!` : 'Slam!') : ev.kind === 'ft' ? '+1' : `+${ev.value}`;
          const pk = ev.kind === 'dunk' ? DUNK_PACKAGES.find(p => p.id === ev.pkg) : ev.kind === 'layup' ? LAYUP_PACKAGES.find(p => p.id === ev.pkg) : null;
          const xp = XP.make(ev.value, { green: ev.green, dunk: ev.kind === 'dunk', streak: ev.streak }) + (pk?.xp || 0);
          const sub = `${ev.streak >= 3 ? `${ev.streak} in a row 🔥` : ev.green ? 'Green release' : 'Bucket'} · +${xp} XP`;
          hud.feedback(label, sub, ev.green ? 'green' : 'make', 1300);
          gainXp(xp);
          sfx.play('score');
          commitStats();
          break;
        }
        case 'miss': hud.feedback(ev.blocked ? 'Blocked' : 'Miss', ev.kind === 'ft' ? 'Free throw' : '', 'miss', 900); commitStats(); break;
        case 'swish': {
          const net = nets[ev.hoopSide > 0 ? 1 : 0];
          net.userData.swish = 1; net.userData.dirty = true;
          sfx.play('swish');
          break;
        }
        case 'dunk': sfx.play('dunk'); break;
        case 'poster': hud.feedback('POSTERIZED!', 'Put him on a poster', 'green dark', 1600); sfx.play('green'); break;
        case 'rim': case 'board': case 'floor': case 'dribble': case 'land': sfx.play(ev.type, ev); break;
        case 'pad': sfx.play('floor', ev); break;
      }
    }
    hud.updateStats(actor.stats);
    if (match instanceof Match1v1) {
      hud.updateMatch({ you: displayName(player), them: displayName(opp), score: match.score, to: match.to, winBy2: match.winBy2, possession: match.possession, clock: match.shotClock, clear: match.mustClear(0) });
      if (match.over && !gameOverShown) finishMatch();
    }
  }

  // ---------- game over ----------
  let gameOverShown = false;
  function finishMatch() {
    gameOverShown = true;
    const won = match.winner === 0;
    matchResult = won ? 'W' : 'L';
    if (saveStats) updateStats(player.id, (t) => { t.games = (t.games || 0) + 1; if (won) t.wins = (t.wins || 0) + 1; });
    commitStats();
    gainXp(won ? 100 : 40);
    const s = actor.stats;
    hud.showGameOver({
      won, score: match.score, you: displayName(player), them: displayName(opp),
      line: `${s.pts} PTS · ${s.fgm}/${s.fga} FG · ${s.tpm}/${s.tpa} 3PT · ${s.reb} REB · ${s.stl} STL · ${s.blk} BLK`,
      xp: won ? 100 : 40,
    });
    sfx.play(won ? 'green' : 'rim');
  }

  // ---------- loop ----------
  const STEP = 1 / SIM_HZ;
  let acc = 0, last = performance.now(), raf = 0, alive = true, stepsThisFrame = 0;
  const tmp = new THREE.Vector3();
  const promptKeys = { finish: esc(keyLabel(settings.keybinds.finish)), shoot: esc(keyLabel(settings.keybinds.shoot)), ft: esc(keyLabel(settings.keybinds.freeThrow)), defend: esc(keyLabel(settings.keybinds.defend)), steal: esc(keyLabel(settings.keybinds.steal)), jump: esc(keyLabel(settings.keybinds.jump)), cross: esc(keyLabel(settings.keybinds.cross)), spin: esc(keyLabel(settings.keybinds.spin)), hesi: esc(keyLabel(settings.keybinds.hesi)), stepback: esc(keyLabel(settings.keybinds.stepback)), post: esc(keyLabel(settings.keybinds.steal)) };

  function frame(now) {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    tick(dt);
  }

  let waitShootRelease = false, heldOnce = null;
  function tick(dt) {
    if (!paused) {
      let cmd = input.poll();
      if (opp) cmd.freeThrow = false;
      // check ball: your Shoot press checks it in (and isn't also a shot — hold off until you let go)
      if (match && match.waitingForYou && cmd.shoot && !gameOverShown) { match.checkIn(); waitShootRelease = true; }
      const frozen = (match && match.frozen > 0) || gameOverShown;
      if (frozen) cmd = EMPTY_COMMAND();
      if (waitShootRelease) { if (cmd.shoot || (match && match.frozen)) cmd.shoot = false; else waitShootRelease = false; }
      // one-shot presses (steal, jump, moves...) wait for the next sim step instead of getting lost on fast screens
      if (heldOnce) { for (const k of ['jump', 'finish', 'freeThrow', 'steal']) cmd[k] = cmd[k] || heldOnce[k]; cmd.move = cmd.move || heldOnce.move; heldOnce = null; }
      acc += dt;
      let first = true;
      stepsThisFrame = 0;
      if (acc < STEP && (cmd.jump || cmd.finish || cmd.freeThrow || cmd.steal || cmd.move)) heldOnce = { jump: cmd.jump, finish: cmd.finish, freeThrow: cmd.freeThrow, steal: cmd.steal, move: cmd.move };
      while (acc >= STEP) {
        const c0 = first ? cmd : { ...cmd, jump: false, finish: false, freeThrow: false, steal: false, move: null };
        const cmds = [c0];
        if (brain) cmds.push(frozen ? EMPTY_COMMAND() : brain.poll(STEP));
        sim.step(STEP, cmds);
        first = false;
        acc -= STEP;
        stepsThisFrame++;
      }
      handleEvents();
    }

    animator.update(actor, sim.ball, dt);
    if (oppView && cpu) {
      oppView.anim.update(cpu, sim.ball, dt);
      oppView.blob.position.set(cpu.pos.x, 0.006, cpu.pos.z);
      const s2 = Math.max(0.4, 1 - cpu.pos.y * 0.5); oppView.blob.scale.set(s2, s2, s2);
    }
    blob.position.set(actor.pos.x, 0.006, actor.pos.z);
    const bsc = Math.max(0.4, 1 - actor.pos.y * 0.5); blob.scale.set(bsc, bsc, bsc);
    if (keyLight && settings.shadows) { // keep the crisp shadow area centered on the player
      keyLight.position.set(actor.pos.x + 6, 22, actor.pos.z + 9);
      keyLight.target.position.set(actor.pos.x, 0, actor.pos.z);
    }
    const b = sim.ball;
    ballMesh.position.set(b.pos.x, b.pos.y, b.pos.z);
    ballMesh.rotation.set(b.rot.x, b.rot.y, b.rot.z);
    ballShadow.position.set(b.pos.x, 0.007, b.pos.z);
    const bs = Math.max(0.3, 1 - b.pos.y * 0.15);
    ballShadow.scale.set(bs, bs, bs);
    ballShadow.material.opacity = 0.35 * bs;
    animateNets(nets, dt);
    updateCamera(dt);
    const dcRaw = window.__grade2k?.debugCam; // console-only test camera
    const dc = typeof dcRaw === 'function' ? dcRaw() : dcRaw;
    if (dc) { camera.position.set(...dc.pos); camera.lookAt(...dc.look); }

    // HUD
    tmp.set(actor.pos.x, actor.pos.y + model.H * 0.85, actor.pos.z).project(camera);
    const screen = tmp.z < 1 ? { x: (tmp.x * 0.5 + 0.5) * window.innerWidth, y: (-tmp.y * 0.5 + 0.5) * window.innerHeight } : null;
    hud.updateMeter(actor.action, screen, dt);
    hud.setEnergy(actor.energy);
    const opt = sim.finishOption(actor, 'layup');
    const auto = !actor.ftMode && sim.autoFinish(actor, 'dunk');
    const verb = actor.pkgs?.layup === 'floater' && opt && opt.dist > 3 ? 'Floater' : 'Layup';
    const oppHasBall = cpu && cpu.hasBall;
    if (gameOverShown) hud.setPrompt('');
    else if (match && match.waitingForYou) hud.setPrompt(`Check ball — press <kbd>${promptKeys.shoot}</kbd> to check it`);
    else if (match && match.phase === 'check') hud.setPrompt(match.possession === 0 ? 'Checking…' : 'CPU is checking the ball…');
    else if (match && match.phase === 'dead') hud.setPrompt('');
    else if (match && match.mustClear && match.mustClear(0) && actor.hasBall) hud.setPrompt('Take it back past the 3-point line!');
    else if (actor.posting) hud.setPrompt(`Posting up — back him down · <kbd>${promptKeys.shoot}</kbd> hook · <kbd>${promptKeys.cross}</kbd> drop step · <kbd>${promptKeys.spin}</kbd> spin · <kbd>${promptKeys.hesi}</kbd> shimmy · <kbd>${promptKeys.stepback}</kbd> fade`);
    else if (shiftLock && !document.pointerLockElement && !paused) hud.setPrompt('Shift lock on — click the court to lock your mouse');
    else if (oppHasBall) hud.setPrompt(`Defense: hold <kbd>${promptKeys.defend}</kbd> hands out (slows him) · <kbd>${promptKeys.steal}</kbd> steal · <kbd>${promptKeys.jump}</kbd> contest`);
    else if (auto) hud.setPrompt(`Hold <kbd>${promptKeys.shoot}</kbd> Dunk${opt ? ` · <kbd>${promptKeys.finish}</kbd> ${verb}` : ''}`);
    else if (opt) hud.setPrompt(`<kbd>${promptKeys.shoot}</kbd> Jumper · <kbd>${promptKeys.finish}</kbd> ${verb}`);
    else if (actor.ftMode && actor.hasBall && !actor.action) hud.setPrompt(`Free throw — hold <kbd>${promptKeys.shoot}</kbd>, release in the green`);
    else if (!actor.hasBall && !sim.ball.heldBy && !actor.action) hud.setPrompt(opp ? `Loose ball — <kbd>${promptKeys.jump}</kbd> to go up for the rebound!` : `Go get the ball · or <kbd>${promptKeys.ft}</kbd> for the free-throw line`);
    else hud.setPrompt('');

    renderer.render(scene, camera);
  }
  raf = requestAnimationFrame(frame);

  const onResize = () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  };
  window.addEventListener('resize', onResize);

  // Handy for testing in the browser console (also documents the network seam).
  window.__grade2k = { get sim() { return sim; }, get actor() { return actor; }, get match() { return match; }, get brain() { return brain; }, input, renderer, scene, camera, character, debugCam: null,
    advance: (secs, step = 1 / 60) => { for (let t = 0; t < secs; t += step) tick(step); } };

  return () => {
    alive = false;
    cancelAnimationFrame(raf);
    commitStats();
    endSession();
    if (document.pointerLockElement) document.exitPointerLock?.();
    document.removeEventListener('pointerlockchange', onLockChange);
    window.removeEventListener('beforeunload', onBeforeUnload);
    window.removeEventListener('mousemove', onMouseMove);
    input.dispose();
    hud.dispose();
    sfx.dispose();
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('mousedown', onMouse);
    window.removeEventListener('resize', onResize);
    document.removeEventListener('visibilitychange', onVis);
    envTex.dispose(); pmrem.dispose();
    scene.traverse(o => {
      o.geometry?.dispose?.();
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      mats.forEach(m => { m.map?.dispose?.(); m.dispose?.(); });
    });
    renderer.dispose();
    renderer.forceContextLoss?.();
    delete window.__grade2k;
  };
}

/** What Play Now asked for (stored by the Play Now screen). */
function readMatchConfig() {
  try {
    const c = JSON.parse(sessionStorage.getItem('grade2k.match.v1')) || {};
    return { mode: ['1v1', 'defender'].includes(c.mode) ? c.mode : 'shootaround', opp: c.opp || 'cpu', diff: DIFFICULTY[c.diff] ? c.diff : 'pro', to: [11, 15, 21].includes(c.to) ? c.to : 11 };
  } catch { return { mode: 'shootaround', opp: 'cpu', diff: 'pro', to: 11 }; }
}

/** A generated CPU opponent whose ratings scale with difficulty. */
export function makeCpuPlayer(diff) {
  const lvl = { rookie: 52, pro: 66, allstar: 78, hof: 88 }[diff] ?? 66;
  const styles = ['Shooter', 'Slasher', 'Playmaker', 'Defender', 'Big Man'];
  const style = styles[Math.floor(Math.random() * styles.length)];
  const base = TEMPLATES[style]();
  const attrs = Object.fromEntries(Object.entries(base).map(([k, v]) => [k, Math.max(25, Math.min(99, Math.round(v + (lvl - 60) + (Math.random() - 0.5) * 8)))]));
  const big = style === 'Big Man';
  const h = big ? 81 + Math.floor(Math.random() * 4) : 72 + Math.floor(Math.random() * 7);
  const skins = ['#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#5c3a21'];
  return {
    ...newPlayer(), id: `gen_${diff}`, name: 'CPU', nickname: '', number: Math.floor(Math.random() * 99),
    position: big ? 'C' : style === 'Playmaker' ? 'PG' : style === 'Shooter' ? 'SG' : 'SF',
    heightIn: h, wingspanIn: h + 3, weightLb: big ? 240 : 190, attributes: attrs,
    appearance: { skin: skins[Math.floor(Math.random() * skins.length)], hairStyle: ['buzz', 'fade', 'short', 'curly', 'braids'][Math.floor(Math.random() * 5)], hairColor: '#111111', jersey: '#dc2626', jerseyAccent: '#ffffff', shoes: '#111827', accessory: 'none' },
  };
}
