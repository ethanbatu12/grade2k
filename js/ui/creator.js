import { ATTRIBUTES, ATTR_GROUPS, POSITIONS, POSITION_NAMES, TEMPLATES, calcOverall, clamp } from '../data/attributes.js';
import { ARCHETYPES, rankArchetypes, getArchetype } from '../data/archetypes.js';
import { getBadges } from '../data/badges.js';
import { newPlayer, getPlayer, savePlayer, deletePlayer, duplicatePlayer, fmtHeight, displayName, getMyPlayerId, setMyPlayerId, getPlayers } from '../store.js';
import { ratingsLocked, canCreatePlayers } from '../cloud/sync.js';
import { CHARACTERS } from '../game/mixamo.js';
import { playerCard, topbar, bindNav, esc, $, $$, confirmModal, toast, ovrColor, badgeChip } from './common.js';

const SKINS = ['#f6d7c3', '#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#5c3a21', '#3b2416'];
const HAIR_COLORS = ['#0f0f0f', '#3b2416', '#6b4423', '#b07b3c', '#e3c16f', '#9ca3af', '#dc2626', '#2563eb'];
const JERSEYS = ['#1d4ed8', '#dc2626', '#16a34a', '#7c3aed', '#f59e0b', '#0ea5e9', '#111827', '#f8fafc', '#db2777', '#0f766e'];
const HAIR_STYLES = { bald: 'Bald', buzz: 'Buzz cut', fade: 'Fade', short: 'Short', curly: 'Curly top', afro: 'Afro', braids: 'Braids', long: 'Long' };
const ACCESSORIES = { none: 'None', headband: 'Headband', sleeve: 'Arm sleeve', both: 'Headband + sleeve' };

export function renderCreator(app, id) {
  const editing = !!id;
  const existing = editing ? getPlayer(id) : null;
  if (editing && !existing) {
    app.innerHTML = `<div class="screen">${topbar('Player not found')}<p class="muted">That player was deleted.</p></div>`;
    bindNav(app);
    return;
  }
  if (!editing && !canCreatePlayers()) {
    app.innerHTML = `<div class="screen">${topbar('Create a Player')}<div class="panel empty"><h2>Pick a player</h2><p class="muted">Only the game's owner can create players. Choose one of the ⭐ official players in Play Now or Play Online.</p><button class="btn primary" data-nav="#/play">Play Now</button></div></div>`;
    bindNav(app); return;
  }
  const p = editing ? structuredClone(existing) : newPlayer();
  if (!editing) p.number = Math.floor(Math.random() * 99) + 1;
  // signed in as anyone but the admin: ratings (and an existing player's position) are set by the admin only
  const locked = ratingsLocked();
  if (locked && !editing) for (const k of Object.keys(p.attributes)) p.attributes[k] = 60;
  const initial = JSON.stringify(p);
  const dirty = () => JSON.stringify(p) !== initial;
  window.__leaveGuard = async () => !dirty() || confirmModal('Leave without saving?', 'Your changes to this player will be lost.', 'Leave');
  const onUnload = (e) => { if (dirty()) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', onUnload);
  const done = () => { window.__leaveGuard = null; window.removeEventListener('beforeunload', onUnload); };

  const heightOpts = (sel) => { let s = ''; for (let i = 58; i <= 90; i++) s += `<option value="${i}" ${i === sel ? 'selected' : ''}>${fmtHeight(i)}</option>`; return s; };
  const wingOpts = (h, sel) => { let s = ''; for (let i = h - 6; i <= h + 10; i++) s += `<option value="${i}" ${i === sel ? 'selected' : ''}>${fmtHeight(i)} (${i - h >= 0 ? '+' : ''}${i - h}")</option>`; return s; };
  const seg = (name, opts, val) => `<div class="seg" data-seg="${name}">${opts.map(o => `<button type="button" data-v="${esc(o)}" class="${o === val ? 'on' : ''}">${esc(o)}</button>`).join('')}</div>`;
  const swatches = (name, colors, val) => `<div class="swatches" data-sw="${name}">${colors.map(c => `<button type="button" class="sw ${c === val ? 'on' : ''}" data-v="${c}" style="background:${c}" aria-label="${c}"></button>`).join('')}<input type="color" data-color="${name}" value="${esc(val)}" title="Custom color"></div>`;

  app.innerHTML = `
  <div class="screen">
    ${topbar(editing ? `Edit ${displayName(p)}` : 'Create a Player')}
    <div class="creator">
      <aside class="creator-side">
        <div id="preview"></div>
        <div class="panel">
          <h2>3D look</h2>
          <div id="pv3d" style="position:relative;height:340px;border-radius:12px;overflow:hidden;background:#0b1220"></div>
          <p class="muted" style="font-size:12px;margin:8px 0 0">Height, wingspan, weight and strength change the body. Pick the face / body under Appearance.</p>
        </div>
        <div class="panel">
          <h2>Overall</h2>
          <div class="ovr-big"><div class="n" id="ovr"></div><div class="muted" id="ovr-note" style="font-size:13px;line-height:1.4"></div></div>
        </div>
        <div class="panel">
          <h2>Archetype</h2>
          <select class="input" id="arch" style="width:100%"></select>
          <p class="muted" id="arch-desc" style="font-size:13px;margin:10px 0 0;line-height:1.4"></p>
        </div>
        <div class="panel">
          <h2>Badges <span class="muted" id="badge-count" style="font-size:14px"></span></h2>
          <div class="badge-list" id="badges"></div>
        </div>
      </aside>

      <div class="sections">
        <section class="panel">
          <h2>Identity</h2>
          <div class="form-grid">
            <div class="field"><label for="f-name">Name</label><input class="input" id="f-name" maxlength="40" value="${esc(p.name)}" placeholder="First Last"></div>
            <div class="field"><label for="f-nick">Nickname (optional)</label><input class="input" id="f-nick" maxlength="20" value="${esc(p.nickname)}" placeholder="Shown on court"></div>
            <div class="field"><label for="f-num">Jersey #</label><input class="input" id="f-num" type="number" min="0" max="99" value="${esc(p.number)}"></div>
            <div class="field"><label>Dominant hand</label>${seg('hand', ['Right', 'Left'], p.hand)}</div>
          </div>
          <div class="field" style="margin-top:12px"><label>Position${locked && editing ? ' <span class="muted">(set by the admin)</span>' : ''}</label>${seg('position', POSITIONS, p.position)}</div>
        </section>

        <section class="panel">
          <h2>Body</h2>
          <div class="form-grid">
            <div class="field"><label for="f-h">Height</label><select class="input" id="f-h">${heightOpts(p.heightIn)}</select></div>
            <div class="field"><label for="f-w">Wingspan</label><select class="input" id="f-w">${wingOpts(p.heightIn, p.wingspanIn)}</select></div>
            <div class="field"><label for="f-lb">Weight (lb)</label><input class="input" id="f-lb" type="number" min="90" max="350" value="${esc(p.weightLb)}"></div>
          </div>
          <p class="muted" style="font-size:12px;margin:10px 0 0">Height and wingspan set your reach on the court — they decide whether you can dunk.</p>
        </section>

        <section class="panel">
          <h2>Appearance</h2>
          <div class="form-grid" style="grid-template-columns:repeat(auto-fill,minmax(260px,1fr))">
            <div class="field"><label>Skin tone</label>${swatches('skin', SKINS, p.appearance.skin)}</div>
            <div class="field"><label>Hair color</label>${swatches('hairColor', HAIR_COLORS, p.appearance.hairColor)}</div>
            <div class="field"><label>Jersey color</label>${swatches('jersey', JERSEYS, p.appearance.jersey)}</div>
            <div class="field"><label>Number / trim color</label>${swatches('jerseyAccent', ['#ffffff', '#111827', '#fbbf24', '#ef4444'], p.appearance.jerseyAccent)}</div>
            <div class="field"><label>Shoes</label>${swatches('shoes', ['#f8fafc', '#111827', '#ef4444', '#f59e0b', '#22c55e', '#3b82f6'], p.appearance.shoes)}</div>
            <div class="field"><label for="f-body">3D character (face &amp; body)</label><select class="input" id="f-body"><option value="">Automatic</option>${CHARACTERS.map(c => `<option value="${esc(c.id)}" ${c.id === p.appearance.mixamo ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
            <div class="field"><label for="f-hair">Hair style</label><select class="input" id="f-hair">${Object.entries(HAIR_STYLES).map(([k, v]) => `<option value="${k}" ${k === p.appearance.hairStyle ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
            <div class="field"><label for="f-acc">Accessory</label><select class="input" id="f-acc">${Object.entries(ACCESSORIES).map(([k, v]) => `<option value="${k}" ${k === p.appearance.accessory ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
            <div class="field"><label>Photo (optional)</label>
              <div class="photo-row">
                <label class="btn small" style="margin:0">Upload photo<input type="file" id="f-photo" accept="image/*" hidden></label>
                <button type="button" class="btn small" id="photo-clear" ${p.photo ? '' : 'disabled'}>Remove</button>
              </div>
              <small class="muted" style="display:block;margin-top:6px">Shrunk and saved only in this browser.</small>
            </div>
          </div>
        </section>

        <section class="panel">
          <h2 style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">Attributes
            <span style="display:flex;gap:8px;align-items:center;font-family:var(--body);text-transform:none;letter-spacing:0;font-size:13px;font-weight:500">
              <select class="input" id="tpl">${Object.keys(TEMPLATES).map(t => `<option>${t}</option>`).join('')}</select>
              <button type="button" class="btn small" id="tpl-apply">Apply template</button>
            </span>
          </h2>
          ${locked ? '<p class="muted" style="margin-top:-6px;font-size:13px">🔒 Ratings are set by the game\'s admin. New players start at 60 across the board.</p>' : ''}
          <div class="attr-groups">
            ${ATTR_GROUPS.map(g => `
              <div class="attr-group">
                <h3>${g} <span class="muted" data-gavg="${g}"></span></h3>
                ${ATTRIBUTES.filter(a => a.group === g).map(a => `
                  <div class="attr">
                    <span>${a.label}</span>
                    <input type="range" min="1" max="99" value="${p.attributes[a.key]}" data-attr="${a.key}" aria-label="${a.label}">
                    <input type="number" min="1" max="99" value="${p.attributes[a.key]}" data-attrn="${a.key}" aria-label="${a.label} value">
                  </div>`).join('')}
              </div>`).join('')}
          </div>
        </section>

        <div class="save-bar">
          ${editing ? `<button class="btn danger" id="del">Delete</button><button class="btn" id="dup">Duplicate</button>` : ''}
          <button class="btn" data-nav="#/db">Cancel</button>
          <button class="btn primary" id="save">${editing ? 'Save changes' : 'Save player'}</button>
        </div>
      </div>
    </div>
  </div>`;
  bindNav(app);

  // ---------- live side panel ----------
  let updateSide = () => {
    $('#preview', app).innerHTML = playerCard(p);
    const ovr = calcOverall(p.attributes, p.position);
    const o = $('#ovr', app); o.textContent = ovr; o.style.color = ovrColor(ovr);
    $('#ovr-note', app).innerHTML = `Weighted for a <b>${esc(POSITION_NAMES[p.position])}</b>. Switch position to see how it changes.`;
    const ranked = rankArchetypes(p);
    const archSel = $('#arch', app);
    archSel.innerHTML = `<option value="">Auto — ${esc(ranked[0].name)}</option>` +
      ARCHETYPES.map(a => `<option value="${a.id}" ${p.archetypeOverride === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('');
    $('#arch-desc', app).textContent = getArchetype(p).desc + (p.archetypeOverride ? '' : `  Next best fit: ${ranked[1].name}.`);
    const badges = getBadges(p);
    $('#badge-count', app).textContent = `(${badges.length})`;
    $('#badges', app).innerHTML = badges.length
      ? badges.map(({ badge, tier }) => `<div class="badge-item">${badgeChip(tier, badge.name[0])}<div><b>${esc(badge.name)} <span class="muted" style="font-weight:500">· ${esc(tier.name)}</span></b><small>${esc(badge.effect)}${badge.active ? '' : ''}</small></div></div>`).join('')
      : `<p class="muted" style="font-size:13px;margin:0">Raise any attribute to 70+ to earn a Bronze badge (78 Silver, 86 Gold, 93 Hall of Fame).</p>`;
    for (const g of ATTR_GROUPS) {
      const keys = ATTRIBUTES.filter(a => a.group === g).map(a => p.attributes[a.key]);
      $(`[data-gavg="${g}"]`, app).textContent = `avg ${Math.round(keys.reduce((s, v) => s + v, 0) / keys.length)}`;
    }
  };

  const paintRange = (el) => {
    const v = Number(el.value);
    el.style.setProperty('--p', `${((v - 1) / 98) * 100}%`);
    el.style.setProperty('--fill', v >= 86 ? '#fbbf24' : v >= 70 ? '#4ade80' : v >= 50 ? '#ff7a1a' : '#f87171');
  };
  const setAttr = (key, val) => {
    val = clamp(Math.round(Number(val) || 1), 1, 99);
    p.attributes[key] = val;
    const r = $(`[data-attr="${key}"]`, app); r.value = val; paintRange(r);
    $(`[data-attrn="${key}"]`, app).value = val;
  };
  $$('[data-attr]', app).forEach(r => {
    paintRange(r);
    r.addEventListener('input', () => { setAttr(r.dataset.attr, r.value); updateSide(); });
  });
  $$('[data-attrn]', app).forEach(n => n.addEventListener('change', () => { setAttr(n.dataset.attrn, n.value); updateSide(); }));

  $('#tpl-apply', app).onclick = () => {
    const vals = TEMPLATES[$('#tpl', app).value]();
    for (const [k, v] of Object.entries(vals)) setAttr(k, v);
    updateSide();
  };

  // identity + body
  $('#f-name', app).addEventListener('input', e => { p.name = e.target.value; updateSide(); });
  $('#f-nick', app).addEventListener('input', e => { p.nickname = e.target.value; updateSide(); });
  $('#f-num', app).addEventListener('input', e => { p.number = clamp(parseInt(e.target.value, 10) || 0, 0, 99); updateSide(); });
  $('#f-lb', app).addEventListener('input', e => { p.weightLb = clamp(parseInt(e.target.value, 10) || 180, 90, 350); updateSide(); });
  $('#f-h', app).addEventListener('change', e => {
    const diff = p.wingspanIn - p.heightIn;
    p.heightIn = Number(e.target.value);
    p.wingspanIn = p.heightIn + clamp(diff, -6, 10);
    $('#f-w', app).innerHTML = wingOpts(p.heightIn, p.wingspanIn);
    updateSide();
  });
  $('#f-w', app).addEventListener('change', e => { p.wingspanIn = Number(e.target.value); updateSide(); });
  $('#f-hair', app).addEventListener('change', e => { p.appearance.hairStyle = e.target.value; updateSide(); });
  $('#f-acc', app).addEventListener('change', e => { p.appearance.accessory = e.target.value; updateSide(); });
  $('#f-body', app).addEventListener('change', e => { if (e.target.value) p.appearance.mixamo = e.target.value; else delete p.appearance.mixamo; updateSide(); });
  $('#arch', app).addEventListener('change', e => { p.archetypeOverride = e.target.value; updateSide(); });

  if (locked) {
    $$('[data-attr], [data-attrn], #tpl, #tpl-apply', app).forEach(el => { el.disabled = true; });
    if (editing) $$('[data-seg="position"] button', app).forEach(el => { el.disabled = true; });
  }
  $$('[data-seg]', app).forEach(s => s.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    $$('button', s).forEach(x => x.classList.toggle('on', x === b));
    p[s.dataset.seg] = b.dataset.v;
    updateSide();
  }));
  $$('[data-sw]', app).forEach(s => {
    const key = s.dataset.sw;
    s.addEventListener('click', e => {
      const b = e.target.closest('.sw'); if (!b) return;
      $$('.sw', s).forEach(x => x.classList.toggle('on', x === b));
      p.appearance[key] = b.dataset.v;
      $('input[type=color]', s).value = b.dataset.v;
      updateSide();
    });
    $('input[type=color]', s).addEventListener('input', e => {
      $$('.sw', s).forEach(x => x.classList.remove('on'));
      p.appearance[key] = e.target.value;
      updateSide();
    });
  });

  // photo: center-crop and shrink to 256px JPEG so it fits in localStorage
  $('#f-photo', app).addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      p.photo = await shrinkPhoto(file, 256);
      $('#photo-clear', app).disabled = false;
      updateSide();
    } catch { toast('Could not read that image'); }
    e.target.value = '';
  });
  $('#photo-clear', app).onclick = () => { p.photo = null; $('#photo-clear', app).disabled = true; updateSide(); };

  // save / delete / duplicate
  $('#save', app).onclick = () => {
    if (!p.name.trim() && !p.nickname.trim()) {
      toast('Give your player a name or nickname');
      $('#f-name', app).focus();
      return;
    }
    const saved = savePlayer(p);
    if (!saved) return;
    if (!getMyPlayerId() && getPlayers().length === 1) setMyPlayerId(saved.id); // first player = you
    toast(`${displayName(saved)} saved`);
    done();
    location.hash = '#/db';
  };
  if (editing) {
    $('#del', app).onclick = async () => {
      if (await confirmModal(`Delete ${displayName(p)}?`, 'This removes the player and their practice stats from this browser. It cannot be undone.')) {
        deletePlayer(p.id); toast('Player deleted'); done(); location.hash = '#/db';
      }
    };
    if (!canCreatePlayers()) $('#dup', app)?.remove();
    $('#dup', app) && ($('#dup', app).onclick = async () => {
      if (dirty() && !(await confirmModal('Duplicate without saving?', 'The copy is made from the last saved version. Your unsaved changes here will be lost.', 'Duplicate', false))) return;
      const copy = duplicatePlayer(p.id);
      if (copy) { toast('Duplicated — now editing the copy'); done(); location.hash = `#/edit/${copy.id}`; }
    });
  }
  // live 3D preview: rebuilt (after a short pause) when anything that changes the body changes
  let pv = null, pvKey = '', pvTimer = 0, alive = true, building = false;
  const bodyKey = () => JSON.stringify([p.heightIn, p.wingspanIn, p.weightLb, p.hand, p.position, p.appearance, p.attributes.strength, p.attributes.vertical]);
  const rebuild = async () => {
    if (!alive || building) return;
    const key = bodyKey(); if (key === pvKey) return;
    building = true; pvKey = key;
    try {
      pv?.dispose(); pv = null;
      const { mountPreview } = await import('./mixamo.js');
      const el = $('#pv3d', app); if (!el || !alive) return;
      pv = await mountPreview(el, { player: { ...structuredClone(p), id: p.id || 'preview' } });
      if (!alive) { pv.dispose(); pv = null; }
    } catch (e) { const el = $('#pv3d', app); if (el) el.innerHTML = `<p class="muted" style="padding:14px;font-size:13px">3D preview unavailable: ${esc(e.message || e)}</p>`; }
    finally { building = false; if (alive && bodyKey() !== pvKey) { pvKey = ''; schedule(); } }
  };
  const schedule = () => { clearTimeout(pvTimer); pvTimer = setTimeout(rebuild, 600); };
  const origUpdate = updateSide;
  updateSide = () => { origUpdate(); schedule(); };
  updateSide();
  return () => { alive = false; clearTimeout(pvTimer); pv?.dispose(); done(); };
}

function shrinkPhoto(file, size) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(img.width, img.height);
      const c = document.createElement('canvas');
      c.width = c.height = size;
      c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad image')); };
    img.src = url;
  });
}
