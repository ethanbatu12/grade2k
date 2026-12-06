// Mixamo page: upload one Mixamo character; the game's OWN animations (every dribble move, shot, pass,
// layup and dunk) drive it. Preview runs your player through every move. Then switch it on for your player
// only (to test) or for everyone.
import * as THREE from 'three';
import { topbar, bindNav, esc, $, $$, toast, confirmModal } from './common.js';
import { saveSlot, removeSlot, getAllSlots, mixamoBodyMode, setMixamoBodyMode, keepOwnHeads, setKeepOwnHeads, prepareMixamoBody, attachMixamoBody } from '../game/mixamo.js';
import { getPlayer, getMyPlayerId, getPlayers } from '../store.js';
const getMyPlayer = () => { const id = getMyPlayerId(); return id ? getPlayer(id) : null; };

const mb = (b) => `${(b / 1048576).toFixed(1)} MB`;
const MOVES = [
  ['Dribble', null], ['Crossover', 'cross'], ['Hesitation', 'hesi'], ['Step-back', 'stepback'], ['Spin', 'spin'], ['Spin dribble (T)', 'dspin'],
  ['Behind the back', 'btb'], ['Between the legs', 'btl'], ['Euro step', 'euro'], ['Jump shot', 'shot'], ['Pass', 'pass'], ['Layup / dunk', 'finish'],
];

export async function renderMixamo(app) {
  let preview = null;
  const draw = async () => {
    const files = await getAllSlots().catch(() => ({}));
    const mode = mixamoBodyMode();
    app.innerHTML = `
    <div class="screen">
      ${topbar('Mixamo Characters')}
      <div class="two-col">
        <section class="panel">
          <h2>Realistic Mixamo bodies — your moves</h2>
          <p class="muted" style="font-size:13px;margin-top:-6px"><b>Grade 2K now comes with a realistic Mixamo character built in</b> — everyone who plays (you and your friends) sees it automatically, nothing to upload. You can also try a different Mixamo character on this computer below. <b>All the animation is still Grade 2K's own</b>: every crossover, hesi, step-back, spin, behind-the-back, between-the-legs, euro, shot, pass, layup and dunk — with the ball in the hands exactly like before. Each player keeps their height, wingspan, skin tone, team colors and (optionally) their own face and hair.</p>
          <ol class="steps">
            <li>Go to <a href="https://www.mixamo.com" target="_blank" rel="noopener">mixamo.com</a> and sign in with a free Adobe account.</li>
            <li>Open the <b>Characters</b> tab and pick a character (athletic ones in plain clothes work best — they get recolored to each player's team colors).</li>
            <li>Click <b>Download</b> → Format <b>FBX Binary (.fbx)</b> · Pose <b>T-pose</b> → <b>Download</b>. (No animations needed.)</li>
            <li>Upload the file on the right, then watch the preview run through every move.</li>
            <li>That only changes it on <b>this computer</b>. To give everyone a new character, it has to go into the game files (assets/mixamo/character.glb).</li>
          </ol>
          <p class="muted" style="font-size:12px">An uploaded file stays in this browser only. Remove it to go back to the game's character. Turn Mixamo bodies off any time to go back to the classic Grade 2K characters (helps on slow computers).</p>
        </section>
        <div class="sections">
          <section class="panel">
            <h2>Your character</h2>
            <div class="kb-row" style="gap:10px">
              <div style="min-width:0"><b>Mixamo character (.fbx, T-pose)</b>
                <div class="muted" style="font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${files.character ? `✓ Your upload: ${esc(files.character.name)} · ${mb(files.character.size)}` : 'Using the game\'s character (everyone sees this one)'}</div></div>
              <div style="display:flex;gap:6px;flex:none">
                <label class="btn small" style="margin:0">${files.character ? 'Replace' : 'Try my own'}<input type="file" accept=".fbx" id="file" hidden></label>
                ${files.character ? '<button class="btn small danger" id="del">✕</button>' : ''}
              </div>
            </div>
            <div class="field" style="margin-top:12px"><label>Use it for</label>
              <div class="seg" id="mode">${[['all', 'Everyone'], ['me', 'My player only'], ['off', 'Off (classic)']].map(([k, l]) => `<button data-m="${k}" class="${mode === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
            <label style="display:flex;gap:8px;align-items:center;font-size:14px"><input type="checkbox" id="heads" ${keepOwnHeads() ? 'checked' : ''}> Keep each player's own face &amp; hair</label>
          </section>
          <section class="panel">
            <h2>Preview — every move</h2>
            <div id="pv" style="height:340px;border-radius:12px;overflow:hidden;background:#0b1220;display:grid;place-items:center;position:relative" class="muted">Loading…</div>
            <div class="chips" id="moves" style="margin-top:8px">${MOVES.map(([l], i) => `<button class="chip" data-mv="${i}">${l}</button>`).join('')}</div>
          </section>
        </div>
      </div>
    </div>`;
    bindNav(app);
    $('#file', app).addEventListener('change', async (e) => {
      const file = e.target.files?.[0]; if (!file) return;
      if (!/\.fbx$/i.test(file.name)) { toast('Please choose the .fbx file from Mixamo'); return; }
      try { await saveSlot('character', file); await prepareMixamoBody({ force: true }); toast('Character saved'); }
      catch (err) { toast(err.message || 'Could not read that file'); await removeSlot('character'); }
      await draw();
    });
    $('#del', app)?.addEventListener('click', async () => {
      if (!(await confirmModal('Remove your uploaded character?', "You'll go back to the game's own Mixamo character. You can upload it again any time.", 'Remove'))) return;
      await removeSlot('character'); location.reload();
    });
    $('#mode', app).onclick = (e) => { const b = e.target.closest('[data-m]'); if (!b || b.disabled) return; setMixamoBodyMode(b.dataset.m); toast(b.dataset.m === 'off' ? 'Built-in characters' : b.dataset.m === 'me' ? 'Mixamo body on your player — go test it in a game' : 'Mixamo bodies on every player'); draw(); };
    $('#heads', app).onchange = (e) => { setKeepOwnHeads(e.target.checked); draw(); };
    preview?.dispose(); preview = null;
    {
      try { preview = await mountPreview($('#pv', app)); }
      catch (e) { console.error(e); $('#pv', app).textContent = e.message || 'Could not read that character file. Re-download it from Mixamo as FBX Binary, T-pose.'; }
      $('#moves', app).onclick = (e) => { const b = e.target.closest('[data-mv]'); if (b) preview?.play(+b.dataset.mv); };
    }
  };
  await draw();
  return () => preview?.dispose();
}

/** Your MyPLAYER (or the first player) on a Mixamo body, running the game's real moves in a little sim. */
export async function mountPreview(el, { player = null } = {}) {
  await prepareMixamoBody({ force: true, players: player ? [player] : null });
  const { GameSim, EMPTY_COMMAND } = await import('../game/sim.js');
  const { buildCharacter } = await import('../game/character/rig.js');
  const { CharacterAnimator } = await import('../game/character/animator.js');
  const { loadOfficialPlayers } = await import('../cloud/official.js');
  const p0 = player || getMyPlayer() || getPlayers()[0] || (await loadOfficialPlayers())[0];
  if (!p0) throw new Error('Make or pick a player first to preview');
  const pl = structuredClone(p0);
  const mate = { ...structuredClone(pl), id: 'mate' };
  const sim = new GameSim({ players: [{ ...pl, id: 's0', team: 0 }, { ...mate, id: 's1', team: 0 }], halfCourt: true });
  const a = sim.actors[0], m8 = sim.actors[1], hoop = sim.targetHoop(a);
  el.innerHTML = '<div id="pvl" style="position:absolute;top:8px;left:10px;color:#fff;font-weight:800;z-index:1"></div>';
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.toneMapping = THREE.ACESFilmicToneMapping;
  el.appendChild(renderer.domElement);
  const scene = new THREE.Scene(); scene.background = new THREE.Color('#0b1220');
  scene.add(new THREE.HemisphereLight('#cfe0ff', '#3a2414', 1.5));
  const key = new THREE.DirectionalLight('#fff', 2.2); key.position.set(2, 5, 3); scene.add(key);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshStandardMaterial({ color: '#c98d55', roughness: 0.6 }));
  floor.rotation.x = -Math.PI / 2; scene.add(floor);
  const ch = buildCharacter(pl, { shadows: false, detail: 'high' }); scene.add(ch.root);
  const anim = new CharacterAnimator(ch, pl);
  const prevMode = mixamoBodyMode(); setMixamoBodyMode('me');
  const body = await attachMixamoBody(ch, pl, { mine: true, shadows: false });
  setMixamoBodyMode(prevMode);
  if (!body) throw new Error('Could not build the Mixamo body');
  const { ballMaterial } = await import('../game/textures.js');
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.12, 32, 20), ballMaterial()); scene.add(ball);
  const cam = new THREE.PerspectiveCamera(38, 1, 0.05, 80);
  const size = () => { const w = el.clientWidth, h = el.clientHeight; renderer.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); };
  size();
  let idx = 0, t = 0, fired = false, raf, alive = true, last = performance.now(), auto = true;
  const reset = () => {
    a.action = null; a.vel = { x: 0, y: 0, z: 0 }; a.onGround = true; a.held = false; a.moveCd = 0; a.chainUntil = 0; a.energy = 1; a.stumble = 0;
    const far = MOVES[idx][1] === 'finish' ? 4.2 : MOVES[idx][1] === 'euro' ? 5 : 6.5;
    a.pos = { x: hoop.x - far, y: 0, z: 0 }; a.facing = Math.PI / 2; m8.pos = { x: hoop.x - 6, y: 0, z: 4.5 };
    sim._giveBall(a); t = 0; fired = false;
    $('#pvl', el).textContent = MOVES[idx][0];
  };
  reset();
  const loop = (now) => {
    if (!alive) return;
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const steps = Math.max(1, Math.round(dt * 60));
    for (let s = 0; s < steps; s++) {
      t += 1 / 60;
      const mv = MOVES[idx][1], c = { ...EMPTY_COMMAND() };
      if (t > 0.7 && !fired) {
        fired = true;
        if (mv === 'shot') c.shoot = true; else if (mv === 'pass') c.pass = true; else if (mv === 'finish') c.finish = true; else if (mv) c.move = mv;
      }
      if (mv === 'shot' && t > 0.7 && t < 1.05) c.shoot = true;
      if (mv === 'finish' || mv === 'euro') c.moveX = 1; else if (t < 0.7) c.moveX = 0.25;
      sim.step(1 / 60, [c, EMPTY_COMMAND()]); sim.drainEvents();
      anim.update(a, sim.ball, 1 / 60);
      if (t > 2.6) { if (auto) idx = (idx + 1) % MOVES.length; reset(); }
    }
    ball.position.set(sim.ball.pos.x, sim.ball.pos.y, sim.ball.pos.z);
    const f = Math.sin(now / 4000) * 0.9;
    cam.position.set(a.pos.x + Math.sin(f) * 4.4 - 1.2, 1.5 + a.pos.y * 0.6, a.pos.z + Math.cos(f) * 4.4);
    cam.lookAt(a.pos.x, 1.1 + a.pos.y * 0.6, a.pos.z);
    renderer.render(scene, cam);
  };
  raf = requestAnimationFrame(loop);
  return {
    play(i) { idx = i; auto = false; reset(); },
    dispose() { alive = false; cancelAnimationFrame(raf); body.dispose(); renderer.dispose(); renderer.forceContextLoss?.(); },
  };
}
