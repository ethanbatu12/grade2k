// MyCareer: pick one of the official players and take them through a season — schedule, standings,
// playoffs, a championship — with performance grades, XP, unlocks, achievements and highlight replays.
//   #/career          overview (tabs: Overview · Schedule · Standings · Stats · Achievements · Highlights · Progression)
//   #/career/new      choose your official player + format + difficulty
//   #/career/play     play your next game
//   #/highlights      every highlight you've saved
//   #/replay/<id>     watch a highlight (yours, or one a friend shared with you)
//   #/admin/announcer admin only: nicknames, jokes and custom announcer lines for the official players
import { topbar, bindNav, esc, $, toast, confirmModal, ovrColor, playerCard } from './common.js';
import { getMode, isConfigured, isAdmin, myAssignedPlayer } from '../cloud/cloud.js';
import { getSyncUser } from '../cloud/sync.js';
import { loadOfficialPlayers } from '../cloud/official.js';
import { getProfile, displayName } from '../store.js';
import { calcOverall } from '../data/attributes.js';
import { getArchetype } from '../data/archetypes.js';
import { activeForm, activePackages, cpuPackages, levelFromXp, xpForLevel } from '../data/levels.js';
import {
  FORMATS, DIFFS, newCareer, newSeason, nextGame, teamById, myTeam, standings, recordMyGame, simRest, iAmOut, performance, xpForGame,
  ACHIEVEMENTS, checkAchievements, careerLevel, equipBest, REWARDS, addLine, avg, pct, emptyLine, addPlayerLine, leaders,
} from '../career/season.js';
import { careerLeaderboard } from '../cloud/career.js';
import { listCareers, getCareer, saveCareer, deleteCareer, activeCareerId, setActiveCareer, saveHighlight, listHighlights, getHighlight, updateHighlight, deleteHighlight, loadAnnouncerLines, saveAnnouncerLines } from '../cloud/career.js';
import { describe, HL_LABEL } from '../game/highlights.js';
import { PLAYER_DEFAULTS, LINE_KEYS } from '../data/announcer-lines.js';

const officialsMap = (list) => Object.fromEntries(list.map(p => [p.id, p]));
let tab = 'overview';
const LAST = 'grade2k.careerLast';

async function loadActive(access = null) {
  const all = await listCareers();
  const id = activeCareerId();
  // with an assigned player, open the career with them unless another (view-only) one was picked on purpose
  const mine = access?.kind === 'assigned' ? all.find(c => c.playerId === access.id) : null;
  return { all, career: all.find(c => c.id === id) || mine || all[0] || null, mine };
}

/**
 * Who can play which MyCareer:
 *   free      admin, or the assignments aren't set up yet → any official player, like before
 *   assigned  this account's star (set on the Admin Dashboard) — the only career you can play and level up
 *   none      signed in but no star assigned yet
 *   guest     not signed in (MyCareer players belong to accounts)
 */
let accessCache = null;
async function careerAccess() {
  if (!isConfigured()) return { kind: 'free' };
  if (getMode() !== 'cloud') return { kind: 'guest' };
  if (accessCache && Date.now() - accessCache.t < 60000) return accessCache.v;
  let v;
  if (await isAdmin()) v = { kind: 'free' };
  else { const a = await myAssignedPlayer(); v = a === undefined ? { kind: 'free' } : a ? { kind: 'assigned', id: a.id } : { kind: 'none' }; }
  accessCache = { t: Date.now(), v };
  return v;
}
const lockedPanel = (access) => access.kind === 'guest'
  ? '<div class="panel empty"><h2>Sign in to play MyCareer</h2><p class="muted">MyCareer players belong to accounts — sign in and the admin will give you your player.</p><button class="btn primary" data-nav="#/login">Sign in</button></div>'
  : '<div class="panel empty"><h2>You don\'t have a MyCareer player yet</h2><p class="muted">Ask the admin to assign you your player. Once they do, MyCareer is yours to level up.</p></div>';
const canPlay = (access, career) => access.kind === 'free' || (access.kind === 'assigned' && career?.playerId === access.id);

// ---------------- overview ----------------
export async function renderCareer(app) {
  app.innerHTML = `<div class="screen career">${topbar('MyCareer')}<div class="panel"><p class="muted" style="margin:0">Loading your career…</p></div></div>`;
  bindNav(app);
  const access = await careerAccess();
  const [{ all, career, mine }, officials] = await Promise.all([loadActive(access), loadOfficialPlayers(true)]);
  if (!career) {
    if (access.kind === 'guest' || access.kind === 'none') { app.querySelector('.screen').innerHTML = topbar('MyCareer') + lockedPanel(access); bindNav(app); return; }
    location.hash = '#/career/new'; return;
  }
  const playable = canPlay(access, career);
  setActiveCareer(career.id);
  const byId = officialsMap(officials);
  const player = byId[career.playerId];
  if (!player) { app.querySelector('.panel').innerHTML = '<p class="muted">This career\'s player isn\'t an official player anymore.</p>'; return; }
  const s = career.season, me = myTeam(s), next = nextGame(s), lv = careerLevel(career);
  const last = (() => { try { const l = JSON.parse(sessionStorage.getItem(LAST)); return l?.careerId === career.id ? l : null; } catch { return null; } })();
  let preview = null, alive = true;

  const draw = async () => {
    if (!alive) return;
    const st = standings(s), myRow = st.find(r => r.team.mine), rank = st.indexOf(myRow) + 1;
    const stage = s.done ? (s.champion === me.id ? '🏆 Champions!' : 'Season over') : s.phase === 'playoffs' ? (iAmOut(s) ? 'Eliminated' : 'Playoffs') : `Week ${s.week + 1} of 7`;
    const opp = next ? teamById(s, next.home === me.id ? next.away : next.home) : null;
    const lvPct = Math.round(lv.progress * 100);
    app.innerHTML = `
    <div class="screen career">
      ${topbar('MyCareer', `<button class="btn small" data-nav="#/highlights">🎬 Highlights</button> <button class="btn small" id="switch">Careers (${all.length})</button>`)}
      <div class="panel career-hero" style="--c1:${esc(player.appearance?.jersey || '#1d4ed8')}">
        <div class="char-stage" id="stage"></div>
        <div class="ch-info">
          <div class="muted ch-kicker">${esc(me.name)} · Season ${s.n} · ${esc(FORMATS[career.format].label)} · ${esc(DIFFS[career.diff])}</div>
          <div class="ph-name">${esc(displayName(player))}</div>
          <div class="ch-meta"><span class="ovr" style="color:${ovrColor(calcOverall(player.attributes, player.position))}">${calcOverall(player.attributes, player.position)}</span> OVR · ${esc(player.position)} · ${esc(getArchetype(player).name)} · #${esc(player.number)}</div>
          <div class="ch-chips"><span class="pill">${stage}</span><span class="pill soon">${myRow.w}-${myRow.l} · #${rank} in standings</span><span class="pill soon">Career ${career.wins}-${career.losses}</span>${career.titles ? `<span class="pill" style="background:#ca8a04;color:#160800">🏆 × ${career.titles}</span>` : ''}</div>
          <div class="lvl"><b>Career Lv ${lv.level}</b><div class="bar"><i style="width:${lvPct}%"></i></div><span class="muted">${lv.into}/${lv.need} XP</span></div>
          <div class="ch-actions">
            ${!playable ? `<div class="muted" style="margin-bottom:8px">👀 View only — ${access.kind === 'assigned' ? `your MyCareer player is <b>${esc(displayName(byId[access.id] || { name: 'someone else' }))}</b>` : access.kind === 'guest' ? 'sign in to play MyCareer with your own player' : 'ask the admin to assign you your MyCareer player'}.</div>
              ${access.kind === 'guest' ? '<button class="btn primary" data-nav="#/login">Sign in</button>' : ''}
              ${access.kind === 'assigned' ? `<button class="btn primary big" id="mine">${mine ? 'Go to my career ▶' : 'Start my career ▶'}</button>` : ''}`
            : next ? `<button class="btn primary big" id="play">▶ Play ${esc(next.round)} vs ${esc(opp.name)}</button>`
              : s.done || iAmOut(s) ? `<button class="btn primary big" id="nextSeason">Start Season ${s.n + 1} ▶</button>` : ''}
          </div>
        </div>
      </div>
      ${last ? lastGameCard(last) : ''}
      <div class="panel" style="padding:8px"><div class="seg" id="tabs">${[['overview', 'Overview'], ['schedule', 'Schedule'], ['standings', 'Standings'], ['leaders', 'League Leaders'], ['stats', 'My Stats'], ['achievements', 'Achievements'], ['highlights', 'Highlights'], ['progress', 'Progression'], ['board', 'Leaderboard']].map(([k, l]) => `<button data-t="${k}" class="${tab === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div id="tab"></div>
    </div>`;
    bindNav(app);
    $('#tabs', app).onclick = (e) => { const b = e.target.closest('[data-t]'); if (b) { tab = b.dataset.t; draw(); } };
    $('#play', app)?.addEventListener('click', () => { location.hash = '#/career/play'; });
    $('#mine', app)?.addEventListener('click', () => { if (mine) { setActiveCareer(mine.id); sessionStorage.removeItem(LAST); location.reload(); } else location.hash = '#/career/new'; });
    $('#nextSeason', app)?.addEventListener('click', async () => {
      if (!s.done) simRest(career, byId);
      career.history.push(seasonSummary(career));
      career.seasonsPlayed++;
      career.season = newSeason(s.n + 1, player, officials, Math.floor(Math.random() * 1e9));
      await saveCareer(career).catch(e => toast(e.message));
      sessionStorage.removeItem(LAST); location.reload();
    });
    $('#switch', app).onclick = () => careersModal(all, career, access);
    $('[data-dismiss]', app)?.addEventListener('click', () => { sessionStorage.removeItem(LAST); draw(); });
    app.querySelectorAll('[data-watch]').forEach(b => b.onclick = () => { location.hash = `#/replay/${b.dataset.watch}`; });
    drawTab($('#tab', app), career, byId, officials);
    mountStage();
  };
  const mountStage = async () => {
    const { mountCharacter } = await import('./friends.js');
    preview?.dispose(); preview = null;
    const el = $('#stage', app); if (!el || !alive) return;
    preview = await mountCharacter(el, player);
    if (!alive) preview?.dispose();
  };
  draw();
  return () => { alive = false; preview?.dispose(); };
}

function lastGameCard(l) {
  return `<div class="panel last-game">
    <div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap">
      <div class="grade g-${esc(l.grade[0])}">${esc(l.grade)}</div>
      <div style="flex:1;min-width:220px"><b style="font-size:18px">${l.won ? 'W' : 'L'} ${l.myScore}-${l.oppScore} vs ${esc(l.opp)}</b> <span class="muted">${esc(l.round)}</span>
        <div class="muted">${l.line.pts} pts · ${l.line.reb} reb · ${l.line.ast} ast · ${l.line.stl} stl · ${l.line.blk} blk · ${l.line.fgm}/${l.line.fga} FG</div>
        <div style="margin-top:4px"><b style="color:#4ade80">+${l.xp} XP</b>${l.levelUp ? ` · <b style="color:var(--accent)">Level ${l.levelUp}!</b>` : ''}${l.rewards?.length ? ` · Unlocked: ${l.rewards.map(esc).join(', ')}` : ''}</div>
        ${l.achievements?.length ? `<div style="margin-top:4px">${l.achievements.map(a => `<span class="pill" style="background:#ca8a04;color:#160800">🏅 ${esc(a)}</span>`).join(' ')}</div>` : ''}</div>
      <button class="btn small" data-dismiss>✕</button>
    </div>
    ${l.highlights?.length ? `<div class="hl-strip">${l.highlights.map(h => `<button class="hl-mini" data-watch="${esc(h.id)}"><span class="k">${esc(HL_LABEL[h.kind] || 'Play')}</span>${esc(h.title)}</button>`).join('')}</div>`
      : l.waitingHighlights ? '<p class="muted" style="margin:8px 0 0;font-size:13px">Saving highlights…</p>' : ''}
  </div>`;
}

function seasonSummary(c) {
  const s = c.season, me = myTeam(s), row = standings(s).find(r => r.team.mine);
  return { n: s.n, record: `${row.w}-${row.l}`, finish: s.champion === me.id ? 'Champion' : s.missedPlayoffs ? 'Missed playoffs' : s.eliminated ? 'Lost in playoffs' : s.done ? 'Runner-up' : 'Unfinished',
    ppg: avg(s.stats, 'pts'), rpg: avg(s.stats, 'reb'), apg: avg(s.stats, 'ast'), g: s.stats.g };
}

function drawTab(el, career, byId, officials) {
  const s = career.season, me = myTeam(s);
  const tname = (id) => teamById(s, id)?.name || '?';
  const ppgOf = (id) => { const l = (s.playerStats || {})[id] || (id === career.playerId ? s.stats : null); return l && l.g ? ` <span class="ppg">${avg(l, 'pts')} ppg</span>` : ''; };
  const starNames = (t) => t.stars.map(id => `${esc(displayName(byId[id] || { name: '?' }))}${ppgOf(id)}`).join(' & ');
  if (tab === 'overview') {
    const st = s.stats;
    el.innerHTML = `
      <div class="two-col">
        <div class="panel"><h2 class="sec">This season</h2><div class="stat-strip">
          ${box('PPG', avg(st, 'pts'))}${box('RPG', avg(st, 'reb'))}${box('APG', avg(st, 'ast'))}${box('SPG', avg(st, 'stl'))}${box('BPG', avg(st, 'blk'))}${box('FG%', pct(st.fgm, st.fga))}${box('3PT%', pct(st.tpm, st.tpa))}${box('Games', st.g)}</div></div>
        <div class="panel"><h2 class="sec">Recent games</h2>${s.games.length ? `<div class="friend-list">${s.games.slice(-4).reverse().map(gameRow).join('')}</div>` : '<p class="muted" style="margin:0">No games yet — tip off your season!</p>'}</div>
      </div>
      <div class="panel"><h2 class="sec">Your team</h2><p class="muted" style="margin:0">${esc(me.name)} — ${esc(displayName(byId[career.playerId]))} leads a squad of CPU teammates. Every other team is led by two official players.</p></div>`;
  }
  if (tab === 'schedule') {
    const rows = s.weeks.map((w, i) => {
      const g = w.games.find(x => x.home === me.id || x.away === me.id);
      const home = g.home === me.id, opp = home ? g.away : g.home, done = !!g.score;
      const my = done ? (home ? g.score[0] : g.score[1]) : null, their = done ? (home ? g.score[1] : g.score[0]) : null;
      return `<tr class="${i === s.week && s.phase === 'regular' ? 'mine' : ''}"><td>Week ${i + 1}</td><td>${home ? 'vs' : '@'} <b>${esc(tname(opp))}</b> <span class="muted">${starNames(teamById(s, opp))}</span></td>
        <td>${done ? `<b style="color:${my > their ? '#4ade80' : '#f87171'}">${my > their ? 'W' : 'L'}</b> ${my}-${their}` : i === s.week && s.phase === 'regular' ? '<span class="pill">Next</span>' : '—'}</td></tr>`;
    }).join('');
    const po = s.playoffs;
    el.innerHTML = `<div class="panel"><h2 class="sec">Regular season</h2><div class="table-scroll"><table class="tbl"><thead><tr><th>Week</th><th>Opponent</th><th>Result</th></tr></thead><tbody>${rows}</tbody></table></div></div>
      <div class="panel"><h2 class="sec">Playoffs</h2>${po ? po.rounds.map(r => `<div class="po-round"><b>${esc(r.name)}</b>${r.games.map(g => `<div class="po-game ${g.home === me.id || g.away === me.id ? 'mine' : ''}">
        <span>${esc(tname(g.home))}</span><b>${g.score ? g.score[0] : ''}</b><span class="muted">vs</span><b>${g.score ? g.score[1] : ''}</b><span>${esc(tname(g.away))}</span></div>`).join('')}</div>`).join('')
        + (s.champion ? `<p style="margin:10px 0 0">🏆 <b>${esc(tname(s.champion))}</b> are the champions${s.champion === me.id ? ' — that\'s you!' : ''}</p>` : '')
        : '<p class="muted" style="margin:0">Top 4 teams after 7 weeks make the playoffs: semifinal, then the championship.</p>'}</div>`;
  }
  if (tab === 'standings') {
    el.innerHTML = `<div class="panel"><h2 class="sec">Standings</h2><div class="table-scroll"><table class="tbl"><thead><tr><th>#</th><th>Team</th><th>Stars</th><th>W</th><th>L</th><th>PF</th><th>PA</th><th>Diff</th></tr></thead><tbody>
      ${standings(s).map((r, i) => `<tr class="${r.team.mine ? 'mine' : ''}"><td>${i + 1}${i === 3 ? '' : ''}</td><td><span class="tdot" style="background:${esc(r.team.color)}"></span><b>${esc(r.team.name)}</b>${i < 4 ? ' <span class="muted" style="font-size:11px">playoff spot</span>' : ''}</td>
        <td class="muted">${starNames(r.team)}</td><td>${r.w}</td><td>${r.l}</td><td>${r.pf}</td><td>${r.pa}</td><td>${r.pf - r.pa > 0 ? '+' : ''}${r.pf - r.pa}</td></tr>`).join('')}</tbody></table></div></div>`;
  }
  if (tab === 'leaders') {
    const rows = leaders(s, byId, career);
    const cols = [['pts', 'PPG'], ['reb', 'RPG'], ['ast', 'APG'], ['stl', 'SPG'], ['blk', 'BPG']];
    let sortK = el.dataset.sort || 'pts';
    const sorted = [...rows].sort((a, b) => (b.line.g ? b.line[sortK] / b.line.g : -1) - (a.line.g ? a.line[sortK] / a.line.g : -1));
    el.innerHTML = `<div class="panel"><h2 class="sec">League leaders <span class="muted">Season ${s.n} · every official player</span></h2>
      <div class="table-scroll"><table class="tbl"><thead><tr><th>#</th><th>Player</th><th>Team</th><th>GP</th>${cols.map(([k, l]) => `<th class="sortable ${k === sortK ? 'on' : ''}" data-sort="${k}">${l}</th>`).join('')}<th>FG%</th><th>3PT%</th></tr></thead><tbody>
      ${sorted.map((x, i) => `<tr class="${x.mine ? 'mine' : ''}"><td>${i + 1}</td><td><b>${esc(displayName(x.p))}</b>${x.mine ? ' <span class="pill" style="font-size:9px">YOU</span>' : ''} <span class="muted">${esc(x.p.position)}</span></td>
        <td><span class="tdot" style="background:${esc(x.team.color)}"></span>${esc(x.team.name)}</td><td>${x.line.g}</td>${cols.map(([k]) => `<td>${avg(x.line, k)}</td>`).join('')}<td>${pct(x.line.fgm, x.line.fga)}</td><td>${pct(x.line.tpm, x.line.tpa)}</td></tr>`).join('')}</tbody></table></div>
      <p class="muted" style="font-size:12px;margin:8px 0 0">Your games use the real box score; the other teams' games are simulated from each player's ratings. Click a column to sort.</p></div>`;
    el.querySelectorAll('[data-sort]').forEach(th => th.onclick = () => { el.dataset.sort = th.dataset.sort; drawTab(el, career, byId, officials); });
  }
  if (tab === 'board') {
    el.innerHTML = '<div class="panel"><p class="muted" style="margin:0">Loading the leaderboard…</p></div>';
    const by = el.dataset.board || 'titles';
    careerLeaderboard(by).then(rows => {
      if (tab !== 'board') return;
      const B = [['titles', '🏆 Titles'], ['wins', 'Wins'], ['ppg', 'PPG'], ['level', 'Level'], ['best', 'Best game']];
      el.innerHTML = `<div class="panel"><h2 class="sec">MyCareer leaderboard <span class="muted">everyone's careers</span></h2>
        <div class="seg" style="margin-bottom:12px">${B.map(([k, l]) => `<button data-b="${k}" class="${k === by ? 'on' : ''}">${l}</button>`).join('')}</div>
        ${rows.error ? `<p class="muted">${esc(rows.error)}</p>` : rows.length ? `<div class="table-scroll"><table class="tbl"><thead><tr><th>#</th><th>Player</th><th>Account</th><th>Lv</th><th>Seasons</th><th>W-L</th><th>🏆</th><th>PPG</th><th>RPG</th><th>APG</th><th>Best</th></tr></thead><tbody>
          ${rows.map((r, i) => `<tr class="${r.career_id === career.id ? 'mine' : ''}"><td>${i + 1}</td><td><b>${esc(displayName(byId[r.player_id] || { name: r.player_name }))}</b></td><td class="muted">${esc(r.owner)}</td><td>${levelFromXp(r.xp || 0).level}</td><td>${r.seasons}</td><td>${r.wins}-${r.losses}</td><td>${r.titles}</td>
            <td>${(+r.ppg).toFixed(1)}</td><td>${(+r.rpg).toFixed(1)}</td><td>${(+r.apg).toFixed(1)}</td><td>${r.best_pts} pts</td></tr>`).join('')}</tbody></table></div>`
          : '<p class="muted" style="margin:0">No careers on the board yet — play some games!</p>'}
        <p class="muted" style="font-size:12px;margin:8px 0 0">Signed-in players' careers show up here automatically.</p></div>`;
      el.querySelectorAll('[data-b]').forEach(b => b.onclick = () => { el.dataset.board = b.dataset.b; drawTab(el, career, byId, officials); });
    });
  }
  if (tab === 'stats') {
    const t = career.totals, st = s.stats, line = (x) => `<td>${x.g}</td><td>${avg(x, 'pts')}</td><td>${avg(x, 'reb')}</td><td>${avg(x, 'ast')}</td><td>${avg(x, 'stl')}</td><td>${avg(x, 'blk')}</td><td>${pct(x.fgm, x.fga)}</td><td>${pct(x.tpm, x.tpa)}</td><td>${pct(x.ftm, x.fta)}</td>`;
    el.innerHTML = `<div class="panel"><h2 class="sec">Averages</h2><div class="table-scroll"><table class="tbl"><thead><tr><th></th><th>GP</th><th>PPG</th><th>RPG</th><th>APG</th><th>SPG</th><th>BPG</th><th>FG%</th><th>3PT%</th><th>FT%</th></tr></thead><tbody>
      <tr class="mine"><td><b>Season ${s.n}</b></td>${line(st)}</tr><tr><td><b>Career</b></td>${line(t)}</tr></tbody></table></div></div>
      <div class="panel"><h2 class="sec">Career totals</h2><div class="stat-strip">${box('Points', t.pts)}${box('Rebounds', t.reb)}${box('Assists', t.ast)}${box('Steals', t.stl)}${box('Blocks', t.blk)}${box('Threes', t.tpm)}${box('Dunks', t.dunks)}${box('Ankles broken', t.ankles)}${box('Game winners', t.gameWinners)}</div></div>
      <div class="panel"><h2 class="sec">Career highs</h2><div class="stat-strip">${box('Points', career.records.pts)}${box('Rebounds', career.records.reb)}${box('Assists', career.records.ast)}${box('Steals', career.records.stl)}${box('Blocks', career.records.blk)}${box('Threes', career.records.tpm)}</div></div>
      <div class="panel"><h2 class="sec">Game log</h2>${s.games.length ? `<div class="table-scroll"><table class="tbl"><thead><tr><th>Game</th><th>Opp</th><th>Result</th><th>Grade</th><th>PTS</th><th>REB</th><th>AST</th><th>STL</th><th>BLK</th><th>FG</th><th>3PT</th></tr></thead><tbody>
        ${s.games.map(g => `<tr><td>${esc(g.round)}</td><td>${esc(g.opp)}</td><td><b style="color:${g.won ? '#4ade80' : '#f87171'}">${g.won ? 'W' : 'L'}</b> ${g.myScore}-${g.oppScore}</td><td><span class="grade sm g-${esc(g.grade[0])}">${esc(g.grade)}</span></td><td>${g.line.pts}</td><td>${g.line.reb}</td><td>${g.line.ast}</td><td>${g.line.stl}</td><td>${g.line.blk}</td><td>${g.line.fgm}/${g.line.fga}</td><td>${g.line.tpm}/${g.line.tpa}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted" style="margin:0">No games yet.</p>'}</div>
      ${career.history.length ? `<div class="panel"><h2 class="sec">Past seasons</h2><div class="table-scroll"><table class="tbl"><thead><tr><th>Season</th><th>Record</th><th>Finish</th><th>PPG</th><th>RPG</th><th>APG</th></tr></thead><tbody>${career.history.map(h => `<tr><td>${h.n}</td><td>${h.record}</td><td>${h.finish === 'Champion' ? '🏆 ' : ''}${esc(h.finish)}</td><td>${h.ppg}</td><td>${h.rpg}</td><td>${h.apg}</td></tr>`).join('')}</tbody></table></div></div>` : ''}`;
  }
  if (tab === 'achievements') {
    const got = ACHIEVEMENTS.filter(a => career.achievements[a.id]).length;
    el.innerHTML = `<div class="panel"><h2 class="sec">Achievements <span class="muted">${got}/${ACHIEVEMENTS.length}</span></h2><div class="ach-grid">
      ${ACHIEVEMENTS.map(a => { const t = career.achievements[a.id]; return `<div class="ach ${t ? 'got' : ''}"><div class="ai">${t ? '🏅' : '🔒'}</div><div><b>${esc(a.name)}</b><div class="muted">${esc(a.desc)}</div><div class="axp">+${a.xp} XP${t ? ` · ${new Date(t).toLocaleDateString()}` : ''}</div></div></div>`; }).join('')}</div></div>`;
  }
  if (tab === 'highlights') {
    el.innerHTML = '<div class="panel"><p class="muted" style="margin:0">Loading highlights…</p></div>';
    listHighlights({ careerId: career.id }).then(list => { if (tab === 'highlights') { el.innerHTML = highlightsPanel(list, 'This career\'s highlights'); wireHighlights(el, () => drawTab(el, career, byId, officials), career); } });
  }
  if (tab === 'progress') {
    const lv = careerLevel(career), L = lv.level, p = career.prog, attrs = byId[career.playerId]?.attributes;
    const form = activeForm(p), pk = activePackages(p, attrs);
    el.innerHTML = `<div class="panel"><h2 class="sec">Career level ${L}</h2>
        <div class="lvl big"><div class="bar"><i style="width:${Math.round(lv.progress * 100)}%"></i></div><span class="muted">${lv.into}/${lv.need} XP to level ${L + 1}</span></div>
        <p class="muted" style="margin:10px 0 0">Earn XP by playing well (your grade), winning, playoff games and achievements. Higher levels unlock better jumpers and finishing packages — they're equipped automatically. Your player's ratings never change: they're the official ratings.</p>
        <div class="stat-strip" style="margin-top:12px">${box('Jumper', esc(form.name))}${box('Layups', esc(pk.layup))}${box('Dunks', esc(pk.dunk))}</div></div>
      <div class="panel"><h2 class="sec">Rewards</h2><div class="reward-list">${REWARDS().map(r => `<div class="reward ${L >= r.level ? 'got' : ''}"><span class="rl">Lv ${r.level}</span><div><b>${esc(r.name)}</b> <span class="muted">${esc(r.kind)}</span><div class="muted" style="font-size:12px">${esc(r.desc)}</div></div><span>${L >= r.level ? '✅' : '🔒'}</span></div>`).join('')}</div></div>`;
  }
}
const box = (l, v) => `<div><b style="font-size:22px">${v}</b><div class="muted" style="font-size:12px">${l}</div></div>`;
const gameRow = (g) => `<div class="friend-row"><span class="grade sm g-${esc(g.grade[0])}">${esc(g.grade)}</span><div class="fr-main"><b style="color:${g.won ? '#4ade80' : '#f87171'}">${g.won ? 'W' : 'L'} ${g.myScore}-${g.oppScore}</b> vs ${esc(g.opp)} <span class="muted">· ${esc(g.round)}</span>
  <div class="fr-status">${g.line.pts} pts · ${g.line.reb} reb · ${g.line.ast} ast</div></div></div>`;

function careersModal(all, current, access = { kind: 'free' }) {
  const own = (c) => canPlay(access, c);
  const canNew = access.kind === 'free' || (access.kind === 'assigned' && !all.some(c => c.playerId === access.id));
  const root = document.getElementById('modal-root');
  root.innerHTML = `<div class="modal-bg"><div class="panel modal" style="width:min(520px,94vw)"><h2>Your careers</h2>
    <div class="friend-list">${all.map(c => `<div class="friend-row"><div class="fr-main"><b>${esc(c.playerName)}</b> <span class="muted">· Season ${c.season.n} · ${c.wins}-${c.losses} · Lv ${levelFromXp(c.prog.xp).level}</span></div>
      ${own(c) ? '' : '<span class="pill soon">View only</span>'}${c.id === current.id ? '<span class="pill">Open</span>' : `<button class="btn small primary" data-use="${esc(c.id)}">${own(c) ? 'Play' : 'View'}</button>`}${access.kind === 'assigned' && c.playerId === access.id ? '' : `<button class="btn small ghost" data-del="${esc(c.id)}">✕</button>`}</div>`).join('')}</div>
    <div class="row"><button class="btn" data-a="no">Close</button>${canNew ? `<button class="btn primary" data-a="new">${access.kind === 'assigned' ? '+ Start my career' : '+ New career'}</button>` : ''}</div></div></div>`;
  root.querySelector('[data-a=no]').onclick = () => { root.innerHTML = ''; };
  root.querySelector('[data-a=new]')?.addEventListener('click', () => { root.innerHTML = ''; location.hash = '#/career/new'; });
  root.querySelectorAll('[data-use]').forEach(b => b.onclick = () => { setActiveCareer(b.dataset.use); root.innerHTML = ''; sessionStorage.removeItem(LAST); location.reload(); });
  root.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    root.innerHTML = '';
    if (await confirmModal('Delete this career?', 'Its seasons, stats and progress are deleted for good. (Saved highlights stay in your collection.)')) { await deleteCareer(b.dataset.del); setActiveCareer(null); location.reload(); }
  });
}

// ---------------- choose your player ----------------
export async function renderCareerNew(app) {
  app.innerHTML = `<div class="screen career">${topbar('New MyCareer')}<div class="panel"><p class="muted" style="margin:0">Loading the official players…</p></div></div>`;
  bindNav(app);
  const access = await careerAccess();
  if (access.kind === 'guest' || access.kind === 'none') { app.querySelector('.screen').innerHTML = topbar('New MyCareer') + lockedPanel(access); bindNav(app); return; }
  const officials = await loadOfficialPlayers(true);
  if (!officials.length) { app.querySelector('.panel').innerHTML = '<p class="muted">Couldn\'t load the official players — check your internet and try again.</p>'; return; }
  if (access.kind === 'assigned') {
    // one career with your player, and it keeps going: if it exists, go back to it
    const mine = (await listCareers()).find(c => c.playerId === access.id);
    if (mine) { setActiveCareer(mine.id); location.hash = '#/career'; return; }
    if (!officials.some(p => p.id === access.id)) { app.querySelector('.panel').innerHTML = '<p class="muted">Your MyCareer player isn\'t an official player anymore — ask the admin to assign you a new one.</p>'; return; }
  }
  const locked = access.kind === 'assigned';
  let pick = locked ? access.id : officials[0].id, format = '3v3', diff = 'pro', preview = null, alive = true;
  const sorted = [...officials].sort((a, b) => calcOverall(b.attributes, b.position) - calcOverall(a.attributes, a.position)).filter(p => !locked || p.id === access.id);
  app.innerHTML = `
  <div class="screen career">
    ${topbar('New MyCareer')}
    <div class="panel career-hero pick-hero">
      <div class="char-stage" id="stage"></div>
      <div class="ch-info" id="pinfo"></div>
    </div>
    <div class="panel"><h2 class="sec">${locked ? 'Your player' : `Choose your player <span class="muted">${officials.length} official players</span>`}</h2>
      <p class="muted" style="margin:-4px 0 12px">${locked ? 'This is your MyCareer player — the admin gave them to you. Level them up season after season: this one career keeps going.' : 'MyCareer is played with the official players — their real ratings, exactly as the game\'s owner made them.'}</p>
      <div class="pick-grid" id="grid">${sorted.map(p => playerCard({ ...p, official: true }, { clickable: true, extraClass: p.id === pick ? 'on' : '' })).join('')}</div></div>
  </div>`;
  bindNav(app);
  const info = () => {
    const p = officials.find(x => x.id === pick);
    $('#pinfo', app).innerHTML = `
      <div class="muted ch-kicker">Your career player</div>
      <div class="ph-name">${esc(displayName(p))}</div>
      <div class="ch-meta"><span class="ovr" style="color:${ovrColor(calcOverall(p.attributes, p.position))}">${calcOverall(p.attributes, p.position)}</span> OVR · ${esc(p.position)} · ${esc(getArchetype(p).name)} · ${Math.floor(p.heightIn / 12)}'${p.heightIn % 12}" · ${p.weightLb} lb</div>
      <div class="field" style="margin-top:10px"><label>Format</label><div class="seg" id="fmt">${Object.values(FORMATS).map(f => `<button data-f="${f.mode}" class="${f.mode === format ? 'on' : ''}">${f.label}<br><small style="font-weight:500;opacity:.8">${f.desc}</small></button>`).join('')}</div></div>
      <div class="field"><label>Difficulty</label><div class="seg" id="dif">${Object.entries(DIFFS).map(([k, l]) => `<button data-d="${k}" class="${k === diff ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <button class="btn primary big" id="start" style="margin-top:8px">Start career with ${esc(displayName(p))} ▶</button>`;
    $('#fmt', app).onclick = (e) => { const b = e.target.closest('[data-f]'); if (b) { format = b.dataset.f; info(); } };
    $('#dif', app).onclick = (e) => { const b = e.target.closest('[data-d]'); if (b) { diff = b.dataset.d; info(); } };
    $('#start', app).onclick = async (e) => {
      e.target.disabled = true;
      const c = newCareer({ player: p, officials, format, diff, userName: getProfile().displayName || 'You' });
      equipBest(c, p.attributes);
      try { await saveCareer(c); } catch (err) { toast(err.message); }
      setActiveCareer(c.id); tab = 'overview'; sessionStorage.removeItem(LAST);
      location.hash = '#/career';
    };
  };
  const show = async () => {
    info();
    const { mountCharacter } = await import('./friends.js');
    preview?.dispose(); preview = await mountCharacter($('#stage', app), officials.find(x => x.id === pick));
    if (!alive) preview?.dispose();
  };
  $('#grid', app).onclick = (e) => { const c = e.target.closest('.card'); if (!c) return; pick = c.dataset.id; app.querySelectorAll('#grid .card').forEach(x => x.classList.toggle('on', x === c)); show(); };
  show();
  return () => { alive = false; preview?.dispose(); };
}

// ---------------- play the next game ----------------
export async function renderCareerPlay(app) {
  app.innerHTML = '<div class="loading">Loading game…</div>';
  const access = await careerAccess();
  const [{ career }, officials, lines] = await Promise.all([loadActive(access), loadOfficialPlayers(true), loadAnnouncerLines()]);
  if (!career) { location.hash = '#/career/new'; return; }
  if (!canPlay(access, career)) { toast('That career is view-only'); location.hash = '#/career'; return; }
  const byId = officialsMap(officials);
  const s = career.season, game = nextGame(s);
  if (!game) { location.hash = '#/career'; return; }
  const fmt = FORMATS[career.format], n = fmt.size;
  const me = myTeam(s), oppTeam = teamById(s, game.home === me.id ? game.away : game.home);
  const { makeCpuPlayer } = await import('../game/game.js');
  const lvl = { rookie: 6, pro: 18, allstar: 30, hof: 50 }[career.diff] ?? 18;
  const strip = (p) => { const { photo, ...rest } = p; return structuredClone(rest); };
  const official = (id) => byId[id] ? { ...strip(byId[id]), pkgs: cpuPackages(byId[id].attributes, lvl) } : null;
  const filler = (slot) => { const b = makeCpuPlayer(career.diff); b.id = `cpu${slot}`; b.name = 'CPU'; b.pkgs = cpuPackages(b.attributes, lvl); return b; };
  const roster = [];
  // team 0 = you (+ CPU teammates), team 1 = the opponent's stars (+ CPU teammates)
  const mine = { ...strip(byId[career.playerId]), form: activeForm(career.prog), pkgs: activePackages(career.prog, byId[career.playerId].attributes) };
  roster.push({ slot: 0, team: 0, kind: 'human', name: displayName(mine), playerId: mine.id, build: mine });
  for (let i = 1; i < n; i++) roster.push({ slot: i, team: 0, kind: 'cpu', name: 'Teammate', build: filler(i) });
  oppTeam.stars.forEach((id, i) => { if (roster.length < n * 2 && official(id)) roster.push({ slot: roster.length, team: 1, kind: 'cpu', name: displayName(byId[id]), playerId: id, build: official(id) }); });
  while (roster.length < n * 2) roster.push({ slot: roster.length, team: 1, kind: 'cpu', name: 'CPU', build: filler(roster.length) });
  for (const r of roster) if (r.kind === 'cpu' && !r.playerId) r.build.name = r.team === 0 ? 'Teammate' : `${oppTeam.name.split(' ').pop()} CPU`;

  const isFinal = game.stage === 'playoffs' && s.playoffs?.rounds[s.playoffs.round]?.name === 'Championship';
  const nameOf = (slot) => roster[slot] ? displayName(roster[slot].build) : '';
  let resultRecord = null;
  const { startTeamGame } = await import('../game/teamgame.js');
  return startTeamGame(app, {
    mode: fmt.mode, roster, mySlot: 0, role: 'local', net: null,
    config: { to: fmt.to, quarterLen: fmt.quarterLen, diff: career.diff },
    teamNames: [me.name, oppTeam.name], introSlot: 0, lines, record: true, skipLocalStats: true, championship: isFinal, logMode: `MyCareer · ${fmt.mode}`,
    xp: career.prog.xp, restartLabel: 'Continue ▶', onRestart: () => { location.hash = '#/career'; },
    onExit: () => { location.hash = '#/career'; },
    onResult: async (res) => {
      const b = res.box[0];
      const won = res.winner === 0;
      const line = { ...emptyLine(), g: 1, pts: b.pts, reb: b.reb, ast: b.ast, stl: b.stl, blk: b.blk, tov: b.tov, fgm: b.fgm, fga: b.fga, tpm: b.tpm, tpa: b.tpa, ftm: b.ftm, fta: b.fta, dunks: b.dunks, ankles: b.ankles || 0, gameWinners: res.gameWinnerSlot === 0 ? 1 : 0 };
      const perf = performance(line, career.format, won);
      const before = careerLevel(career).level;
      const xp = xpForGame(line, won, perf.grade, game.stage);
      career.prog.xp += xp;
      career.games++; if (won) career.wins++; else career.losses++;
      addLine(career.totals, line); addLine(s.stats, line);
      addPlayerLine(s, career.playerId, line);
      for (const r of res.box) {
        const row = roster[r.slot];
        if (r.slot === 0 || !row?.playerId || !byId[row.playerId]) continue;
        addPlayerLine(s, row.playerId, { pts: r.pts, reb: r.reb, ast: r.ast, stl: r.stl, blk: r.blk, tov: r.tov, fgm: r.fgm, fga: r.fga, tpm: r.tpm, tpa: r.tpa, ftm: r.ftm, fta: r.fta, dunks: r.dunks });
      }
      for (const k of Object.keys(career.records)) career.records[k] = Math.max(career.records[k] || 0, line[k] || 0);
      const myScore = res.score[0], oppScore = res.score[1];
      resultRecord = { round: game.round, stage: game.stage, opp: oppTeam.name, myScore, oppScore, won, line, grade: perf.grade, gs: perf.score, xp, at: Date.now(), highlights: [] };
      s.games.push(resultRecord);
      recordMyGame(career, game, { myScore, oppScore }, byId);
      if (s.done && s.champion === me.id) career.titles++;
      if (iAmOut(s) && !s.done) simRest(career, byId);
      const ach = checkAchievements(career, line, perf.grade);
      const after = careerLevel(career).level;
      const rewards = after > before ? equipBest(career, byId[career.playerId].attributes) : [];
      sessionStorage.setItem(LAST, JSON.stringify({ careerId: career.id, ...resultRecord, levelUp: after > before ? after : 0, rewards, achievements: ach.map(a => a.name), waitingHighlights: true }));
      let where = 'saved';
      try { where = await saveCareer(career); } catch (e) { where = `not saved online (${e.message})`; }
      return `Grade ${perf.grade} · +${xp + ach.reduce((t, a) => t + a.xp, 0)} XP${after > before ? ` · Level ${after}!` : ''}${ach.length ? ` · 🏅 ${ach.map(a => a.name).join(', ')}` : ''} · ${where === 'cloud' ? 'saved to your account' : where === 'local' ? 'saved on this device' : where}`;
    },
    onHighlights: async (clips, ctx) => {
      const saved = [];
      for (const c of clips.slice(0, 5)) {
        const id = 'h' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
        const who = nameOf(c.who?.slot ?? 0);
        const title = describe(c, (actorId) => { const i = Number(String(actorId).replace(/^s/, '')); return nameOf(i); });
        const h = {
          id, careerId: career.id, title, kind: c.kind, at: Date.now(), favorite: false,
          player: who, playerId: roster[c.who?.slot ?? 0]?.playerId || null, mine: (c.who?.slot ?? -1) === 0,
          game: `${game.round} · ${me.name} vs ${oppTeam.name}`, scoreAt: c.score, finalScore: ctx.score, time: c.label, mode: fmt.mode,
          teamNames: [me.name, oppTeam.name],
          replay: { mode: fmt.mode, focusSlot: c.who?.slot ?? 0, kind: c.kind, frames: c.frames,
            roster: roster.map(r => ({ slot: r.slot, team: r.team, kind: r.kind, name: r.name, playerId: r.playerId || null, build: r.build })) },
        };
        try { await saveHighlight(h); saved.push({ id, title, kind: c.kind }); } catch (e) { console.warn('highlight', e); toast(`Highlight not saved: ${e.message}`); break; }
      }
      if (resultRecord) { resultRecord.highlights = saved.map(x => x.id); await saveCareer(career).catch(() => {}); }
      try { const l = JSON.parse(sessionStorage.getItem(LAST)); if (l?.careerId === career.id) { l.highlights = saved; l.waitingHighlights = false; sessionStorage.setItem(LAST, JSON.stringify(l)); } } catch {}
    },
  });
}

// ---------------- highlights ----------------
function highlightsPanel(list, title) {
  return `<div class="panel"><h2 class="sec">${esc(title)} <span class="muted">${list.length}</span></h2>
    ${list.length ? `<div class="hl-grid">${list.map(h => `
      <div class="hl-card ${h.favorite ? 'fav' : ''}" data-id="${esc(h.id)}">
        <button class="hl-play" data-watch="${esc(h.id)}" aria-label="Watch"><span class="k">${esc(HL_LABEL[h.kind] || 'Play')}</span><span class="pl">▶</span></button>
        <div class="hl-body"><b>${esc(h.title)}</b>
          <div class="muted">${esc(h.game || '')}</div>
          <div class="muted" style="font-size:12px">${h.scoreAt ? `Score ${h.scoreAt[0]}-${h.scoreAt[1]} · ` : ''}${esc(h.time || '')}${h.finalScore ? ` · Final ${h.finalScore[0]}-${h.finalScore[1]}` : ''}</div>
          <div class="hl-actions"><button class="btn small" data-fav="${esc(h.id)}">${h.favorite ? '★ Saved' : '☆ Favorite'}</button>
            ${getSyncUser() ? `<button class="btn small" data-share="${esc(h.id)}">${h.shared ? '🔗 Copy link' : '🔗 Share'}</button>` : ''}
            <button class="btn small ghost" data-delh="${esc(h.id)}">✕</button></div></div>
      </div>`).join('')}</div>` : '<p class="muted" style="margin:0">No highlights yet. Dunks, ankle breakers, blocks, deep threes and game winners are saved automatically when you play MyCareer games.</p>'}</div>`;
}
function wireHighlights(el, redraw, career = null) {
  el.querySelectorAll('[data-watch]').forEach(b => b.onclick = () => { location.hash = `#/replay/${b.dataset.watch}`; });
  el.querySelectorAll('[data-fav]').forEach(b => b.onclick = async () => {
    const card = b.closest('.hl-card'), fav = !card.classList.contains('fav');
    try {
      await updateHighlight(b.dataset.fav, { favorite: fav });
      if (career && fav) { career.favorites = (career.favorites || 0) + 1; const got = checkAchievements(career); await saveCareer(career).catch(() => {}); if (got.length) toast(`🏅 ${got.map(a => a.name).join(', ')}`); }
      redraw();
    } catch (e) { toast(e.message); }
  });
  el.querySelectorAll('[data-share]').forEach(b => b.onclick = async () => {
    try {
      await updateHighlight(b.dataset.share, { shared: true });
      const link = `${location.origin}${location.pathname}#/replay/${b.dataset.share}`;
      await navigator.clipboard?.writeText(link).catch(() => {});
      toast('Link copied — anyone with it can watch this highlight');
      redraw();
    } catch (e) { toast(e.message); }
  });
  el.querySelectorAll('[data-delh]').forEach(b => b.onclick = async () => {
    if (await confirmModal('Delete this highlight?', 'The replay will be gone for good.')) { await deleteHighlight(b.dataset.delh).catch(e => toast(e.message)); redraw(); }
  });
}
export async function renderHighlights(app) {
  let fav = false;
  const draw = async () => {
    app.innerHTML = `<div class="screen career">${topbar('Highlights', '<button class="btn small" data-nav="#/career">MyCareer</button>')}
      <div class="panel" style="padding:8px"><div class="seg" id="f"><button data-f="0" class="${fav ? '' : 'on'}">All highlights</button><button data-f="1" class="${fav ? 'on' : ''}">★ Favorites</button></div></div><div id="list"><div class="panel"><p class="muted" style="margin:0">Loading…</p></div></div></div>`;
    bindNav(app);
    $('#f', app).onclick = (e) => { const b = e.target.closest('[data-f]'); if (b) { fav = b.dataset.f === '1'; draw(); } };
    const list = await listHighlights({ favorites: fav });
    const { career } = await loadActive();
    $('#list', app).innerHTML = highlightsPanel(list, fav ? 'Favorite highlights' : 'Your highlight collection');
    wireHighlights($('#list', app), draw, career);
  };
  draw();
}

export async function renderReplay(app, m) {
  app.innerHTML = '<div class="loading">Loading replay…</div>';
  let h;
  try { h = await getHighlight(m[1]); } catch (e) { h = null; app.innerHTML = `<div class="screen">${topbar('Replay')}<div class="panel empty"><h2>Couldn't load this replay</h2><p class="muted">${esc(e.message)}</p></div></div>`; bindNav(app); return; }
  if (!h?.replay?.frames?.length) { app.innerHTML = `<div class="screen">${topbar('Replay')}<div class="panel empty"><h2>Replay not found</h2><p class="muted">It may have been deleted, or it isn't shared.</p></div></div>`; bindNav(app); return; }
  const r = h.replay;
  const back = () => { location.hash = history.length > 1 && document.referrer !== '' ? '#/highlights' : '#/highlights'; };
  const own = h.mine !== false;
  const { startTeamGame } = await import('../game/teamgame.js');
  return startTeamGame(app, {
    mode: r.mode, roster: r.roster, mySlot: r.focusSlot ?? 0, role: 'replay', net: null,
    config: {}, teamNames: h.teamNames, replay: r, replayTitle: `${h.title} · ${h.game || ''}`,
    replayActions: own ? `<button class="btn small" data-r="fav">${h.favorite ? '★ Saved' : '☆ Favorite'}</button>${getSyncUser() ? '<button class="btn small" data-r="share">🔗 Share</button>' : ''}` : '',
    onReplayAction: async (act, btn) => {
      try {
        if (act === 'fav') { h.favorite = !h.favorite; await updateHighlight(h.id, { favorite: h.favorite }); btn.textContent = h.favorite ? '★ Saved' : '☆ Favorite'; }
        if (act === 'share') { await updateHighlight(h.id, { shared: true }); await navigator.clipboard?.writeText(`${location.origin}${location.pathname}#/replay/${h.id}`).catch(() => {}); toast('Link copied — send it to a friend'); }
      } catch (e) { toast(e.message); }
    },
    onExit: back,
  });
}

// ---------------- admin: the announcer's lines for each official player ----------------
export async function renderAnnouncerAdmin(app) {
  app.innerHTML = `<div class="screen career">${topbar('Announcer Lines', '<button class="btn small" data-nav="#/admin">Admin</button>')}<div id="body"><div class="panel"><p class="muted" style="margin:0">Checking access…</p></div></div></div>`;
  bindNav(app);
  if (getMode() !== 'cloud' || !(await isAdmin())) { $('#body', app).innerHTML = '<div class="panel empty"><h2>Admins only</h2><p class="muted">Only the game\'s owner can edit the announcer.</p></div>'; return; }
  const [officials, lines] = await Promise.all([loadOfficialPlayers(true), loadAnnouncerLines(true)]);
  if (!officials.length) { $('#body', app).innerHTML = '<div class="panel empty"><h2>No official players yet</h2><p class="muted">Make some players first — they become the official players everyone plays as.</p></div>'; return; }
  let pick = officials[0].id;
  const drafts = {};     // unsaved edits per player (kept when you switch players)
  const current = (id) => {
    if (drafts[id]) return drafts[id];
    const d = PLAYER_DEFAULTS[id] || {}, db = lines[id] || {};
    return Object.fromEntries(LINE_KEYS.map(([k, , list]) => [k, db[k] ?? d[k] ?? (list ? [] : '')]));
  };
  window.__leaveGuard = async () => !Object.keys(drafts).length || confirmModal('Leave without saving?', `You have unsaved announcer lines for ${Object.keys(drafts).length} player${Object.keys(drafts).length === 1 ? '' : 's'}.`, 'Leave');
  const draw = () => {
    const p = officials.find(x => x.id === pick), cur = current(pick);
    $('#body', app).innerHTML = `
      <div class="ann-layout">
        <div class="panel ann-list">${officials.map(o => `<button class="ann-p ${o.id === pick ? 'on' : ''}" data-p="${esc(o.id)}"><b>${esc(o.name)}</b><span class="muted">${esc(current(o.id).nickname || o.nickname || '')}</span>${drafts[o.id] ? '<span class="pill unsaved" style="font-size:9px;background:#f59e0b;color:#1a1000">not saved</span>' : lines[o.id] ? '<span class="pill" style="font-size:9px">saved</span>' : ''}</button>`).join('')}</div>
        <div class="panel">
          <h2 style="margin-top:0">${esc(p.name)} <span class="muted" style="font-size:14px">#${esc(p.number)} · ${esc(p.position)} · ${esc(getArchetype(p).name)}</span></h2>
          <p class="muted" style="margin-top:-6px">One line per row. Use <code>{name}</code> for the nickname. The announcer picks a different line each time; misses use the jokes. Keep it playful — these get read out loud.</p>
          ${LINE_KEYS.map(([k, label, list]) => `<div class="field"><label>${esc(label)} ${list ? `<button class="btn small" data-test="${k}" type="button">▶ Hear one</button>` : ''}</label>
            ${list ? `<textarea class="input" rows="${Math.max(2, Math.min(6, (cur[k] || []).length + 1))}" data-k="${k}">${esc((cur[k] || []).join('\n'))}</textarea>` : `<input class="input" data-k="${k}" maxlength="30" value="${esc(cur[k] || '')}">`}</div>`).join('')}
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><button class="btn primary" id="save">Save for everyone</button><button class="btn" id="reset">Reset to defaults</button><span id="ann-status" class="muted" style="font-size:13px${drafts[pick] ? ';color:#f59e0b' : ''}">${drafts[pick] ? '● Not saved yet' : lines[pick] ? '✓ Saved — everyone hears these' : 'Using the default lines'}</span></div>
        </div>
      </div>`;
    app.querySelectorAll('[data-p]').forEach(b => b.onclick = () => { pick = b.dataset.p; draw(); });
    // typing: keep it as a draft for this player (so switching players doesn't lose it) and show it's unsaved
    app.querySelectorAll('[data-k]').forEach(el => el.addEventListener('input', () => {
      drafts[pick] = read();
      const st = $('#ann-status', app); if (st) { st.textContent = '● Not saved yet'; st.style.color = '#f59e0b'; }
      const btn = app.querySelector(`[data-p="${CSS.escape(pick)}"]`);
      if (btn && !btn.querySelector('.pill.unsaved')) { btn.querySelector('.pill')?.remove(); btn.insertAdjacentHTML('beforeend', '<span class="pill unsaved" style="font-size:9px;background:#f59e0b;color:#1a1000">not saved</span>'); }
    }));
    const read = () => {
      const d = {};
      app.querySelectorAll('[data-k]').forEach(el => {
        const k = el.dataset.k;
        d[k] = el.tagName === 'TEXTAREA' ? el.value.split('\n').map(x => x.trim()).filter(Boolean).slice(0, 25).map(x => x.slice(0, 200)) : el.value.trim().slice(0, 30);
      });
      return d;
    };
    $('#save', app).onclick = async (e) => {
      e.target.disabled = true;
      const st = $('#ann-status', app); if (st) { st.textContent = 'Saving…'; st.style.color = ''; }
      try { const d = read(); await saveAnnouncerLines(pick, d); lines[pick] = d; delete drafts[pick]; toast('Saved — everyone hears the new lines'); draw(); }
      catch (err) {
        // keep the error on screen (a toast is easy to miss)
        if (st) { st.textContent = `✗ Not saved: ${err.message}`; st.style.color = '#f87171'; }
        toast(err.message); e.target.disabled = false;
      }
    };
    $('#reset', app).onclick = () => {
      const d = PLAYER_DEFAULTS[pick] || {};
      app.querySelectorAll('[data-k]').forEach(el => { const v = d[el.dataset.k]; el.value = Array.isArray(v) ? v.join('\n') : (v || ''); });
      drafts[pick] = read(); draw();
      toast('Defaults filled in — press Save to keep them');
    };
    app.querySelectorAll('[data-test]').forEach(b => b.onclick = async () => {
      const { Announcer, announcerSupported } = await import('../game/announcer.js');
      if (!announcerSupported()) { toast('This browser can\'t speak'); return; }
      const d = read(), list = d[b.dataset.test] || [];
      if (!list.length) { toast('No lines there yet'); return; }
      const a = new Announcer({ who: () => null, teamName: () => '', volume: 0.9 });
      a.say(list[Math.floor(Math.random() * list.length)].replace(/\{name\}/g, d.nickname || p.name), 3, 1.6);
      setTimeout(() => a.dispose(), 8000);
    });
  };
  draw();
  return () => { window.__leaveGuard = null; };
}
