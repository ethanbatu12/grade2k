import { getPlayers, getStats, resetAllStats, displayName } from '../store.js';
import { calcOverall } from '../data/attributes.js';
import { getArchetype } from '../data/archetypes.js';
import { topbar, bindNav, esc, $, confirmModal, toast } from './common.js';
import { canCreatePlayers } from '../cloud/sync.js';

const pct = (m, a) => a ? (m / a) * 100 : null;
const fmtPct = (v) => v == null ? '—' : `${v.toFixed(1)}%`;

export function renderStats(app) {
  const players = getPlayers().map(p => ({ p, s: getStats(p.id), ovr: calcOverall(p.attributes, p.position) }));
  const board = (title, rows, fmt = v => v) => `
    <div class="panel lb"><h2>${title}</h2>
      ${rows.length ? `<ol>${rows.slice(0, 5).map((r, i) => `<li><span><span class="rk">${i + 1}</span>${esc(displayName(r.p))}</span><b>${fmt(r.v)}</b></li>`).join('')}</ol>` : '<p class="muted" style="font-size:13px;margin:0">No data yet — play some Shootaround.</p>'}
    </div>`;
  const by = (fn, filter = () => true) => players.filter(filter).map(x => ({ p: x.p, v: fn(x) })).filter(r => r.v != null).sort((a, b) => b.v - a.v);

  app.innerHTML = `
  <div class="screen">
    ${topbar('Stats & Leaderboards', players.length ? '<button class="btn small danger" id="reset">Reset all stats</button>' : '')}
    ${!players.length ? `<div class="panel empty"><h2>No players yet</h2>${canCreatePlayers() ? '<button class="btn primary" data-nav="#/create">Create a Player</button>' : '<p class="muted">Stats show up here for your own players.</p>'}</div>` : `
    <div class="lb-grid">
      ${board('Top Overall', by(x => x.ovr))}
      ${board('Most Points', by(x => x.s.pts || null))}
      ${board('3PT Made', by(x => x.s.tpm || null))}
      ${board('FG% (min 10 shots)', by(x => pct(x.s.fgm, x.s.fga), x => x.s.fga >= 10), fmtPct)}
      ${board('Green Releases', by(x => x.s.greens || null))}
      ${board('Best Make Streak', by(x => x.s.bestStreak || null))}
      ${board('1v1 Wins', by(x => x.s.wins || null))}
    </div>
    <div class="panel">
      <h2>All players — practice totals</h2>
      <div class="table-scroll"><table class="tbl">
        <thead><tr><th>Player</th><th>Pos</th><th class="num">OVR</th><th>Archetype</th><th class="num">PTS</th><th class="num">FG</th><th class="num">FG%</th><th class="num">3PT</th><th class="num">3P%</th><th class="num">FT</th><th class="num">Greens</th><th class="num">Dunks</th><th class="num">Layups</th><th class="num">1v1 W-L</th><th class="num">REB</th><th class="num">STL</th><th class="num">BLK</th><th class="num">Sessions</th></tr></thead>
        <tbody>${players.sort((a, b) => b.s.pts - a.s.pts || b.ovr - a.ovr).map(({ p, s, ovr }) => `
          <tr><td><b>${esc(displayName(p))}</b> <span class="muted">#${esc(p.number)}</span></td><td>${p.position}</td><td class="num">${ovr}</td><td>${esc(getArchetype(p).name)}</td>
          <td class="num">${s.pts}</td><td class="num">${s.fgm}/${s.fga}</td><td class="num">${fmtPct(pct(s.fgm, s.fga))}</td><td class="num">${s.tpm}/${s.tpa}</td><td class="num">${fmtPct(pct(s.tpm, s.tpa))}</td>
          <td class="num">${s.ftm}/${s.fta}</td><td class="num">${s.greens}</td><td class="num">${s.dunks}</td><td class="num">${s.layups}</td><td class="num">${s.wins}-${s.games - s.wins}</td><td class="num">${s.reb}</td><td class="num">${s.stl}</td><td class="num">${s.blk}</td><td class="num">${s.sessions}</td></tr>`).join('')}
        </tbody>
      </table></div>
      <p class="muted" style="font-size:12px;margin:12px 0 0">Stats include Shootaround and 1v1 games. Team games arrive with Stage 3.</p>
    </div>`}
  </div>`;
  bindNav(app);
  $('#reset', app)?.addEventListener('click', async () => {
    if (await confirmModal('Reset all stats?', 'Practice stats for every player will be wiped. Players themselves are kept.', 'Reset')) {
      resetAllStats(); toast('Stats reset'); renderStats(app);
    }
  });
}
