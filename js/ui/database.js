import { getPlayers, deletePlayer, duplicatePlayer, addDemoPlayers, getMyPlayerId, setMyPlayerId, displayName } from '../store.js';
import { calcOverall, POSITIONS } from '../data/attributes.js';
import { getArchetype } from '../data/archetypes.js';
import { playerCard, topbar, bindNav, esc, confirmModal, toast, $ } from './common.js';

const state = { q: '', sort: 'overall', dir: 'desc', pos: 'ALL' };

const SORTS = {
  name:      { label: 'Name',      get: p => displayName(p).toLowerCase(), defDir: 'asc' },
  overall:   { label: 'Overall',   get: p => calcOverall(p.attributes, p.position), defDir: 'desc' },
  position:  { label: 'Position',  get: p => POSITIONS.indexOf(p.position), defDir: 'asc' },
  height:    { label: 'Height',    get: p => p.heightIn, defDir: 'desc' },
  archetype: { label: 'Archetype', get: p => getArchetype(p).name, defDir: 'asc' },
};

export function renderDatabase(app) {
  app.innerHTML = `
  <div class="screen">
    ${topbar('Player Database', '<button class="btn primary" data-nav="#/create">+ Create a Player</button>')}
    <div class="toolbar">
      <input class="input search" id="q" type="search" placeholder="Search name, nickname, number, archetype…" value="${esc(state.q)}">
      <div class="chips" id="pos">${['ALL', ...POSITIONS].map(p => `<button class="chip ${state.pos === p ? 'on' : ''}" data-p="${p}">${p}</button>`).join('')}</div>
      <label class="muted" style="font-size:13px">Sort
        <select class="input" id="sort">${Object.entries(SORTS).map(([k, s]) => `<option value="${k}" ${state.sort === k ? 'selected' : ''}>${s.label}</option>`).join('')}</select>
      </label>
      <button class="btn small" id="dir" title="Flip sort order">${state.dir === 'desc' ? '↓ High→Low' : '↑ Low→High'}</button>
    </div>
    <div id="list"></div>
  </div>`;
  bindNav(app);

  const list = $('#list', app);
  const draw = () => {
    const all = getPlayers();
    const me = getMyPlayerId();
    if (!all.length) {
      list.innerHTML = `
        <div class="panel empty">
          <h2>No players yet</h2>
          <p class="muted">Create yourself and your classmates. Everything stays in this browser.</p>
          <div style="display:flex;gap:10px;justify-content:center;margin-top:16px;flex-wrap:wrap">
            <button class="btn primary" data-nav="#/create">Create a Player</button>
            <button class="btn" id="demo">Add 3 demo players</button>
          </div>
        </div>`;
      bindNav(list);
      $('#demo', list).onclick = () => { addDemoPlayers(); toast('Added 3 demo players'); draw(); };
      return;
    }
    const q = state.q.trim().toLowerCase();
    const s = SORTS[state.sort];
    const rows = all
      .filter(p => state.pos === 'ALL' || p.position === state.pos)
      .filter(p => !q || [p.name, p.nickname, String(p.number), p.position, getArchetype(p).name].some(v => String(v || '').toLowerCase().includes(q)))
      .sort((a, b) => {
        const x = s.get(a), y = s.get(b);
        const c = x < y ? -1 : x > y ? 1 : 0;
        return state.dir === 'asc' ? c : -c;
      });
    list.innerHTML = rows.length ? `<p class="muted" style="margin:0 0 12px;font-size:13px">${rows.length} of ${all.length} players</p><div class="grid">${rows.map(p => playerCard(p, {
      mine: p.id === me,
      actions: `
        <button class="btn small" data-act="edit">Edit</button>
        <button class="btn small" data-act="dup">Duplicate</button>
        <button class="btn small" data-act="me" ${p.id === me ? 'disabled' : ''}>${p.id === me ? 'Is you' : 'This is me'}</button>
        <button class="btn small danger" data-act="del">Delete</button>`,
    })).join('')}</div>` : `<div class="panel empty"><h2>No matches</h2><p class="muted">Try a different search or position.</p></div>`;
  };

  list.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const id = btn.closest('.card').dataset.id;
    const p = getPlayers().find(x => x.id === id);
    if (!p) return;
    switch (btn.dataset.act) {
      case 'edit': location.hash = `#/edit/${id}`; break;
      case 'dup': duplicatePlayer(id); toast(`Duplicated ${displayName(p)}`); draw(); break;
      case 'me': setMyPlayerId(id); toast(`${displayName(p)} is now your MyPLAYER`); draw(); break;
      case 'del':
        if (await confirmModal(`Delete ${displayName(p)}?`, 'This removes the player and their practice stats from this browser. It cannot be undone.')) {
          deletePlayer(id); toast('Player deleted'); draw();
        }
        break;
    }
  });

  $('#q', app).addEventListener('input', (e) => { state.q = e.target.value; draw(); });
  $('#sort', app).addEventListener('change', (e) => { state.sort = e.target.value; state.dir = SORTS[state.sort].defDir; renderDatabase(app); });
  $('#dir', app).addEventListener('click', () => { state.dir = state.dir === 'asc' ? 'desc' : 'asc'; renderDatabase(app); });
  $('#pos', app).addEventListener('click', (e) => { const b = e.target.closest('[data-p]'); if (b) { state.pos = b.dataset.p; renderDatabase(app); } });
  draw();
}
