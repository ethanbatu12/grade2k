// Characters page: the admin adds realistic 3D characters (Ara 3D Gen, Mixamo, …) for EVERYONE, then picks who
// looks like who. The game's own animations drive every character (see game/character/retarget.js), and each
// player's height, wingspan, weight and ratings still shape their body in-game.
import { topbar, bindNav, esc, $, $$, toast, confirmModal } from './common.js';
import { CHARACTERS, loadCloudCharacters, addTempCharacter, removeTempCharacter, characterInfo } from '../game/mixamo.js';
import { getPlayers, savePlayer, displayName, fmtHeight } from '../store.js';

const mb = (b) => `${(b / 1048576).toFixed(1)} MB`;

export async function renderCharacters(app) {
  let alive = true, preview = null, pending = null, tempUrl = null, assignTimer = 0;
  const cloud = await import('../cloud/cloud.js');
  const online = cloud.isConfigured() && !!cloud.getMode();
  const admin = online ? await cloud.isAdmin() : false;
  await loadCloudCharacters(true);

  const steps = `
    <ol class="steps" style="margin:0;padding-left:20px;line-height:1.65;font-size:14px">
      <li>Open <b>Ara 3D Gen</b> and make your person: face, skin, hair, build. A <b>medium skin tone</b> is easiest to adjust later.</li>
      <li>Export: format <b>GLB</b> (FBX also works), <b>Rigged</b> (with a skeleton). <b>No animations</b> — the game makes all the movement.</li>
      <li>If it asks: <b>T-pose or A-pose</b>, textures <b>2048 or smaller</b>, and <b>keep the hair as its own part</b>.</li>
      <li>Come back here, pick the file, give it a name, and press <b>Check it</b>. The game checks the skeleton, shrinks it for the web and runs it through every move.</li>
      <li>Looks right? Press <b>Add for everyone</b>. Then choose who uses it under <b>Who looks like who</b> (or in each player's editor).</li>
    </ol>
    <p class="muted" style="font-size:13px;margin:10px 0 0">Skeleton not recognized? Upload the file to <b>mixamo.com</b>, let it auto-rig the character, download it as <b>FBX Binary · T-pose · without animation</b>, and add that file here instead.</p>
    <p class="muted" style="font-size:13px;margin:6px 0 0">Height, wingspan, weight and strength still come from each player's card, so the same character looks taller, longer or bigger on different players.</p>`;

  const draw = () => {
    const mine = getPlayers();
    app.innerHTML = `
    <div class="screen">
      ${topbar('Characters')}
      <div class="creator">
        <aside class="creator-side">
          <div class="panel">
            <h2 id="pv-title">Preview</h2>
            <div id="pv" style="position:relative;height:420px;border-radius:12px;overflow:hidden;background:#0b1220"><p class="muted" style="padding:14px;font-size:13px">Press Preview on a character, or Check it on a new file.</p></div>
          </div>
        </aside>
        <div class="sections">
          ${!online ? `<section class="panel"><p class="muted" style="margin:0">Sign in online to add characters for everyone. You can still preview the characters below.</p></section>` : ''}
          ${admin ? `
          <section class="panel">
            <h2>Make a character in Ara 3D Gen</h2>
            ${steps}
          </section>
          <section class="panel">
            <h2>Add a character</h2>
            <div class="form-grid">
              <div class="field"><label for="c-file">Character file (.glb, .gltf or .fbx)</label><input class="input" type="file" id="c-file" accept=".glb,.gltf,.fbx"></div>
              <div class="field"><label for="c-name">Name (shown in the player editor)</label><input class="input" id="c-name" maxlength="40" placeholder="e.g. Tall Guy"></div>
            </div>
            <div style="display:flex;gap:10px;margin-top:12px;flex-wrap:wrap">
              <button class="btn" id="c-check">Check it</button>
              <button class="btn primary" id="c-add" disabled>Add for everyone</button>
            </div>
            <div id="c-report" style="margin-top:12px;font-size:14px"></div>
          </section>` : online ? `<section class="panel"><p class="muted" style="margin:0">Only the game's admin can add characters. Everyone sees the ones below.</p></section>` : ''}
          <section class="panel">
            <h2>Characters in the game <span class="muted" style="font-size:14px">(${CHARACTERS.filter(c => !c.temp).length})</span></h2>
            <div id="c-list">${CHARACTERS.filter(c => !c.temp).map(c => `
              <div class="row" style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid rgba(255,255,255,.06)">
                <div style="flex:1;min-width:0"><b>${esc(c.name)}</b> <span class="muted" style="font-size:12px">${c.cloud ? (c.size ? mb(c.size) : 'uploaded') : 'built in'}</span></div>
                <button class="btn small" data-pv="${esc(c.id)}">Preview</button>
                ${admin && c.cloud ? `<button class="btn small" data-rename="${esc(c.id)}">Rename</button><button class="btn small danger" data-del="${esc(c.id)}">Remove</button>` : ''}
              </div>`).join('')}</div>
          </section>
          ${admin ? `
          <section class="panel">
            <h2>Who looks like who</h2>
            ${mine.length ? `<p class="muted" style="font-size:13px;margin-top:-6px">Saved to each player right away (and to your official players online). Automatic = the game picks one from the player's id.</p>
            <div id="c-assign">${mine.map(p => `
              <div style="display:flex;align-items:center;gap:10px;padding:6px 0">
                <div style="flex:1;min-width:0"><b>${esc(displayName(p))}</b> <span class="muted" style="font-size:12px">${esc(p.position)} · ${fmtHeight(p.heightIn)} · ${p.weightLb} lb</span></div>
                <select class="input" data-assign="${esc(p.id)}" style="max-width:200px"><option value="">Automatic (${esc(characterInfo(p).name)})</option>${CHARACTERS.filter(c => !c.temp).map(c => `<option value="${esc(c.id)}" ${c.id === p.appearance?.mixamo ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
                <button class="btn small" data-pvp="${esc(p.id)}">Preview</button>
              </div>`).join('')}</div>` : '<p class="muted" style="margin:0">Make some players first.</p>'}
          </section>` : ''}
        </div>
      </div>
    </div>`;
    bindNav(app);
    bind();
  };

  const showPreview = async (player, title) => {
    preview?.dispose(); preview = null;
    const el = $('#pv', app); if (!el) return;
    $('#pv-title', app).textContent = title;
    el.innerHTML = '<p class="muted" style="padding:14px;font-size:13px">Loading…</p>';
    try {
      const { mountPreview } = await import('./mixamo.js');
      const pv = await mountPreview(el, { player });
      if (!alive) pv.dispose(); else preview = pv;
    } catch (e) { el.innerHTML = `<p class="muted" style="padding:14px;font-size:13px">Couldn't show it: ${esc(e.message || e)}</p>`; }
  };
  // a stand-in player for previewing a character: your first player (their body), wearing that character
  const stand = (id) => { const base = getPlayers()[0]; return base ? { ...structuredClone(base), id: 'pv', appearance: { ...(base.appearance || {}), mixamo: id } } : null; };

  const bind = () => {
    $$('[data-pv]', app).forEach(b => b.onclick = async () => {
      const c = CHARACTERS.find(x => x.id === b.dataset.pv);
      const p = stand(c.id) || (await (await import('../cloud/official.js')).loadOfficialPlayers())[0];
      if (!p) return toast('Make a player first to preview');
      p.appearance = { ...(p.appearance || {}), mixamo: c.id };
      showPreview(p, c.name);
    });
    $$('[data-pvp]', app).forEach(b => b.onclick = () => { const p = getPlayers().find(x => x.id === b.dataset.pvp); if (p) showPreview(structuredClone(p), displayName(p)); });
    $$('[data-assign]', app).forEach(s => s.onchange = () => {
      const p = getPlayers().find(x => x.id === s.dataset.assign); if (!p) return;
      p.appearance = { ...(p.appearance || {}) };
      if (s.value) p.appearance.mixamo = s.value; else delete p.appearance.mixamo;
      savePlayer(p);
      clearTimeout(assignTimer);
      assignTimer = setTimeout(async () => { try { await (await import('../cloud/sync.js')).flushNow(); } catch {} }, 800);
      toast(`${displayName(p)}: ${s.value ? CHARACTERS.find(c => c.id === s.value)?.name : 'automatic'}`);
    });
    $$('[data-rename]', app).forEach(b => b.onclick = async () => {
      const c = CHARACTERS.find(x => x.id === b.dataset.rename);
      const name = prompt('New name', c.name); if (!name || !name.trim()) return;
      try { await cloud.renameCharacter(c.id, name.trim().slice(0, 40)); await loadCloudCharacters(true); toast('Renamed'); draw(); }
      catch (e) { toast(e.message || 'Could not rename'); }
    });
    $$('[data-del]', app).forEach(b => b.onclick = async () => {
      const c = CHARACTERS.find(x => x.id === b.dataset.del);
      if (!(await confirmModal(`Remove ${c.name}?`, 'Everyone stops seeing this character. Players using it go back to an automatic character. This deletes the uploaded file and cannot be undone.', 'Remove'))) return;
      try { await cloud.deleteCharacter(c.id, c.path); await loadCloudCharacters(true); toast('Removed'); draw(); }
      catch (e) { toast(e.message || 'Could not remove'); }
    });

    const fileIn = $('#c-file', app); if (!fileIn) return;
    const report = $('#c-report', app), addBtn = $('#c-add', app);
    fileIn.onchange = () => {
      pending = null; addBtn.disabled = true; report.innerHTML = '';
      const f = fileIn.files?.[0];
      if (f && !$('#c-name', app).value) $('#c-name', app).value = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 40);
    };
    $('#c-check', app).onclick = async () => {
      const f = fileIn.files?.[0]; if (!f) return toast('Pick a character file first');
      const name = $('#c-name', app).value.trim(); if (!name) return toast('Give it a name');
      const btn = $('#c-check', app); btn.disabled = true; addBtn.disabled = true; pending = null;
      const say = (t) => { report.innerHTML = `<p class="muted" style="margin:0">${esc(t)}</p>`; };
      try {
        const prep = await import('../game/character/charprep.js');
        say(`Loading ${f.name} (${mb(f.size)})…`);
        const { scene } = await prep.loadCharacterFile(f);
        const info = prep.inspectCharacter(scene);
        if (!info.ok) {
          report.innerHTML = `<p style="margin:0 0 6px"><b>❌ Can't use this one yet</b></p><ul style="margin:0;padding-left:18px">${info.problems.map(p => `<li>${esc(p)}</li>`).join('')}</ul>`;
          return;
        }
        const blob = await prep.packCharacter(scene, { onStep: say });
        const id = prep.slugify(name).replace(/^-+/, '') + (CHARACTERS.some(c => c.id === prep.slugify(name) && !c.temp) ? '-' + Date.now().toString(36).slice(-4) : '');
        if (blob.size > 48 * 1048576) {
          report.innerHTML = `<p style="margin:0"><b>❌ Still too big (${mb(blob.size)}).</b> Export it again with smaller textures (1024 or 2048) or fewer polygons.</p>`;
          return;
        }
        if (tempUrl) { URL.revokeObjectURL(tempUrl); removeTempCharacter('new-character'); }
        tempUrl = URL.createObjectURL(blob);
        addTempCharacter('new-character', name, tempUrl);
        pending = { id: id.length >= 2 ? id : 'character-' + Date.now().toString(36), name, blob };
        report.innerHTML = `
          <p style="margin:0 0 6px"><b>✅ Works with the game</b> — watch the preview run every move.</p>
          <ul style="margin:0;padding-left:18px;line-height:1.6" class="muted">
            <li>Skeleton: ${esc(info.rig)} · ${info.matched}/${info.needed} key bones found${info.missingNice.length ? ` (missing extras: ${esc(info.missingNice.join(', '))} — fine)` : ''}</li>
            <li>Size: ${mb(f.size)} → <b>${mb(blob.size)}</b> after shrinking</li>
            <li>${info.tris.toLocaleString()} triangles · ${info.meshes} parts · ${info.materials} materials · textures up to ${info.maxTex}px</li>
            ${info.tris > 150000 ? '<li>⚠️ Lots of triangles: with 10 players on court it may run slower on weak laptops. A lower-detail export helps.</li>' : ''}
          </ul>`;
        addBtn.disabled = false;
        const p = stand('new-character') || (await (await import('../cloud/official.js')).loadOfficialPlayers()).map(x => ({ ...structuredClone(x), appearance: { ...(x.appearance || {}), mixamo: 'new-character' } }))[0];
        if (p) showPreview(p, `${name} (not added yet)`);
      } catch (e) {
        console.error(e);
        report.innerHTML = `<p style="margin:0"><b>❌ Couldn't read that file:</b> ${esc(e.message || e)}</p>`;
      } finally { btn.disabled = false; }
    };
    addBtn.onclick = async () => {
      if (!pending) return;
      addBtn.disabled = true; const label = addBtn.textContent; addBtn.textContent = `Uploading ${mb(pending.blob.size)}…`;
      try {
        await cloud.uploadCharacter(pending.id, pending.name, pending.blob);
        removeTempCharacter('new-character');
        await loadCloudCharacters(true);
        toast(`${pending.name} added — everyone can see it now`);
        pending = null; draw();
      } catch (e) {
        toast(/bucket|not found|relation|characters/i.test(e.message || '') ? 'Run supabase/characters.sql in Supabase first (see the README)' : (e.message || 'Upload failed'));
        addBtn.disabled = false; addBtn.textContent = label;
      }
    };
  };

  draw();
  return () => { alive = false; preview?.dispose(); removeTempCharacter('new-character'); if (tempUrl) URL.revokeObjectURL(tempUrl); clearTimeout(assignTimer); };
}
