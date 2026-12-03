import { getPlayers, getPlayer, getMyPlayerId, setMyPlayerId, getStats, displayName } from '../store.js';
import { ATTRIBUTES, ATTR_GROUPS } from '../data/attributes.js';
import { getArchetype } from '../data/archetypes.js';
import { getBadges } from '../data/badges.js';
import { playerCard, topbar, bindNav, esc, $, badgeChip } from './common.js';
import { canCreatePlayers } from '../cloud/sync.js';

const pct = (m, a) => a ? `${Math.round((m / a) * 100)}%` : '—';

export function renderMyPlayer(app) {
  const players = getPlayers();
  let me = getMyPlayerId() ? getPlayer(getMyPlayerId()) : null;

  if (!players.length) {
    app.innerHTML = `<div class="screen">${topbar('MyPLAYER')}
      <div class="panel empty"><h2>No MyPLAYER yet</h2><p class="muted">${canCreatePlayers() ? 'Your MyPLAYER is the player that represents you.' : 'Only the game\'s owner can create players — play as one of the ⭐ official players instead.'}</p>
      ${canCreatePlayers() ? '<button class="btn primary" data-nav="#/create">Create a Player</button>' : '<button class="btn primary" data-nav="#/play">Play Now</button>'}</div></div>`;
    bindNav(app);
    return;
  }

  const picker = `<label class="muted" style="font-size:13px">I am
    <select class="input" id="who"><option value="">— choose —</option>${players.map(p => `<option value="${p.id}" ${me?.id === p.id ? 'selected' : ''}>${esc(displayName(p))}</option>`).join('')}</select></label>`;

  if (!me) {
    app.innerHTML = `<div class="screen">${topbar('MyPLAYER', picker)}
      <div class="panel empty"><h2>Which player is you?</h2><p class="muted">Pick yourself from the list at the top right.</p></div></div>`;
  } else {
    const s = getStats(me.id);
    const arch = getArchetype(me);
    const badges = getBadges(me);
    app.innerHTML = `
    <div class="screen">
      ${topbar('MyPLAYER', picker)}
      <div class="creator">
        <aside class="creator-side">
          ${playerCard(me, { mine: true })}
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn primary" data-nav="#/game/${me.id}">Play as ${esc(displayName(me))}</button>
            <button class="btn" data-nav="#/edit/${me.id}">Edit</button>
          </div>
        </aside>
        <div class="sections">
          <section class="panel">
            <h2>Practice stats</h2>
            <div class="lb-grid" style="grid-template-columns:repeat(auto-fill,minmax(120px,1fr));margin:0">
              ${[['Points', s.pts], ['FG', `${s.fgm}/${s.fga}`], ['FG%', pct(s.fgm, s.fga)], ['3PT', `${s.tpm}/${s.tpa}`], ['3P%', pct(s.tpm, s.tpa)], ['FT%', pct(s.ftm, s.fta)], ['Greens', s.greens], ['Dunks', s.dunks], ['Best streak', s.bestStreak], ['1v1 record', `${s.wins}-${s.games - s.wins}`], ['Rebounds', s.reb], ['Steals', s.stl], ['Blocks', s.blk], ['Sessions', s.sessions]]
                .map(([k, v]) => `<div class="panel" style="padding:12px"><div class="muted" style="font-size:11px;text-transform:uppercase;letter-spacing:.5px">${k}</div><div style="font-family:var(--display);font-weight:800;font-size:30px">${v}</div></div>`).join('')}
            </div>
          </section>
          <section class="panel">
            <h2>${esc(arch.name)}</h2>
            <p class="muted" style="margin-top:-6px">${esc(arch.desc)}</p>
            <div class="attr-groups">
              ${ATTR_GROUPS.map(g => `<div class="attr-group"><h3>${g}</h3>${ATTRIBUTES.filter(a => a.group === g).map(a => {
                const v = me.attributes[a.key];
                return `<div class="attr" style="grid-template-columns:130px 1fr 34px"><span>${a.label}</span>
                  <div style="height:6px;border-radius:6px;background:#24324f;overflow:hidden"><div style="height:100%;width:${v}%;background:${v >= 86 ? '#fbbf24' : v >= 70 ? '#4ade80' : v >= 50 ? '#ff7a1a' : '#f87171'}"></div></div>
                  <b style="text-align:right">${v}</b></div>`;
              }).join('')}</div>`).join('')}
            </div>
          </section>
          <section class="panel">
            <h2>Badges (${badges.length})</h2>
            ${badges.length ? `<div class="lb-grid" style="margin:0">${badges.map(({ badge, tier }) => `<div class="badge-item">${badgeChip(tier, badge.name[0])}<div><b>${esc(badge.name)} · ${esc(tier.name)}</b><small>${esc(badge.effect)}</small></div></div>`).join('')}</div>` : '<p class="muted">No badges yet — get an attribute to 70+.</p>'}
          </section>
        </div>
      </div>
    </div>`;
  }
  bindNav(app);
  $('#who', app).addEventListener('change', (e) => { setMyPlayerId(e.target.value || null); renderMyPlayer(app); });
}
