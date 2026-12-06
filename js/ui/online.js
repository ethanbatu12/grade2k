// Online pages backed by the central Supabase project:
//   #/global        — global leaderboards, totals, searchable player database
//   #/player/<id>   — a player's public profile (career, records, recent games)
//   #/admin         — admin dashboard (only for accounts listed in public.admins)
//   #/reset-password — set a new password after clicking the email link
import { topbar, bindNav, esc, $, toast, ovrColor } from './common.js';
import { isConfigured, getMode, leaderboard, searchPlayers, playerCard, recentGames, globalTotals, isAdmin, adminAccounts, playersOf, setNewPassword, adminUpdatePlayer, adminPlayLog, adminAssignments, adminAssignPlayer } from '../cloud/cloud.js';
import { ATTRIBUTES, POSITIONS, calcOverall } from '../data/attributes.js';
import { displayName } from '../store.js';

const pct = (m, a) => (a ? `${((m / a) * 100).toFixed(1)}%` : '—');
const ppg = (r) => (r.games + r.sessions ? (r.pts / (r.games + r.sessions)).toFixed(1) : '0.0');
const when = (t) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const nameOf = (r) => esc(r.nickname || r.name || 'Player');

function needOnline(app, title) {
  if (isConfigured()) return false;
  app.innerHTML = `<div class="screen">${topbar(title)}<div class="panel empty"><h2>Online isn't switched on yet</h2><p class="muted">This copy of the game isn't connected to the central database.</p></div></div>`;
  bindNav(app);
  return true;
}
const failBox = (e) => `<div class="panel"><p class="muted">Couldn't load from the server: ${esc(e.message || e)}</p></div>`;

const gameRow = (g, showPlayer = true) => `<tr>
  <td>${when(g.created_at)}</td>
  ${showPlayer ? `<td><a href="#/player/${esc(g.player_id)}">${esc(g.player_name)}</a></td>` : ''}
  <td>${g.mode === '1v1' ? `1v1 vs ${esc(g.opponent || 'CPU')}` : g.mode === 'defender' ? 'vs Defender' : 'Shootaround'}</td>
  <td>${g.mode === '1v1' ? `<b style="color:${g.won ? '#4ade80' : '#f87171'}">${g.won ? 'W' : 'L'}</b> ${g.team_score}-${g.opp_score}${g.forfeit ? ' (quit)' : ''}` : '—'}</td>
  <td>${g.pts}</td><td>${g.fgm}/${g.fga}</td><td>${g.tpm}/${g.tpa}</td><td>${g.reb}</td><td>${g.stl}</td><td>${g.blk}</td></tr>`;
const gamesTable = (games, showPlayer = true) => games.length
  ? `<div class="table-scroll"><table class="tbl"><thead><tr><th>When</th>${showPlayer ? '<th>Player</th>' : ''}<th>Mode</th><th>Result</th><th>PTS</th><th>FG</th><th>3PT</th><th>REB</th><th>STL</th><th>BLK</th></tr></thead><tbody>${games.map(g => gameRow(g, showPlayer)).join('')}</tbody></table></div>`
  : '<p class="muted" style="margin:0">No games yet.</p>';

// ---------------- global leaderboards + player search ----------------
const BOARDS = [
  ['overall', 'Top Overall'], ['pts', 'Career Points'], ['reb', 'Rebounds'], ['ast', 'Assists'],
  ['wins', '1v1 Wins'], ['tpm', '3PT Made'], ['stl', 'Steals'], ['blk', 'Blocks'], ['best_pts', 'Best Game (PTS)'],
];

export async function renderGlobal(app) {
  if (needOnline(app, 'Global Leaderboards')) return;
  let stat = 'overall';
  app.innerHTML = `
  <div class="screen">
    ${topbar('Global Leaderboards')}
    <div class="panel" id="totals"><p class="muted" style="margin:0">Loading…</p></div>
    <div class="panel">
      <div class="seg" id="boards" style="flex-wrap:wrap;margin-bottom:12px">${BOARDS.map(([k, l]) => `<button data-s="${k}" class="${k === stat ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div id="board"></div>
    </div>
    <div class="panel">
      <h2>Find a player</h2>
      <input class="input" id="q" placeholder="Search by name, nickname, owner, archetype or position (PG, SG…)" maxlength="40">
      <div id="results" style="margin-top:12px"></div>
    </div>
  </div>`;
  bindNav(app);

  const table = (rows, highlight) => rows.length ? `<div class="table-scroll"><table class="tbl"><thead><tr><th>#</th><th>Player</th><th>Owner</th><th>OVR</th><th>GP</th><th>W-L</th><th>PPG</th><th>PTS</th><th>REB</th><th>AST</th><th>FG%</th><th>3PT%</th></tr></thead><tbody>
    ${rows.map((r, i) => `<tr class="clickable" data-id="${esc(r.id)}">
      <td>${i + 1}</td><td><b>${nameOf(r)}</b> <span class="muted">${esc(r.position)} · ${esc(r.archetype || '')}</span></td><td>${esc(r.owner || '')}</td>
      <td style="color:${ovrColor(r.overall)};font-weight:800">${r.overall}</td><td>${r.games + r.sessions}</td><td>${r.wins}-${r.losses}</td><td>${ppg(r)}</td>
      ${['pts', 'reb', 'ast'].map(k => `<td${k === highlight ? ' style="font-weight:800"' : ''}>${r[k]}</td>`).join('')}
      <td>${pct(r.fgm, r.fga)}</td><td>${pct(r.tpm, r.tpa)}</td></tr>`).join('')}
    </tbody></table></div>` : '<p class="muted" style="margin:0">No players online yet.</p>';
  const wire = (root) => root.querySelectorAll('[data-id]').forEach(tr => tr.onclick = () => { location.hash = `#/player/${tr.dataset.id}`; });

  const loadBoard = async () => {
    const el = $('#board', app); el.innerHTML = '<p class="muted" style="margin:0">Loading…</p>';
    try { el.innerHTML = table(await leaderboard(stat), stat); wire(el); } catch (e) { el.innerHTML = failBox(e); }
  };
  $('#boards', app).onclick = (e) => {
    const b = e.target.closest('[data-s]'); if (!b) return;
    stat = b.dataset.s; app.querySelectorAll('#boards button').forEach(x => x.classList.toggle('on', x === b)); loadBoard();
  };
  let t = null;
  const search = async () => {
    const el = $('#results', app);
    try { el.innerHTML = table(await searchPlayers($('#q', app).value)); wire(el); } catch (e) { el.innerHTML = failBox(e); }
  };
  $('#q', app).oninput = () => { clearTimeout(t); t = setTimeout(search, 250); };

  globalTotals().then(tot => {
    const x = Array.isArray(tot) ? tot[0] : tot;
    $('#totals', app).innerHTML = `<div class="stat-strip">${[['Accounts', x.accounts], ['Players', x.players], ['1v1 games', x.games], ['All games', x.sessions], ['Points scored', x.points]]
      .map(([l, v]) => `<div><b style="font-size:24px">${Number(v || 0).toLocaleString()}</b><div class="muted" style="font-size:12px">${l}</div></div>`).join('')}</div>`;
  }).catch(e => { $('#totals', app).innerHTML = `<p class="muted" style="margin:0">${esc(e.message)}</p>`; });
  loadBoard(); search();
  return () => clearTimeout(t);
}

// ---------------- public player profile ----------------
export async function renderPlayerPage(app, m) {
  if (needOnline(app, 'Player')) return;
  const id = m[1];
  app.innerHTML = `<div class="screen">${topbar('Player Profile', '<button class="btn small" data-nav="#/global">Leaderboards</button>')}<div id="body"><div class="panel"><p class="muted" style="margin:0">Loading…</p></div></div></div>`;
  bindNav(app);
  try {
    const [r, games] = await Promise.all([playerCard(id), recentGames({ playerId: id, limit: 20 })]);
    if (!r) { $('#body', app).innerHTML = '<div class="panel empty"><h2>Player not found</h2></div>'; return; }
    const gp = r.games + r.sessions;
    const box = (l, v) => `<div><b style="font-size:22px">${v}</b><div class="muted" style="font-size:12px">${l}</div></div>`;
    $('#body', app).innerHTML = `
      <div class="panel" style="--c1:${esc(r.appearance?.jersey || '#1d4ed8')}">
        <div style="display:flex;gap:18px;align-items:center;flex-wrap:wrap">
          <div class="ovr" style="color:${ovrColor(r.overall)};font-size:48px;font-weight:900">${r.overall}<small style="font-size:14px"> OVR</small></div>
          <div><h2 style="margin:0">${nameOf(r)} <span class="muted">#${r.number}</span></h2>
            <div class="muted">${esc(r.position)} · ${esc(r.archetype || '')} · ${Math.floor(r.height_in / 12)}'${r.height_in % 12}" · ${r.weight_lb} lb · Owner: ${r.user_id ? `<a href="#/user/${esc(r.user_id)}">${esc(r.owner || 'Player')}</a>` : esc(r.owner || '')}</div>
            ${r.user_id && getMode() === 'cloud' ? `<div style="margin-top:8px"><button class="btn small primary" data-nav="#/user/${esc(r.user_id)}">👤 ${esc(r.owner || 'Owner')}'s profile · Add Friend</button></div>` : ''}
            ${(r.badges || []).length ? `<div class="muted" style="font-size:13px;margin-top:6px">${r.badges.map(b => `${esc(b.name)} (${esc(b.tier)})`).join(' · ')}</div>` : ''}</div>
        </div>
      </div>
      <div class="panel"><h2>Career</h2><div class="stat-strip">
        ${box('Games', gp)}${box('1v1 W-L', `${r.wins}-${r.losses}`)}${box('PPG', ppg(r))}${box('Points', r.pts)}${box('Rebounds', r.reb)}${box('Assists', r.ast)}
        ${box('Steals', r.stl)}${box('Blocks', r.blk)}${box('FG%', pct(r.fgm, r.fga))}${box('3PT%', pct(r.tpm, r.tpa))}${box('FT%', pct(r.ftm, r.fta))}${box('Greens', r.greens)}${box('Dunks', r.dunks)}
      </div></div>
      <div class="panel"><h2>Personal records</h2><div class="stat-strip">
        ${box('Points', r.best_pts)}${box('Rebounds', r.best_reb)}${box('Assists', r.best_ast)}${box('Steals', r.best_stl)}${box('Blocks', r.best_blk)}${box('3PT made', r.best_tpm)}
      </div></div>
      <div class="panel"><h2>Recent games</h2>${gamesTable(games, false)}</div>`;
    bindNav($('#body', app));
  } catch (e) { $('#body', app).innerHTML = failBox(e); }
}

// ---------------- admin dashboard ----------------
export async function renderAdmin(app) {
  if (needOnline(app, 'Admin')) return;
  app.innerHTML = `<div class="screen">${topbar('Admin Dashboard')}<div id="body"><div class="panel"><p class="muted" style="margin:0">Checking access…</p></div></div></div>`;
  bindNav(app);
  if (getMode() !== 'cloud' || !(await isAdmin())) {
    $('#body', app).innerHTML = '<div class="panel empty"><h2>Admins only</h2><p class="muted">This page is only for the game\'s owner.</p></div>';
    return;
  }
  try {
    const [tot, accounts, games, officials, assigns] = await Promise.all([globalTotals(), adminAccounts(), recentGames({ limit: 40 }),
      import('../cloud/official.js').then(m => m.loadOfficialPlayers(true)), adminAssignments().catch(() => null)]);
    const assigned = new Map((assigns || []).map(a => [a.user_id, a.player_id]));
    const ownerOf = new Map((assigns || []).map(a => [a.player_id, a.user_id]));
    const acctLabel = (id) => { const a = accounts.find(x => x.id === id); return a ? (a.display_name || (a.email || '').split('@')[0]) : 'someone'; };
    const starSelect = (uid) => assigns == null ? '<span class="muted" style="font-size:12px">run assigned-players.sql</span>'
      : `<select class="input" data-assign="${esc(uid)}" style="min-width:170px;padding:4px 6px"><option value="">— none —</option>${[...officials].sort((a, b) => displayName(a).localeCompare(displayName(b))).map(p => {
          const taken = ownerOf.get(p.id), mine = assigned.get(uid) === p.id;
          return `<option value="${esc(p.id)}" ${mine ? 'selected' : ''}>${esc(displayName(p))}${taken && !mine ? ` (${esc(acctLabel(taken))})` : ''}</option>`; }).join('')}</select>`;
    const x = Array.isArray(tot) ? tot[0] : tot;
    $('#body', app).innerHTML = `
      <div class="panel"><div class="stat-strip">${[['Accounts', x.accounts], ['Players', x.players], ['1v1 games', x.games], ['All games', x.sessions], ['Points scored', x.points]]
        .map(([l, v]) => `<div><b style="font-size:24px">${Number(v || 0).toLocaleString()}</b><div class="muted" style="font-size:12px">${l}</div></div>`).join('')}</div></div>
      <div class="panel" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap"><div style="flex:1;min-width:220px"><b>🎙️ Announcer lines</b><div class="muted" style="font-size:13px">Nicknames, jokes and custom commentary for each official player.</div></div><button class="btn primary" onclick="location.hash='#/admin/announcer'">Edit announcer</button></div>
      <div id="playlog"></div>
      <div class="panel"><h2>All accounts (${accounts.length})</h2>
        <div class="table-scroll"><table class="tbl"><thead><tr><th>Display name</th><th>Email</th><th>Joined</th><th>Last sign-in</th><th>MyCareer player</th><th>Players</th><th>Games</th><th></th></tr></thead><tbody>
        ${accounts.map(a => `<tr><td>${esc(a.display_name || '')}</td><td>${esc(a.email || '')}</td><td>${a.created_at ? when(a.created_at) : '—'}</td><td>${a.last_sign_in_at ? when(a.last_sign_in_at) : '—'}</td>
          <td>${starSelect(a.id)}</td><td>${a.players ?? '—'}</td><td>${a.games ?? '—'}</td><td><button class="btn small" data-u="${esc(a.id)}">Players</button></td></tr><tr class="sub" id="u_${esc(a.id)}" hidden><td colspan="8"></td></tr>`).join('')}
        </tbody></table></div></div>
      <div class="panel"><h2>Recent games</h2>${gamesTable(games)}</div>`;
    mountPlayLog($('#playlog', app));
    // MyCareer player for each account (one account per star; the server double-checks)
    $('#body', app).querySelectorAll('[data-assign]').forEach(sel => sel.onchange = async () => {
      const uid = sel.dataset.assign, pid = sel.value || null, before = assigned.get(uid) || '';
      if (pid && ownerOf.get(pid) && ownerOf.get(pid) !== uid) { toast(`${displayName(officials.find(p => p.id === pid) || {})} already belongs to ${acctLabel(ownerOf.get(pid))} — set theirs to none first`); sel.value = before; return; }
      sel.disabled = true;
      try {
        await adminAssignPlayer(uid, pid);
        if (before) ownerOf.delete(before); if (pid) { assigned.set(uid, pid); ownerOf.set(pid, uid); } else assigned.delete(uid);
        toast(pid ? `${acctLabel(uid)} → ${displayName(officials.find(p => p.id === pid) || {})}` : `${acctLabel(uid)} has no MyCareer player now`);
      } catch (e) { toast(e.message); sel.value = before; }
      sel.disabled = false;
    });
    $('#body', app).querySelectorAll('[data-u]').forEach(b => b.onclick = async () => {
      const row = document.getElementById(`u_${b.dataset.u}`); const cell = row.firstElementChild;
      row.hidden = !row.hidden; if (row.hidden) return;
      cell.innerHTML = '<span class="muted">Loading…</span>';
      try {
        const ps = await playersOf(b.dataset.u);
        cell.innerHTML = ps.length ? ps.map(p => `<a href="#/player/${esc(p.id)}">${nameOf(p)}</a> <span class="muted">${p.overall} OVR · ${p.games + p.sessions} GP · ${p.pts} PTS · ${p.wins}-${p.losses}</span> <button class="btn small" data-rate="${esc(p.id)}">Edit ratings</button>`).join('<br>') : '<span class="muted">No players.</span>';
        cell.querySelectorAll('[data-rate]').forEach(btn => btn.onclick = () => editRatings(ps.find(x => x.id === btn.dataset.rate), () => { row.hidden = true; b.click(); }));
      } catch (e) { cell.textContent = e.message; }
    });
  } catch (e) { $('#body', app).innerHTML = failBox(e); }
}

/** Admin: who played and with which players — two views of the play log (star players · accounts) + the latest games. */
export async function mountPlayLog(el, days = 30, load = adminPlayLog) {
  el.innerHTML = '<div class="panel"><p class="muted" style="margin:0">Loading who played…</p></div>';
  let rows;
  try { rows = await load(days); }
  catch (e) {
    el.innerHTML = `<div class="panel"><h2>Who played</h2><p class="muted" style="margin:0">${/admin_play_log|play_log|function|schema cache/i.test(e.message || '') ? 'Run <b>supabase/play-log.sql</b> in the Supabase SQL Editor to start tracking which accounts play and which star players they use.' : esc(e.message)}</p></div>`;
    return;
  }
  const acctName = (r) => r.display_name || (r.email ? r.email.split('@')[0] : 'Account');
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const top = (m, n = 4) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${esc(k)}${v > 1 ? ` <span class="muted">×${v}</span>` : ''}`).join(', ');
  // star players: which official players get used, how often, by whom
  const stars = new Map();
  for (const r of rows) {
    if (!r.official) continue;
    const s = stars.get(r.player_id) || { name: r.player_name, n: 0, last: r.created_at, accts: new Map(), modes: new Map() };
    s.n++; if (r.created_at > s.last) s.last = r.created_at;
    s.accts.set(acctName(r), (s.accts.get(acctName(r)) || 0) + 1);
    s.modes.set(r.mode, (s.modes.get(r.mode) || 0) + 1);
    stars.set(r.player_id, s);
  }
  const starList = [...stars.values()].sort((a, b) => b.n - a.n);
  // accounts: who played, how much, with which players, in which modes
  const accts = new Map();
  for (const r of rows) {
    const a = accts.get(r.user_id) || { name: acctName(r), email: r.email || '', n: 0, stars: 0, last: r.created_at, players: new Map(), modes: new Map() };
    a.n++; if (r.official) a.stars++; if (r.created_at > a.last) a.last = r.created_at;
    const pn = (r.official ? '⭐ ' : '') + (r.player_name || 'Rookie');
    a.players.set(pn, (a.players.get(pn) || 0) + 1);
    a.modes.set(r.mode, (a.modes.get(r.mode) || 0) + 1);
    accts.set(r.user_id, a);
  }
  const acctList = [...accts.values()].sort((a, b) => b.n - a.n);
  // regular games (vs CPU, shootaround, MyCareer) vs online games (grouped by match: both sides + the result)
  const isOnline = (r) => !!r.match_key || /online/i.test(r.mode || '');
  const regular = rows.filter(r => !isOnline(r));
  const byMatch = new Map();
  for (const r of rows.filter(isOnline)) { const k = r.match_key || `solo-${r.id}`; if (!byMatch.has(k)) byMatch.set(k, []); byMatch.get(k).push(r); }
  const who = (r) => `<b>${esc(acctName(r))}</b> <span class="muted">(${r.official ? '⭐ ' : ''}${esc(r.player_name || 'Rookie')})</span>`;
  const matches = [...byMatch.values()].map(g => {
    g.sort((a, b) => (a.team ?? 0) - (b.team ?? 0));
    const t0 = g.filter(r => (r.team ?? 0) === 0), t1 = g.filter(r => r.team === 1);
    const sides = t1.length ? `${t0.map(who).join(', ')} <span class="muted">vs</span> ${t1.map(who).join(', ')}`
      : `${g.map(who).join(', ')}${g[0].opponent ? ` <span class="muted">vs ${esc(g[0].opponent)}</span>` : ''}`;
    const tm = g.find(r => r.score0 != null), kg = g.find(r => r.k_my != null);
    let result = '<span class="muted">not finished / not saved</span>';
    if (tm) { const w = tm.winner === 0 ? t0 : tm.winner === 1 ? t1 : []; result = `<b>${tm.score0}–${tm.score1}</b>${w.length ? ` · ${w.map(r => esc(acctName(r))).join(', ')} won` : ''}`; }
    else if (kg) { result = `<b>${Math.max(kg.k_my, kg.k_opp)}–${Math.min(kg.k_my, kg.k_opp)}</b> · ${esc(kg.k_won ? acctName(kg) : (g.find(r => r !== kg) ? acctName(g.find(r => r !== kg)) : kg.opponent || 'opponent'))} won`; }
    return { when: g.reduce((t, r) => (r.created_at < t ? r.created_at : t), g[0].created_at), mode: g[0].mode, sides, result };
  }).sort((a, b) => (a.when < b.when ? 1 : -1));
  el.innerHTML = `
    <div class="panel" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
      <div style="flex:1;min-width:200px"><b>Who's playing</b><div class="muted" style="font-size:13px">${plural(rows.length, 'game')} by ${plural(acctList.length, 'account')} in the last ${days} days · ${regular.length} regular · ${matches.length} online (signed-in players only — guests aren't tracked).</div></div>
      <div class="seg" id="pl-days">${[7, 30, 90].map(d => `<button type="button" data-d="${d}" class="${d === days ? 'on' : ''}">${d} days</button>`).join('')}</div>
    </div>
    <div class="two-col">
      <div class="panel"><h2>⭐ Star players used</h2>
        ${starList.length ? `<div class="table-scroll"><table class="tbl"><thead><tr><th>Star player</th><th class="num">Games</th><th>Played by</th><th>Last</th></tr></thead><tbody>
          ${starList.map(s => `<tr><td><b>${esc(s.name)}</b><div class="muted" style="font-size:12px">${top(s.modes, 3)}</div></td><td class="num">${s.n}</td><td style="font-size:13px">${top(s.accts, 5)}${s.accts.size > 5 ? ` <span class="muted">+${s.accts.size - 5} more</span>` : ''}</td><td class="muted" style="font-size:12px">${when(s.last)}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="muted" style="margin:0">Nobody has played as a star player in this time.</p>'}
      </div>
      <div class="panel"><h2>👤 Accounts that played</h2>
        ${acctList.length ? `<div class="table-scroll"><table class="tbl"><thead><tr><th>Account</th><th class="num">Games</th><th>Played as</th><th>Last</th></tr></thead><tbody>
          ${acctList.map(a => `<tr><td><b>${esc(a.name)}</b><div class="muted" style="font-size:12px">${esc(a.email)}</div><div class="muted" style="font-size:12px">${top(a.modes, 3)}</div></td><td class="num">${a.n}${a.stars ? `<div class="muted" style="font-size:11px">${a.stars} as stars</div>` : ''}</td><td style="font-size:13px">${top(a.players, 5)}</td><td class="muted" style="font-size:12px">${when(a.last)}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="muted" style="margin:0">No games yet in this time.</p>'}
      </div>
    </div>
    <div class="panel"><h2>🎮 Regular games <span class="muted" style="font-size:14px">${regular.length}</span></h2>
      ${regular.length ? `<div class="table-scroll"><table class="tbl"><thead><tr><th>When</th><th>Account</th><th>Played as</th><th>Mode</th><th>Against</th></tr></thead><tbody>
      ${regular.slice(0, 60).map(r => `<tr><td class="muted" style="font-size:12px;white-space:nowrap">${when(r.created_at)}</td><td>${esc(acctName(r))}</td><td>${r.official ? '⭐ ' : ''}${esc(r.player_name || 'Rookie')}</td><td>${esc(r.mode)}</td><td class="muted" style="font-size:13px">${esc(r.opponent || '—')}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="muted" style="margin:0">No regular games in this time.</p>'}</div>
    <div class="panel"><h2>🌐 Online games <span class="muted" style="font-size:14px">${matches.length}</span></h2>
      ${matches.length ? `<div class="table-scroll"><table class="tbl"><thead><tr><th>When</th><th>Mode</th><th>Players</th><th>Result</th></tr></thead><tbody>
      ${matches.slice(0, 60).map(m => `<tr><td class="muted" style="font-size:12px;white-space:nowrap">${when(m.when)}</td><td>${esc(m.mode)}</td><td style="font-size:13px">${m.sides}</td><td style="font-size:13px">${m.result}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="muted" style="margin:0">No online games in this time.</p>'}</div>`;
  el.querySelectorAll('[data-d]').forEach(b => b.onclick = () => mountPlayLog(el, +b.dataset.d, load));
}

// ---------------- set a new password (from the reset email) ----------------
export function renderResetPassword(app) {
  app.innerHTML = `
  <div class="login-wrap"><div class="panel login-card">
    <h2 style="margin-top:0">Choose a new password</h2>
    <form id="f"><div class="field"><label for="pw">New password</label><input class="input" id="pw" type="password" minlength="6" required autocomplete="new-password"></div>
    <p class="login-msg" id="msg" role="status"></p>
    <button class="btn primary" style="width:100%">Save password</button></form>
  </div></div>`;
  $('#f', app).onsubmit = async (e) => {
    e.preventDefault();
    const msg = $('#msg', app);
    try { await setNewPassword($('#pw', app).value); toast('Password updated'); location.hash = '#/'; }
    catch (err) { msg.textContent = err.message; msg.className = 'login-msg err'; }
  };
}

/** Admin: change any player's ratings and position. The server rejects this for anyone who isn't an admin. */
function editRatings(p, onSaved) {
  const root = document.getElementById('modal-root');
  const attrs = { ...(p.attributes || {}) };
  let pos = p.position;
  root.innerHTML = `
    <div class="modal-bg"><div class="panel modal" style="max-width:640px;width:min(640px,94vw);max-height:88vh;overflow:auto">
      <h2 style="margin-top:0">Ratings · ${nameOf(p)} <span id="ovr" style="color:${ovrColor(p.overall)}">${p.overall}</span> OVR</h2>
      <div class="seg" id="pos" style="margin-bottom:10px">${POSITIONS.map(x => `<button type="button" data-v="${x}" class="${x === pos ? 'on' : ''}">${x}</button>`).join('')}</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:6px 18px">
        ${ATTRIBUTES.map(a => `<label style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:14px">${esc(a.label)}
          <input class="input" type="number" min="1" max="99" value="${attrs[a.key] ?? 60}" data-k="${a.key}" style="width:78px"></label>`).join('')}
      </div>
      <p class="login-msg" id="rmsg"></p>
      <div class="row" style="display:flex;gap:10px;justify-content:flex-end;margin-top:10px">
        <button class="btn" data-a="no">Cancel</button><button class="btn primary" data-a="yes">Save ratings</button>
      </div>
    </div></div>`;
  const upd = () => { root.querySelector('#ovr').textContent = calcOverall(attrs, pos); };
  root.querySelectorAll('[data-k]').forEach(i => i.oninput = () => { attrs[i.dataset.k] = Math.max(1, Math.min(99, parseInt(i.value, 10) || 1)); upd(); });
  root.querySelector('#pos').onclick = (e) => { const b = e.target.closest('[data-v]'); if (!b) return; pos = b.dataset.v; root.querySelectorAll('#pos button').forEach(x => x.classList.toggle('on', x === b)); upd(); };
  root.querySelector('[data-a=no]').onclick = () => { root.innerHTML = ''; };
  root.querySelector('[data-a=yes]').onclick = async () => {
    const msg = root.querySelector('#rmsg');
    try {
      const r = await adminUpdatePlayer(p.id, attrs, pos);
      root.innerHTML = ''; toast(`Saved — ${r.overall} OVR`); onSaved?.();
    } catch (e) { msg.textContent = e.message; msg.className = 'login-msg err'; }
  };
}
