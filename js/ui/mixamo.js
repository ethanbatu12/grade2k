// Mixamo page: step-by-step guide, upload slots for each animation, a 3D preview, and the on/off switch.
import * as THREE from 'three';
import { topbar, bindNav, esc, $, $$, toast, confirmModal } from './common.js';
import { SLOTS, saveSlot, removeSlot, getAllSlots, loadMixamoCharacter, isMixamoEnabled, setMixamoEnabled } from '../game/mixamo.js';

const mb = (b) => `${(b / 1048576).toFixed(1)} MB`;

export async function renderMixamo(app) {
  let files = {};
  let preview = null;

  const draw = async () => {
    files = await getAllSlots().catch(() => ({}));
    const ready = files.character && files.idle && files.run;
    app.innerHTML = `
    <div class="screen">
      ${topbar('Mixamo Animations')}
      <div class="two-col">
        <section class="panel">
          <h2>How to get Mixamo animations</h2>
          <p class="muted" style="font-size:13px;margin-top:-6px">Mixamo is Adobe's free library of motion-captured animations. You need your own free Adobe account, so you download the files and this page plugs them into the game. It takes about 10 minutes.</p>
          <ol class="steps">
            <li>Go to <a href="https://www.mixamo.com" target="_blank" rel="noopener">mixamo.com</a> and sign in (or create a free Adobe account).</li>
            <li><b>Pick a character:</b> open the <b>Characters</b> tab and click one. Click <b>Download</b> → Format <b>FBX Binary (.fbx)</b>, Pose <b>T-pose</b> → Download. Put it in the <i>Character</i> slot.</li>
            <li><b>Download animations</b> with that character still selected: open the <b>Animations</b> tab, search each name in the list on the right, click the best one, then <b>Download</b> with:
              <ul style="margin:6px 0">
                <li>Format: <b>FBX Binary (.fbx)</b></li>
                <li>Skin: <b>Without Skin</b> (smaller files)</li>
                <li>Frames per second: <b>30</b></li>
                <li>For <b>Walk</b> and <b>Run</b>: tick <b>In Place</b> before downloading.</li>
              </ul>
            </li>
            <li>Drop each file into its slot on the right. <b>Character, Idle and Run are required</b>; the rest are optional and fall back to the closest one you have.</li>
            <li>Turn on <b>Use in games</b>. Your player will now use the Mixamo character and its motion-captured moves.</li>
          </ol>
          <p class="muted" style="font-size:12px">Files stay in this browser (they're too big for the cloud save) — upload them again on another computer. The built-in Grade 2K characters (with your classmates' looks, jerseys and hands that grab the ball) come back whenever you turn this off.</p>
        </section>

        <div class="sections">
          <section class="panel">
            <h2 style="display:flex;justify-content:space-between;align-items:center;gap:10px">Your files
              <label style="font-family:var(--body);font-size:14px;text-transform:none;letter-spacing:0;display:flex;gap:8px;align-items:center;font-weight:600">
                <input type="checkbox" id="enabled" ${isMixamoEnabled() ? 'checked' : ''} ${ready ? '' : 'disabled'}> Use in games
              </label>
            </h2>
            ${ready ? '' : '<p class="muted" style="font-size:13px;margin-top:-6px">Add Character, Idle and Run to switch it on.</p>'}
            <div id="slots" style="display:flex;flex-direction:column;gap:6px">
              ${SLOTS.map(s => {
                const f = files[s.id];
                return `<div class="kb-row" style="gap:10px">
                  <div style="min-width:0"><b>${esc(s.label)}</b>${s.required ? ' <span class="pill" style="background:#7c2d12;color:#fed7aa">required</span>' : ''}
                    <div class="muted" style="font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${f ? `✓ ${esc(f.name)} · ${mb(f.size)}` : `Search Mixamo for: ${esc(s.search)}`}</div></div>
                  <div style="display:flex;gap:6px;flex:none">
                    ${f && s.id !== 'character' ? `<button class="btn small" data-play="${s.id}">Preview</button>` : ''}
                    <label class="btn small" style="margin:0">${f ? 'Replace' : 'Upload'}<input type="file" accept=".fbx" data-slot="${s.id}" hidden></label>
                    ${f ? `<button class="btn small danger" data-del="${s.id}">✕</button>` : ''}
                  </div>
                </div>`;
              }).join('')}
            </div>
          </section>
          <section class="panel">
            <h2>Preview</h2>
            <div id="pv" style="height:320px;border-radius:12px;overflow:hidden;background:#0b1220;display:grid;place-items:center" class="muted">${files.character ? 'Loading…' : 'Upload a character to preview it here.'}</div>
          </section>
        </div>
      </div>
    </div>`;
    bindNav(app);
    $('#enabled', app)?.addEventListener('change', (e) => { setMixamoEnabled(e.target.checked); toast(e.target.checked ? 'Mixamo character on for games' : 'Back to the built-in characters'); });
    $$('[data-slot]', app).forEach(inp => inp.addEventListener('change', async () => {
      const file = inp.files?.[0]; if (!file) return;
      if (!/\.fbx$/i.test(file.name)) { toast('Please choose a .fbx file from Mixamo'); return; }
      try { await saveSlot(inp.dataset.slot, file); toast(`${SLOTS.find(s => s.id === inp.dataset.slot).label} saved`); }
      catch (e) { toast('Could not save that file (browser storage full?)'); }
      await draw();
    }));
    $$('[data-del]', app).forEach(b => b.addEventListener('click', async () => {
      if (!(await confirmModal('Remove this file?', 'You can upload it again any time.', 'Remove'))) return;
      await removeSlot(b.dataset.del);
      if (b.dataset.del === 'character' || b.dataset.del === 'idle' || b.dataset.del === 'run') setMixamoEnabled(false);
      await draw();
    }));
    $$('[data-play]', app).forEach(b => b.addEventListener('click', () => preview?.play(b.dataset.play)));
    preview?.dispose(); preview = null;
    if (files.character) {
      try { preview = await mountPreview($('#pv', app), files); }
      catch (e) { console.error(e); $('#pv', app).textContent = 'Could not read that character file. Re-download it as FBX Binary with skin.'; }
    }
  };
  await draw();
  return () => preview?.dispose();
}

async function mountPreview(el, files) {
  const player = await loadMixamoCharacter(1.85, { shadows: false, files });
  el.innerHTML = '';
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  el.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0b1220');
  scene.add(new THREE.HemisphereLight('#cfe0ff', '#3a2414', 1.4));
  const key = new THREE.DirectionalLight('#fff', 2.2); key.position.set(2, 4, 3); scene.add(key);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(1.6, 40), new THREE.MeshStandardMaterial({ color: '#c98d55', roughness: 0.6 }));
  floor.rotation.x = -Math.PI / 2; scene.add(floor);
  scene.add(player.root);
  const cam = new THREE.PerspectiveCamera(35, 1, 0.1, 50);
  const size = () => { const w = el.clientWidth, h = el.clientHeight; renderer.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); };
  size();
  const fake = { pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, z: 0 }, facing: 0, onGround: true, hasBall: true, action: null, defending: false };
  let forced = null, t0 = performance.now(), last = t0, raf, alive = true;
  const loop = (now) => {
    if (!alive) return;
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const t = (now - t0) / 1000;
    cam.position.set(Math.sin(t * 0.3) * 4.2, 1.6, Math.cos(t * 0.3) * 4.2); cam.lookAt(0, 0.95, 0);
    if (forced) {
      if (player.state !== forced) { const a = player.actions[forced]; Object.values(player.actions).forEach(x => x !== a && x.fadeOut(0.15)); a.reset().fadeIn(0.15).play(); player.state = forced; }
      player.mixer.update(dt);
      player.root.position.set(0, 0, 0);
    } else player.update(fake, null, dt);
    renderer.render(scene, cam);
  };
  raf = requestAnimationFrame(loop);
  return {
    play(slot) { forced = slot; player.state = null; },
    dispose() { alive = false; cancelAnimationFrame(raf); player.dispose(); renderer.dispose(); renderer.forceContextLoss?.(); },
  };
}
