import { getPlayers, getMyPlayerId, displayName, getStats } from '../store.js';
import { loadOfficialPlayers, getOfficialPlayer } from '../cloud/official.js';
import { canCreatePlayers } from '../cloud/sync.js';
import { calcOverall } from '../data/attributes.js';
import { DIFFICULTY } from '../game/ai.js';
import { playerCard, topbar, bindNav, esc, $, $$ } from './common.js';

const MODES = [
  { id: 'shootaround', name: 'Shootaround', desc: 'Free practice on a full court. Shots, layups, dunks and free throws all count toward your stats.' },
  { id: 'defender', name: 'Shootaround + Defender', desc: 'Practice against a CPU defender who guards, contests, blocks and steals.' },
  { id: '1v1', name: '1v1 vs CPU', desc: 'Half court, 2s and 3s. Make it take it; take it back past the arc after a stop.' },
  { id: 'online', name: 'Play Online / Team Games', desc: '1v1, 2v2, 3v3 and 5v5 with friends (room codes) or vs CPU.', nav: '#/online' },
];
const KEY = 'grade2k.match.v1';

export function renderPlaySetup(app) {
  const players = getPlayers();
  let saved = {};
  try { saved = JSON.parse(sessionStorage.getItem(KEY)) || {}; } catch {}
  const st = {
    mode: MODES.some(m => m.id === saved.mode && !m.soon) ? saved.mode : 'shootaround',
    pick: getMyPlayerId() && players.some(p => p.id === getMyPlayerId()) ? getMyPlayerId() : players[0]?.id || (saved.pick && getOfficialPlayer(saved.pick) ? saved.pick : null),
    opp: saved.opp && (saved.opp === 'cpu' || players.some(p => p.id === saved.opp) || getOfficialPlayer(saved.opp)) ? saved.opp : 'cpu',
    diff: DIFFICULTY[saved.diff] ? saved.diff : 'pro',
    to: saved.to || 11,
  };

  const localIds = new Set(players.map(p => p.id));
  let official = [];
  const draw = () => {
    const vsCpu = st.mode !== 'shootaround';
    app.innerHTML = `
    <div class="screen">
      ${topbar('Play Now', '<button class="btn primary" id="go">Start ▶</button>')}
      <div class="mode-grid">
        ${MODES.map(m => `<div class="mode ${m.soon ? 'disabled' : ''} ${st.mode === m.id ? 'on' : ''}" data-mode="${m.id}" ${m.soon ? 'aria-disabled="true"' : 'role="button" tabindex="0"'}>
          <b>${m.name}</b><span>${m.desc}</span>${m.soon ? `<div style="margin-top:8px"><span class="pill soon">${m.soon}</span></div>` : ''}</div>`).join('')}
      </div>

      ${vsCpu ? `
      <div class="panel" style="margin-bottom:18px">
        <h2>Opponent</h2>
        <div class="form-grid" style="grid-template-columns:repeat(auto-fill,minmax(220px,1fr))">
          <div class="field"><label for="opp">Guarded by / playing against</label>
            <select class="input" id="opp" style="width:100%">
              <option value="cpu" ${st.opp === 'cpu' ? 'selected' : ''}>Random CPU player (rated by difficulty)</option>
              ${players.map(p => `<option value="${p.id}" ${st.opp === p.id ? 'selected' : ''}>${esc(displayName(p))} · ${calcOverall(p.attributes, p.position)} OVR (CPU-controlled)</option>`).join('')}
              ${official.length ? `<optgroup label="⭐ Official players">${official.map(p => `<option value="${p.id}" ${st.opp === p.id ? 'selected' : ''}>${esc(displayName(p))} · ${calcOverall(p.attributes, p.position)} OVR (CPU-controlled)</option>`).join('')}</optgroup>` : ''}
            </select></div>
          <div class="field"><label>Difficulty</label>
            <div class="seg" id="diff">${Object.entries(DIFFICULTY).map(([k, v]) => `<button data-v="${k}" class="${st.diff === k ? 'on' : ''}">${v.name}</button>`).join('')}</div></div>
          ${st.mode === '1v1' ? `<div class="field"><label>Game to <span class="muted">(win by 2)</span></label>
            <div class="seg" id="to">${[11, 15, 21].map(n => `<button data-v="${n}" class="${st.to === n ? 'on' : ''}">${n}</button>`).join('')}</div></div>` : ''}
        </div>
        <p class="muted" style="font-size:12px;margin:10px 0 0">Difficulty sets how fast the CPU reacts and how cleanly it times its shots. Pick a classmate from your database to play against their ratings.</p>
      </div>` : ''}

      <div class="panel">
        <h2>Choose your player</h2>
        ${players.length ? `<div class="pick-grid">${players.map(p => {
          const s = getStats(p.id);
          return playerCard(p, { clickable: true, extraClass: p.id === st.pick ? 'on' : '', actions: s.games ? `<span class="muted" style="font-size:12px">1v1 record ${s.wins}-${s.games - s.wins}</span>` : '' });
        }).join('')}</div>` : `
          <p class="muted">${canCreatePlayers() ? "You haven't created anyone yet. You can jump in as a 60-overall Rookie, or create yourself first." : 'Pick one of the ⭐ official players below, or jump in as a 60-overall Rookie.'}</p>
          <div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn primary" id="rookie">Play as Rookie</button>${canCreatePlayers() ? '<button class="btn" data-nav="#/create">Create a Player</button>' : ''}</div>`}
        ${official.length ? `<h2 style="margin-top:20px">⭐ Or play as an official player</h2>
          <p class="muted" style="margin-top:-6px;font-size:13px">Made by the game's owner. You can play as them, but not edit them.</p>
          <div class="pick-grid">${official.map(p => playerCard(p, { clickable: true, extraClass: p.id === st.pick ? 'on' : '' })).join('')}</div>` : ''}
      </div>
    </div>`;
    bindNav(app);
    $$('.mode[data-mode]', app).forEach(el => {
      if (el.classList.contains('disabled')) return;
      const choose = () => { if (el.dataset.mode === 'online') { location.hash = '#/online'; return; } st.mode = el.dataset.mode; draw(); };
      el.addEventListener('click', choose);
      el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); } });
    });
    $('#opp', app)?.addEventListener('change', e => { st.opp = e.target.value; });
    $('#diff', app)?.addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (b) { st.diff = b.dataset.v; draw(); } });
    $('#to', app)?.addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (b) { st.to = Number(b.dataset.v); draw(); } });
    $$('.pick-grid .card', app).forEach(c => c.addEventListener('click', () => {
      st.pick = c.dataset.id;
      $$('.pick-grid .card', app).forEach(x => x.classList.toggle('on', x === c));
    }));
    $$('.pick-grid .card', app).forEach(c => c.addEventListener('dblclick', () => go(c.dataset.id)));
    $('#go', app).onclick = () => go(st.pick || 'rookie');
    $('#rookie', app)?.addEventListener('click', () => go('rookie'));
  };
  const go = (id) => {
    sessionStorage.setItem(KEY, JSON.stringify({ mode: st.mode, opp: st.opp, diff: st.diff, to: st.to, pick: id }));
    location.hash = `#/game/${id}`;
  };
  draw();
  // the owner's players can be picked as opponents too
  loadOfficialPlayers().then(list => { official = list.filter(p => !localIds.has(p.id)); if (official.length && location.hash === '#/play') draw(); });
}
