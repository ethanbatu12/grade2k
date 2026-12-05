// KING OF THE COURT — 1v1 half court, first to 11 (win by 2), 1s inside the arc and 2s outside, make it take it,
// clear it after a stop, checks at the top of the key, traveling / double dribble / out of bounds.
// Runs on the same game engine, rules and online rooms as the rest of the game (teamgame.js + HalfCourtTeamMatch);
// records are saved to the signed-in account (supabase/kotc.sql). Guests keep a record in this browser only.
//   #/kotc               title screen
//   #/kotc/cpu           build your court: pick the official players to play (winner stays on)
//   #/kotc/court         the court: King, challenger, the line, results
//   #/kotc/play/<n>      the CPU game
//   #/kotc/online        find an opponent (queue), private room, join with a code
//   #/kotc/records       my records
//   #/kotc/leaderboard   leaderboards
import { topbar, bindNav, esc, $, $$, toast, ovrColor } from './common.js';
import { getPlayers, getPlayer, getMyPlayerId, getProg, getProfile, displayName, fmtHeight } from '../store.js';
import { activeForm, activePackages, cpuPackages } from '../data/levels.js';
import { calcOverall } from '../data/attributes.js';
import { loadOfficialPlayers, getOfficialPlayer } from '../cloud/official.js';
import { isConfigured, getMode, getClient, kotcRecordGame, kotcMyRecord, kotcMyGames, kotcLeaderboard } from '../cloud/cloud.js';
import { getSyncUser } from '../cloud/sync.js';
import { newCode, cleanCode, clientId, currentRoom } from '../net/room.js';

export const CROWN_STREAK = 5;
const TIERS = ['rookie', 'pro', 'allstar', 'hof'];
const TIER_NAME = { rookie: 'Rookie', pro: 'Pro', allstar: 'All-Star', hof: 'Hall of Fame' };
const PREF = 'grade2k.online.v1';           // shared with Play Online (your name + player)
const KPREF = 'grade2k.kotc.prefs';
const LOCAL = 'grade2k.kotc.local';          // guest record (this browser only — never shown as an online record)
const jget = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const jset = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const prefs = () => jget(PREF, {});
const kprefs = () => jget(KPREF, {});
const signedIn = () => getMode() === 'cloud' && !!getSyncUser();
const playable = (id) => getPlayer(id) || getOfficialPlayer(id);
const ovr = (p) => calcOverall(p.attributes, p.position);
const myName = () => (getProfile().displayName || '').trim() || prefs().name || 'You';

function myBuild(playerId) {
  const p = playable(playerId); if (!p) return null;
  const { photo, ...rest } = p; const g = getProg(p.id);
  return { ...rest, form: activeForm(g), pkgs: activePackages(g, p.attributes) };
}
function defaultPlayerId(official) {
  const pr = prefs();
  if (pr.playerId && playable(pr.playerId)) return pr.playerId;
  return (getMyPlayerId() && getPlayer(getMyPlayerId()) ? getMyPlayerId() : getPlayers()[0]?.id) || official[0]?.id || null;
}

// ---------------- records ----------------
const EMPTY = () => ({ cpu_wins: 0, cpu_losses: 0, cpu_streak: 0, cpu_best_streak: 0, online_wins: 0, online_losses: 0, online_streak: 0, online_best_streak: 0, games: 0, points: 0, defeated: [], crowned: 0, is_king: false });
/** Your record: from your account when signed in, otherwise this browser's guest record. */
async function loadRecord() {
  if (signedIn()) { try { const r = await kotcMyRecord(getSyncUser().id); return { ...EMPTY(), ...(r || {}), source: r === null ? 'none' : 'cloud' }; } catch (e) { console.warn(e); return { ...EMPTY(), source: 'error' }; } }
  return { ...EMPTY(), ...jget(LOCAL, {}), source: 'local' };
}
function localRecordGame(g) { // guests: same rules as the server function, kept in this browser
  const r = { ...EMPTY(), ...jget(LOCAL, {}) }; let crowned = false;
  r.games++; r.points += g.pts;
  if (g.mode === 'cpu') {
    if (g.won) { r.cpu_wins++; r.cpu_streak++; r.cpu_best_streak = Math.max(r.cpu_best_streak, r.cpu_streak); if (g.opponent_id && !r.defeated.includes(g.opponent_id)) r.defeated.push(g.opponent_id); if (r.cpu_streak === CROWN_STREAK) { r.crowned++; crowned = true; } r.is_king = r.cpu_streak >= CROWN_STREAK; }
    else { r.cpu_losses++; r.cpu_streak = 0; r.is_king = false; }
  } else if (g.won) { r.online_wins++; r.online_streak++; r.online_best_streak = Math.max(r.online_best_streak, r.online_streak); }
  else { r.online_losses++; r.online_streak = 0; }
  jset(LOCAL, r);
  return { record: r, crowned, where: 'this browser' };
}
/** Save a finished game (account when signed in, this browser for guests). */
async function saveGame(g) {
  if (signedIn()) { const res = await kotcRecordGame(g); return { ...res, where: 'your account' }; }
  return localRecordGame(g);
}
/** Ladder: every 2 straight wins the CPU plays a level smarter (reads you faster, contests better, steals more). */
export const ladderTier = (base, streak) => TIERS[Math.min(TIERS.length - 1, Math.max(0, TIERS.indexOf(base)) + Math.floor((streak || 0) / 2))];

// ---------------- shared bits ----------------
const crownSvg = (size = 64) => `<svg class="kotc-crown" width="${size}" height="${size * 0.75}" viewBox="0 0 64 48" aria-hidden="true"><path d="M4 40 L8 10 L22 24 L32 4 L42 24 L56 10 L60 40 Z" fill="#facc15" stroke="#a16207" stroke-width="2.5" stroke-linejoin="round"/><rect x="4" y="40" width="56" height="6" rx="2" fill="#eab308" stroke="#a16207" stroke-width="2"/><circle cx="32" cy="22" r="3.5" fill="#dc2626"/><circle cx="18" cy="30" r="2.5" fill="#2563eb"/><circle cx="46" cy="30" r="2.5" fill="#16a34a"/></svg>`;
const recLine = (r, mode) => mode === 'online' ? `${r.online_wins}-${r.online_losses}` : `${r.cpu_wins}-${r.cpu_losses}`;
const playerMini = (p, extra = '') => `<div class="kotc-mini"><b>${esc(displayName(p))}</b><span class="muted">${esc(p.position)} · ${fmtHeight(p.heightIn)} · <span style="color:${ovrColor(ovr(p))}">${ovr(p)} OVR</span>${extra}</span></div>`;

// ---------------- title screen ----------------
export async function renderKotc(app) {
  app.innerHTML = `<div class="screen kotc">${topbar('King of the Court')}<div class="kotc-hero">${crownSvg(96)}<h1>KING OF THE COURT</h1><p>1 on 1 · half court · first to 11 · win by 2 · 1s and 2s · make it, take it</p></div>
    <div class="kotc-menu">
      <button class="kotc-btn" data-nav="#/kotc/cpu"><b>Play Against CPU</b><small>Challenge the official players and climb the ladder</small></button>
      <button class="kotc-btn" data-nav="#/kotc/online"><b>Play Online</b><small>Find an opponent, or run a court with friends</small></button>
      <button class="kotc-btn" data-nav="#/kotc/leaderboard"><b>Leaderboard</b><small>Online wins, best streaks, crowns</small></button>
      <button class="kotc-btn" data-nav="#/kotc/records"><b>My Records</b><small>Wins, losses, streaks and who you've beaten</small></button>
    </div><div id="kotc-status" class="panel" style="margin-top:18px"><p class="muted" style="margin:0">Loading your record…</p></div></div>`;
  bindNav(app);
  const r = await loadRecord();
  const el = $('#kotc-status', app); if (!el) return;
  el.innerHTML = `<div class="kotc-stats">
    <div><span>${r.is_king ? '👑 KING' : 'Challenger'}</span><small>Title</small></div>
    <div><span>${recLine(r, 'cpu')}</span><small>CPU record</small></div>
    <div><span>${r.cpu_streak}</span><small>CPU streak (${CROWN_STREAK} = crown)</small></div>
    <div><span>${recLine(r, 'online')}</span><small>Online record</small></div>
    <div><span>${r.crowned}</span><small>Times crowned</small></div></div>
    ${r.source === 'local' ? '<p class="muted" style="font-size:12px;margin:10px 0 0">Playing as a guest — this record is only in this browser. Sign in to save it to your account.</p>' : r.source === 'none' && signedIn() ? '<p class="muted" style="font-size:12px;margin:10px 0 0">No King of the Court games yet.</p>' : ''}`;
}

// ---------------- CPU: build your court ----------------
// You pick any number of the official players (up to 7) to fill the court. Winner stays on: the King plays the next
// challenger in line, the loser goes to the back. Games without you are played out by the game engine (two CPU brains,
// real ratings) and you see the results. Beat everyone on the court in a row to run the court.
const MAX_COURT = 7;
const COURT_KEY = 'grade2k.kotc.court';
const YOU = 'you';
const sget = (k) => { try { return JSON.parse(sessionStorage.getItem(k)); } catch { return null; } };
const sset = (k, v) => { try { if (v == null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, JSON.stringify(v)); } catch {} };
const getCourt = () => sget(COURT_KEY);
const saveCourt = (c) => sset(COURT_KEY, c);

export async function renderKotcCpu(app) {
  app.innerHTML = `<div class="screen kotc">${topbar('Build Your Court', '<button class="btn small" data-nav="#/kotc">King of the Court</button>')}<div class="panel"><p class="muted" style="margin:0">Loading the official players…</p></div></div>`;
  bindNav(app);
  const [official, rec] = await Promise.all([loadOfficialPlayers(), loadRecord()]);
  if (!official.length) { app.querySelector('.panel').innerHTML = '<p class="muted" style="margin:0">Couldn\'t load the official players — check your internet.</p>'; return; }
  const kp = kprefs();
  let myId = defaultPlayerId(official);
  let base = TIERS.includes(kp.base) ? kp.base : 'pro';
  let picks = (Array.isArray(kp.picks) ? kp.picks : [kp.opp]).filter(id => id && id !== myId && official.some(p => p.id === id)).slice(0, MAX_COURT);
  if (!picks.length) picks = [official.find(p => p.id !== myId)?.id].filter(Boolean);
  let focus = picks[picks.length - 1];
  let preview = null, alive = true;
  const myOptions = [...getPlayers(), ...official.filter(o => !getPlayers().some(p => p.id === o.id))];
  const existing = getCourt();
  const draw = () => {
    const tier = ladderTier(base, rec.cpu_streak), opp = official.find(p => p.id === focus), me = playable(myId);
    const n = picks.length;
    app.innerHTML = `<div class="screen kotc">${topbar('Build Your Court', '<button class="btn small" data-nav="#/kotc">King of the Court</button>')}
      ${existing ? `<div class="panel" style="margin-bottom:14px;display:flex;gap:12px;align-items:center;flex-wrap:wrap"><b style="flex:1">You have a court going (${existing.order.length} players).</b><button class="btn primary" data-nav="#/kotc/court">Back to my court</button></div>` : ''}
      <div class="kotc-ladder panel">
        <div><b>${rec.is_king ? '👑 You are the King of the Court' : `Run a full court, or win ${Math.max(0, CROWN_STREAK - rec.cpu_streak)} more CPU games in a row, to be crowned`}</b>
          <div class="muted" style="font-size:13px">Streak ${rec.cpu_streak} · Record ${recLine(rec, 'cpu')} · Beaten ${rec.defeated.length}/${official.length} official players</div></div>
        <div class="kotc-tier"><span class="muted">Challenge level</span><b>${TIER_NAME[tier]}</b><small class="muted">${tier !== base ? `up from ${TIER_NAME[base]} — your streak makes them tougher` : 'rises every 2 straight wins'}</small></div>
      </div>
      <div class="creator" style="margin-top:14px">
        <aside class="creator-side">
          <div class="panel"><h2>${opp ? esc(displayName(opp)) : 'Pick your challengers'}</h2>
            <div id="kpv" style="position:relative;height:320px;border-radius:12px;overflow:hidden;background:#0b1220"></div>
            ${opp ? `<div class="kotc-attrs">${[['Inside', 'closeShot'], ['Mid', 'midRange'], ['3PT', 'threePoint'], ['Handles', 'ballHandle'], ['Speed', 'speed'], ['Dunk', 'drivingDunk'], ['Perim D', 'perimeterDefense'], ['Block', 'block'], ['Rebound', 'defRebound']].map(([l, k]) => `<div><small>${l}</small><b style="color:${ovrColor(opp.attributes[k])}">${opp.attributes[k] ?? '—'}</b></div>`).join('')}</div>` : ''}
          </div>
          <div class="panel">
            <h2 style="margin-top:0">Your court <span class="muted" style="font-size:14px">${n}/${MAX_COURT} challengers</span></h2>
            <div class="kotc-line">${me ? `<div class="kotc-line-row you"><span>1</span><b>${esc(displayName(me))}</b><small class="muted">you</small></div>` : ''}
              ${picks.map((id, i) => { const p = official.find(o => o.id === id); return `<div class="kotc-line-row"><span>${i + 2}</span><b>${esc(displayName(p))}</b><small class="muted">${ovr(p)} OVR</small><button class="linkbtn" data-rm="${esc(id)}" title="Take off the court">✕</button></div>`; }).join('')}</div>
            <div class="field" style="margin-top:10px"><label for="kme">You play as</label><select class="input" id="kme">${myOptions.map(p => `<option value="${esc(p.id)}" ${p.id === myId ? 'selected' : ''}>${esc(displayName(p))} · ${ovr(p)} OVR</option>`).join('')}</select></div>
            <div class="field" style="margin-top:10px"><label>Starting difficulty</label><div class="seg" id="kbase">${TIERS.map(t => `<button type="button" data-t="${t}" class="${t === base ? 'on' : ''}">${TIER_NAME[t]}</button>`).join('')}</div></div>
            <button class="btn primary" id="kgo" style="width:100%;margin-top:14px" ${n && me ? '' : 'disabled'}>${n > 1 ? `Start the court · you + ${n} challengers` : n === 1 ? `Challenge ${esc(displayName(official.find(o => o.id === picks[0])))}` : 'Pick at least one challenger'}</button>
            <p class="muted" style="font-size:12px;margin:8px 0 0">Winner stays on, the loser goes to the back of the line. Beat everyone on the court in a row to run the court.</p>
          </div>
        </aside>
        <div class="sections"><div class="panel"><h2>The official players <span class="muted" style="font-size:14px">tap to add to (or take off) your court · ${official.length}</span></h2>
          <div class="kotc-grid">${official.map(p => { const at = picks.indexOf(p.id); return `<button class="kotc-card ${at >= 0 ? 'on' : ''} ${p.id === myId ? 'self' : ''}" data-p="${esc(p.id)}" ${p.id === myId ? 'disabled title="That\'s you"' : ''}>
            ${at >= 0 ? `<span class="kotc-order">${at + 2}</span>` : ''}<div class="ovr" style="color:${ovrColor(ovr(p))}">${ovr(p)}</div><b>${esc(displayName(p))}</b><small>${esc(p.position)} · ${fmtHeight(p.heightIn)} · ${p.weightLb} lb</small>
            ${rec.defeated.includes(p.id) ? '<span class="pill beaten">✓ Beaten</span>' : ''}</button>`; }).join('')}</div></div></div>
      </div></div>`;
    bindNav(app);
    const savePicks = () => jset(KPREF, { ...kprefs(), picks, opp: picks[0] });
    $$('[data-p]', app).forEach(b => b.onclick = () => {
      const id = b.dataset.p, at = picks.indexOf(id);
      if (at >= 0) { picks.splice(at, 1); if (focus === id) focus = picks[picks.length - 1]; }
      else if (picks.length >= MAX_COURT) { toast(`A court holds you + ${MAX_COURT} challengers`); focus = id; }
      else { picks.push(id); focus = id; }
      savePicks(); draw();
    });
    $$('[data-rm]', app).forEach(b => b.onclick = () => { picks = picks.filter(x => x !== b.dataset.rm); savePicks(); draw(); });
    $('#kme', app).onchange = (e) => { myId = e.target.value; jset(PREF, { ...prefs(), playerId: myId }); picks = picks.filter(x => x !== myId); savePicks(); draw(); };
    $$('#kbase [data-t]', app).forEach(b => b.onclick = () => { base = b.dataset.t; jset(KPREF, { ...kprefs(), base }); draw(); });
    $('#kgo', app).onclick = () => {
      saveCourt({ myId, base, order: [YOU, ...picks], king: null, kingStreak: 0, myRun: 0, log: [], ranIt: false, startedAt: Date.now() });
      location.hash = '#/kotc/court';
    };
    mountPv(opp);
  };
  const mountPv = async (opp) => {
    preview?.dispose(); preview = null;
    const el = $('#kpv', app); if (!el || !opp) return;
    try { const { mountPreview } = await import('./mixamo.js'); const pv = await mountPreview(el, { player: structuredClone(opp) }); if (!alive || !el.isConnected) pv.dispose(); else preview = pv; }
    catch (e) { el.innerHTML = `<p class="muted" style="padding:14px;font-size:13px">3D preview unavailable: ${esc(e.message || e)}</p>`; }
  };
  draw();
  return () => { alive = false; preview?.dispose(); };
}

/** Winner stays on (first in line), the loser goes to the back; a win for you extends your run. */
function applyCourtGame(c, winner, loser, score) {
  const rest = c.order.filter(x => x !== winner && x !== loser);
  c.kingStreak = c.king === winner ? c.kingStreak + 1 : 1;
  c.king = winner;
  c.order = [winner, ...rest, loser];
  if (winner === YOU) c.myRun = (c.myRun || 0) + 1; else if (loser === YOU) c.myRun = 0;
  c.log.unshift({ winner, loser, score, at: Date.now() });
  c.log = c.log.slice(0, 30);
  // ran the court: you beat every challenger on it in a row
  if (winner === YOU && c.myRun >= c.order.length - 1 && !c.ranIt) { c.ranIt = true; c.justRan = true; }
  return c;
}

/** Play out a CPU vs CPU game with the real engine (both sides CPU brains, King of the Court rules). */
async function simCpuGame(aP, bP, tier) {
  const [{ GameSim, EMPTY_COMMAND }, { TeamBrain }, { HalfCourtTeamMatch }] = await Promise.all([import('../game/sim.js'), import('../game/teamai.js'), import('../game/teammatch.js')]);
  const players = [aP, bP].map((p, k) => ({ ...structuredClone(p), id: 's' + k, team: k }));
  const sim = new GameSim({ players, halfCourt: true }); sim.kotc = true;
  const match = new HalfCourtTeamMatch(sim, { to: 11 });
  const brains = sim.actors.map(a => new TeamBrain(sim, a, { difficulty: tier, match }));
  const STEP = 1 / 60; let n = 0;
  while (!match.over && sim.time < 1200) {
    const cmds = sim.actors.map((a, k) => match.canAct(a) ? brains[k].poll(STEP) : EMPTY_COMMAND());
    sim.step(STEP, cmds); match.update(STEP, sim.drainEvents());
    if (++n % 3000 === 0) await new Promise(r => setTimeout(r, 0));   // keep the page responsive
  }
  if (!match.over) { match.winner = match.score[0] >= match.score[1] ? 0 : 1; }
  return { winner: match.winner, score: [...match.score] };
}

// ---------------- the court ----------------
export async function renderKotcCourt(app) {
  const c = getCourt();
  if (!c) { location.hash = '#/kotc/cpu'; return; }
  const official = await loadOfficialPlayers();
  const byId = (id) => id === YOU ? playable(c.myId) : official.find(o => o.id === id);
  const nameOf = (id) => id === YOU ? `${displayName(playable(c.myId) || {})} (you)` : displayName(byId(id) || { name: '?' });
  const rec = await loadRecord();
  let busy = false, alive = true;
  const draw = () => {
    if (!alive) return;
    const [a, b] = c.order, rest = c.order.slice(2);
    const youUp = a === YOU || b === YOU;
    const youWait = c.order.indexOf(YOU);
    const card = (id, tag) => { const p = byId(id); if (!p) return ''; return `<div class="lobby-player ${id === YOU ? 'me' : ''}"><div style="flex:1;min-width:0"><b>${tag ? tag + ' ' : ''}${esc(nameOf(id))}</b><div class="muted" style="font-size:12px">${esc(p.position)} · ${fmtHeight(p.heightIn)} · <span style="color:${ovrColor(ovr(p))}">${ovr(p)} OVR</span></div></div></div>`; };
    app.innerHTML = `<div class="screen kotc">${topbar('👑 The Court', '<button class="btn small" id="kquit">End court</button> <button class="btn small" data-nav="#/kotc">Menu</button>')}
      ${c.justRan ? `<div class="kotc-end-card crowned" style="margin:0 auto 14px"><div class="kotc-crowning">${crownSvg(110)}<h1>YOU RAN THE COURT</h1><p>You beat all ${c.order.length - 1} challengers in a row — King of the Court.</p></div><div class="kotc-end-btns"><button class="btn primary" id="kagain">Run it back (same court)</button><button class="btn" data-nav="#/kotc/cpu">Build a new court</button></div></div>` : ''}
      <div class="two-col">
        <div class="panel"><h2>${c.king === a && a ? '👑 The King' : 'On the court'}</h2>${card(a, c.king === a ? '👑' : '')}${c.king === a && c.kingStreak ? `<p class="muted" style="font-size:13px;margin:6px 0 0">${c.kingStreak} straight win${c.kingStreak === 1 ? '' : 's'} on this court</p>` : ''}</div>
        <div class="panel"><h2>Challenger — up next</h2>${card(b, '⚔️')}</div>
      </div>
      <div class="panel" style="margin-top:14px"><h2>The line <span class="muted" style="font-size:14px">${rest.length} waiting</span></h2>${rest.length ? rest.map((id, i) => card(id, `${i + 1}.`)).join('') : '<p class="muted" style="margin:0">Nobody else — it\'s just you two.</p>'}</div>
      <div class="panel" style="margin-top:14px;display:flex;gap:10px;flex-wrap:wrap;align-items:center">
        <div style="flex:1;min-width:220px"><b>${youUp ? `You're up: ${esc(nameOf(a === YOU ? b : a))}` : `Next: ${esc(nameOf(a))} vs ${esc(nameOf(b))}`}</b>
          <div class="muted" style="font-size:13px">Your run on this court: ${c.myRun || 0}/${c.order.length - 1} · CPU level ${TIER_NAME[ladderTier(c.base, rec.cpu_streak)]}${youUp ? '' : ` · you're ${youWait - 1}${['', 'st', 'nd', 'rd'][youWait - 1] || 'th'} in line`}</div></div>
        ${youUp ? `<button class="btn primary" id="kplay">Play ${esc(nameOf(a === YOU ? b : a))}</button>` : `<button class="btn primary" id="kwatch" ${busy ? 'disabled' : ''}>👀 Watch it</button><button class="btn" id="ksim1" ${busy ? 'disabled' : ''}>Instant result ${esc(displayName(byId(a)))} vs ${esc(displayName(byId(b)))}</button><button class="btn" id="ksimall" ${busy ? 'disabled' : ''}>Skip to my turn</button>`}
      </div>
      ${c.log.length ? `<div class="panel" style="margin-top:14px"><h2>Results</h2><table class="tbl"><tbody>${c.log.map(g => `<tr class="${g.winner === YOU || g.loser === YOU ? 'mine' : ''}"><td><b>${esc(nameOf(g.winner))}</b> beat ${esc(nameOf(g.loser))}</td><td class="num">${g.score[0]}–${g.score[1]}</td></tr>`).join('')}</tbody></table></div>` : ''}
    </div>`;
    bindNav(app);
    $('#kquit', app).onclick = () => { saveCourt(null); location.hash = '#/kotc/cpu'; };
    $('#kagain', app)?.addEventListener('click', () => { const opps = c.order.filter(x => x !== YOU); saveCourt({ ...c, order: [YOU, ...opps], king: null, kingStreak: 0, myRun: 0, log: [], ranIt: false, justRan: false }); location.reload(); });
    if (c.justRan) { c.justRan = false; saveCourt(c); }
    $('#kplay', app)?.addEventListener('click', () => {
      const opp = a === YOU ? b : a;
      pendingCpu = { myId: c.myId, oppId: opp, base: c.base, tier: ladderTier(c.base, rec.cpu_streak), streak: rec.cpu_streak, court: true };
      location.hash = `#/kotc/play/${Date.now().toString(36)}`;
    });
    const simOne = async () => {
      const [x, y] = c.order;
      const r = await simCpuGame(byId(x), byId(y), ladderTier(c.base, rec.cpu_streak));
      const w = r.winner === 0 ? x : y, l = w === x ? y : x;
      applyCourtGame(c, w, l, [Math.max(...r.score), Math.min(...r.score)]);
      saveCourt(c);
    };
    $('#kwatch', app)?.addEventListener('click', () => {
      pendingCpu = { watch: [a, b], tier: ladderTier(c.base, rec.cpu_streak), court: true };
      location.hash = `#/kotc/play/${Date.now().toString(36)}`;
    });
    $('#ksim1', app)?.addEventListener('click', async () => { busy = true; draw(); await simOne(); busy = false; draw(); });
    $('#ksimall', app)?.addEventListener('click', async () => { busy = true; draw(); let guard = 0; while (!c.order.slice(0, 2).includes(YOU) && guard++ < 20) await simOne(); busy = false; draw(); });
  };
  draw();
  return () => { alive = false; };
}

// ---------------- the CPU game ----------------
let pendingCpu = null;
export async function renderKotcPlay(app) {
  const p = pendingCpu;
  if (!p) { location.hash = getCourt() ? '#/kotc/court' : '#/kotc/cpu'; return; }
  if (p.watch) return watchCourtGame(app, p);
  const official = await loadOfficialPlayers();
  const opp = official.find(o => o.id === p.oppId), me = myBuild(p.myId);
  if (!opp || !me) { location.hash = '#/kotc/cpu'; return; }
  const level = 6 + TIERS.indexOf(p.tier) * 12;
  const oppBuild = { ...structuredClone(opp), pkgs: cpuPackages(opp.attributes, level) };   // their real ratings, build and look
  const name = myName();
  const roster = [
    { slot: 0, team: 0, kind: 'human', cid: clientId(), name, userId: getSyncUser()?.id || null, playerId: p.myId, build: me },
    { slot: 1, team: 1, kind: 'cpu', name: displayName(opp), build: oppBuild },
  ];
  const court = p.court ? getCourt() : null;
  const { startTeamGame } = await import('../game/teamgame.js');
  return startTeamGame(app, {
    mode: '1v1', roster, mySlot: 0, role: 'local', net: null,
    config: { to: 11, diff: p.tier, kotc: true }, matchKey: `kotc-cpu-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    teamNames: [displayName(me), displayName(opp)],
    introHtml: matchupHtml(me, opp, { left: court ? `Run ${court.myRun || 0}/${court.order.length - 1}` : `Streak ${p.streak}`, right: `${TIER_NAME[p.tier]} CPU` }),
    onExit: (to) => { location.hash = to || '#/kotc'; },
    onEnd: (m, ctx) => {
      if (court) {
        // the court moves on: winner stays, the loser goes to the back of the line
        const c = getCourt();
        if (c) { const iWon = ctx.won; applyCourtGame(c, iWon ? YOU : opp.id, iWon ? opp.id : YOU, [Math.max(...m.score), Math.min(...m.score)]); saveCourt(c); }
      }
      endScreen(ctx, m, {
        mode: 'cpu', me, opp, streakBefore: p.streak, tier: p.tier,
        save: { mode: 'cpu', opponent_id: opp.id, opponent_name: displayName(opp), difficulty: p.tier, player_id: p.myId },
        buttons: court ? [
          ...(() => { const n = getCourt()?.order.slice(0, 2) || []; return n.length === 2 && !n.includes(YOU) ? [['watch', '👀 Watch the next game', () => { pendingCpu = { watch: n, tier: p.tier, court: true }; ctx.exit(`#/kotc/play/${Date.now().toString(36)}`); }]] : []; })(),
          ['court', 'Back to the court', () => ctx.exit('#/kotc/court')],
          ['menu', 'King of the Court menu', () => ctx.exit('#/kotc')],
        ] : [
          ['again', 'Play again', () => { pendingCpu = { ...p, streak: null }; refreshAndReplay(); }],
          ['next', 'Challenge another player', () => ctx.exit('#/kotc/cpu')],
          ['menu', 'King of the Court menu', () => ctx.exit('#/kotc')],
        ],
      });
      return true;
    },
  });
  async function refreshAndReplay() { // replay the same matchup — with the ladder level from the updated streak
    const r = await loadRecord(); pendingCpu = { ...p, streak: r.cpu_streak, tier: ladderTier(p.base, r.cpu_streak) };
    location.hash = `#/kotc/play/${Date.now().toString(36)}`;
  }
}

/** Watch a CPU vs CPU game on your court (the real 3D game — both sides played by the CPU). */
async function watchCourtGame(app, p) {
  const official = await loadOfficialPlayers();
  const [ia, ib] = p.watch, A = official.find(o => o.id === ia), B = official.find(o => o.id === ib);
  if (!A || !B || !getCourt()) { location.hash = '#/kotc/court'; return; }
  const level = 6 + TIERS.indexOf(p.tier) * 12;
  const mk = (o) => ({ ...structuredClone(o), pkgs: cpuPackages(o.attributes, level) });
  const roster = [A, B].map((o, k) => ({ slot: k, team: k, kind: 'cpu', name: displayName(o), build: mk(o) }));
  const { startTeamGame } = await import('../game/teamgame.js');
  return startTeamGame(app, {
    mode: '1v1', roster, mySlot: 0, role: 'local', net: null, spectate: true, skipLocalStats: true,
    config: { to: 11, diff: p.tier, kotc: true }, matchKey: `kotc-watch-${Date.now().toString(36)}`,
    teamNames: [displayName(A), displayName(B)], watchTitle: `${displayName(A)} vs ${displayName(B)}`,
    hint: 'Watching the court · C changes the camera · Esc to pause',
    introHtml: matchupHtml(A, B, { left: 'On the court', right: 'Challenger' }),
    onExit: (to) => { location.hash = to || '#/kotc/court'; },
    onEnd: (m, ctx) => {
      const c = getCourt();
      const w = m.winner === 0 ? ia : ib, l = w === ia ? ib : ia;
      if (c && c.order[0] === ia && c.order[1] === ib) { applyCourtGame(c, w, l, [Math.max(...m.score), Math.min(...m.score)]); saveCourt(c); }
      const next = c?.order.slice(0, 2) || [];
      const nextIsCpu = next.length === 2 && !next.includes(YOU);
      const nm = (id) => displayName(official.find(o => o.id === id) || { name: '?' });
      const el = document.createElement('div'); el.className = 'kotc-end'; ctx.root.appendChild(el);
      el.innerHTML = `<div class="kotc-end-card">
        <h1>${esc(nm(w))} wins</h1>
        <div class="kotc-final">${Math.max(...m.score)} <span>–</span> ${Math.min(...m.score)}</div>
        <p class="muted" style="margin:0 0 12px">${esc(nm(w))} stays on · ${esc(nm(l))} goes to the back of the line</p>
        <p style="margin:0 0 4px"><b>Up next:</b> ${next.includes(YOU) ? `you vs ${esc(nm(next.find(x => x !== YOU)))}` : `${esc(nm(next[0]))} vs ${esc(nm(next[1]))}`}</p>
        <div class="kotc-end-btns">
          ${nextIsCpu ? '<button class="btn primary" data-k="watch">👀 Watch the next game</button>' : ''}
          ${next.includes(YOU) ? '<button class="btn primary" data-k="play">Play your game</button>' : ''}
          <button class="btn" data-k="court">Back to the court</button>
        </div></div>`;
      el.querySelector('[data-k="watch"]')?.addEventListener('click', () => { pendingCpu = { ...p, watch: next }; ctx.exit(`#/kotc/play/${Date.now().toString(36)}`); });
      el.querySelector('[data-k="play"]')?.addEventListener('click', async () => {
        const rec = await loadRecord(), opp = next.find(x => x !== YOU);
        pendingCpu = { myId: c.myId, oppId: opp, base: c.base, tier: ladderTier(c.base, rec.cpu_streak), streak: rec.cpu_streak, court: true };
        ctx.exit(`#/kotc/play/${Date.now().toString(36)}`);
      });
      el.querySelector('[data-k="court"]').addEventListener('click', () => ctx.exit('#/kotc/court'));
      return true;
    },
  });
}

function matchupHtml(a, b, sub = {}) {
  const side = (p, s, cls) => `<div class="kotc-vs-side ${cls}"><div class="ovr" style="color:${ovrColor(ovr(p))}">${ovr(p)}</div><h2>${esc(displayName(p))}</h2><div class="muted">${esc(p.position)} · ${fmtHeight(p.heightIn)} · ${p.weightLb} lb · wingspan ${fmtHeight(p.wingspanIn || p.heightIn)}</div>${s ? `<div class="pill">${esc(s)}</div>` : ''}</div>`;
  return `<div class="kotc-intro-inner"><div class="kotc-intro-title">${crownSvg(54)}<span>KING OF THE COURT</span></div>
    <div class="kotc-vs">${side(a, sub.left, 'l')}<div class="kotc-vs-mid">VS</div>${side(b, sub.right, 'r')}</div>
    <div class="kotc-intro-rules">First to 11 · win by 2 · 1s and 2s · make it, take it</div></div>`;
}

/** Post-game: winner, score, both lines, streak, wins — and the crown when you earn it. Saves the game first. */
async function endScreen(ctx, m, o) {
  const my = m.box.find(r => r.team === ctx.myTeam) || {}, th = m.box.find(r => r.team !== ctx.myTeam) || {};
  const myScore = m.score[ctx.myTeam], oppScore = m.score[1 - ctx.myTeam], won = ctx.won;
  const el = document.createElement('div'); el.className = 'kotc-end'; ctx.root.appendChild(el);
  const line = (r, label) => `<tr><td>${esc(label)}</td><td><b>${r.kpts ?? 0}</b></td><td>${r.fgm}/${r.fga}</td><td>${r.tpm}/${r.tpa}</td><td>${r.reb}</td><td>${r.stl}</td><td>${r.blk}</td><td>${r.tov}</td></tr>`;
  const render = (saved) => {
    const rec = saved?.record, crowned = !!saved?.crowned;
    const streak = rec ? (o.mode === 'cpu' ? rec.cpu_streak : rec.online_streak) : null, totalWins = rec ? rec.cpu_wins + rec.online_wins : null;
    el.innerHTML = `<div class="kotc-end-card ${won ? 'won' : 'lost'} ${crowned ? 'crowned' : ''}">
      ${crowned ? `<div class="kotc-crowning">${crownSvg(120)}<h1>KING OF THE COURT</h1><p>${CROWN_STREAK} straight wins — the court is yours.</p></div>` : `<h1>${won ? `${esc(o.meName || displayName(o.me))} wins!` : `${esc(o.oppName || displayName(o.opp))} wins`}</h1>`}
      <div class="kotc-final">${myScore} <span>–</span> ${oppScore}${m.forfeit ? ' <small class="muted">(forfeit)</small>' : ''}</div>
      <table class="tbl kotc-box"><thead><tr><th></th><th>PTS</th><th>FG</th><th>2PT*</th><th>REB</th><th>STL</th><th>BLK</th><th>TO</th></tr></thead><tbody>
        ${line(my, o.meName || displayName(o.me))}${line(th, o.oppName || displayName(o.opp))}</tbody></table>
      <p class="muted" style="font-size:12px;margin:4px 0 12px">*2-point shots = from beyond the arc.</p>
      <div class="kotc-stats small">
        <div><span>${streak ?? '—'}</span><small>${o.mode === 'cpu' ? 'CPU' : 'Online'} win streak</small></div>
        <div><span>${totalWins ?? '—'}</span><small>Total KOTC wins</small></div>
        <div><span>${rec ? (rec.is_king ? '👑 King' : 'Challenger') : '—'}</span><small>Title</small></div>
      </div>
      <p class="muted" style="font-size:13px;margin:10px 0 0">${saved?.error ? `⚠️ Not saved: ${esc(saved.error)}` : saved ? `Saved to ${esc(saved.where)}.` : 'Saving…'}</p>
      <div class="kotc-end-btns">${o.buttons.map(([k, label]) => `<button class="btn ${k === o.buttons[0][0] ? 'primary' : ''}" data-k="${k}">${esc(label)}</button>`).join('')}</div>
    </div>`;
    $$('[data-k]', el).forEach(b => b.onclick = () => o.buttons.find(x => x[0] === b.dataset.k)?.[2]());
  };
  render(null);
  if (o.noSave) { render({ where: 'nowhere (spectating)' }); return; }
  try {
    const res = await saveGame({ ...o.save, match_key: o.matchKey || `${o.save.mode}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      won, my_score: myScore, opp_score: oppScore, pts: my.kpts | 0, forfeit: !!m.forfeit, duration_s: Math.max(20, m.duration | 0) });
    render(res);
  } catch (e) { render({ error: e.message }); }
}

// ---------------- online ----------------
export async function renderKotcOnline(app) {
  if (!isConfigured()) { app.innerHTML = `<div class="screen">${topbar('King of the Court — Online')}<div class="panel empty"><h2>Online isn't switched on</h2></div></div>`; bindNav(app); return; }
  const official = await loadOfficialPlayers();
  let myId = defaultPlayerId(official);
  const myOptions = [...getPlayers(), ...official.filter(o => !getPlayers().some(p => p.id === o.id))];
  const rec = await loadRecord();
  let queue = null, alive = true;
  const draw = () => {
    app.innerHTML = `<div class="screen kotc">${topbar('King of the Court — Online', '<button class="btn small" data-nav="#/kotc">King of the Court</button>')}
      <div class="panel">
        <div class="form-grid">
          <div class="field"><label for="kme">You play as</label><select class="input" id="kme">${myOptions.map(p => `<option value="${esc(p.id)}" ${p.id === myId ? 'selected' : ''}>${esc(displayName(p))} · ${ovr(p)} OVR</option>`).join('')}</select></div>
          <div class="field"><label for="knm">Name</label><input class="input" id="knm" maxlength="20" value="${esc(prefs().name || myName())}"></div>
        </div>
        <p class="muted" style="font-size:13px;margin:8px 0 0">Online record ${recLine(rec, 'online')} · streak ${rec.online_streak} · best ${rec.online_best_streak}${signedIn() ? '' : ' · ⚠️ guest: wins only save in this browser'}</p>
      </div>
      <div class="two-col" style="margin-top:16px">
        <div class="panel"><h2>Find an Opponent</h2><p class="muted" style="margin-top:-6px">Join the queue — you'll be matched with the next player looking for a game.</p>
          <div id="kq"><button class="btn primary" id="kfind">Find an opponent</button></div></div>
        <div class="panel"><h2>Run a Court with Friends</h2><p class="muted" style="margin-top:-6px">Private room for up to 8. Winner stays on, everyone else waits their turn.</p>
          <button class="btn primary" id="kcreate">Create a private court</button>
          <div style="display:flex;gap:8px;margin-top:12px"><input class="input" id="kcode" maxlength="6" placeholder="Room code" style="text-transform:uppercase;max-width:160px"><button class="btn" id="kjoin">Join</button></div></div>
      </div></div>`;
    bindNav(app);
    $('#kme', app).onchange = (e) => { myId = e.target.value; jset(PREF, { ...prefs(), playerId: myId }); };
    const setName = () => { const n = $('#knm', app).value.trim(); if (!n) { toast('Type a name first'); return false; } jset(PREF, { ...prefs(), name: n, playerId: myId }); return true; };
    $('#kcreate', app).onclick = () => { if (!setName()) return; goRoom(newCode(), true); };
    $('#kjoin', app).onclick = () => { if (!setName()) return; const c = cleanCode($('#kcode', app).value); if (c.length < 4) return toast('Type the room code'); goRoom(c, false); };
    $('#kfind', app).onclick = () => { if (!setName()) return; startQueue(); };
  };
  const goRoom = (code, host) => {
    sessionStorage.setItem('grade2k.roomIntent', JSON.stringify({ host, mode: '1v1', kotc: true }));
    location.hash = `#/room/${code}`;
  };
  // matchmaking: a presence channel; the two players waiting longest are paired, the first one hosts
  const startQueue = async () => {
    const box = $('#kq', app);
    box.innerHTML = '<p class="muted" style="margin:0">Joining the queue…</p>';
    try {
      const c = await getClient(), cid = clientId();
      const ch = c.channel('g2k-kotc-queue', { config: { broadcast: { self: false }, presence: { key: cid } } });
      queue = { ch, c, done: false };
      const meta = { name: prefs().name || myName(), userId: getSyncUser()?.id || null, joinedAt: Date.now(), w: rec.online_wins, l: rec.online_losses, streak: rec.online_streak };
      const list = () => Object.entries(ch.presenceState()).map(([k, v]) => ({ cid: k, ...(v[v.length - 1] || {}) })).sort((a, b) => a.joinedAt - b.joinedAt || (a.cid < b.cid ? -1 : 1));
      const show = () => {
        if (!alive || queue?.done) return;
        const ms = list();
        box.innerHTML = `<p style="margin:0 0 8px"><b>Searching…</b> <span class="muted">${ms.length} in the queue</span></p>
          ${ms.map(x => `<div class="lobby-player ${x.cid === cid ? 'me' : ''}"><div style="flex:1"><b>${esc(x.name)}</b><div class="muted" style="font-size:12px">Online ${x.w}-${x.l} · streak ${x.streak}</div></div></div>`).join('')}
          <button class="btn small" id="kleave" style="margin-top:8px">Leave the queue</button>`;
        $('#kleave', app).onclick = stopQueue;
        if (ms.length >= 2 && ms[0].cid === cid) {
          const code = newCode(); queue.done = true;
          ch.send({ type: 'broadcast', event: 'match', payload: { a: cid, b: ms[1].cid, code } });
          setTimeout(() => { stopQueue(); goRoom(code, true); }, 300);
        }
      };
      ch.on('presence', { event: 'sync' }, show);
      ch.on('broadcast', { event: 'match' }, ({ payload }) => {
        if (payload.b !== cid || queue?.done) return;
        queue.done = true; stopQueue();
        setTimeout(() => goRoom(payload.code, false), 900);   // let the host create the room first
      });
      await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('Could not reach the online server')), 12000); ch.subscribe(s => { if (s === 'SUBSCRIBED') { clearTimeout(t); res(); } else if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') { clearTimeout(t); rej(new Error('Matchmaking is not available right now')); } }); });
      await ch.track(meta);
    } catch (e) { box.innerHTML = `<p class="muted">${esc(e.message)}</p><button class="btn" id="kfind">Try again</button>`; $('#kfind', app).onclick = startQueue; }
  };
  const stopQueue = async () => {
    const q = queue; queue = null; if (!q) return;
    try { await q.ch.untrack(); } catch {} try { await q.c.removeChannel(q.ch); } catch {}
    if (alive && !q.done) draw();
  };
  draw();
  return () => { alive = false; stopQueue(); };
}

/** Online King of the Court game: called by Play Online's match screen when the room is a KOTC court. */
export function kotcOnlineOpts(room, g, mySlot) {
  const me = g.roster[mySlot], them = g.roster.find(r => r.slot !== mySlot) || g.roster[1 - mySlot];
  const controller = {};
  const runsGame = g.simHost ? g.simHost === room.cid : room.isHost();
  let watchT = null, offWatch = null, recordedLeft = false, ended = false, exitFn = null;
  // the other player's tab closed / lost connection mid-game: give it a few seconds, then it's a forfeit
  offWatch = room.on('members', () => {
    const here = room.members().some(x => x.cid === them.cid);
    if (here) { clearTimeout(watchT); watchT = null; return; }
    if (!watchT) watchT = setTimeout(() => {
      if (ended || room.members().some(x => x.cid === them.cid)) return;
      toast(`${them.name} disconnected — you win by forfeit`);
      if (runsGame) controller.forfeit?.(me.team);            // ends the game normally (post-game screen + save)
      else { forfeitWin(); reportResult(me, them); setTimeout(() => (exitFn || ((to) => { location.hash = to; }))(`#/room/${room.code}`), 1500); }
    }, 6000);
  });
  const forfeitWin = () => {
    if (recordedLeft || ended) return; recordedLeft = true;
    saveGame({ mode: 'online', opponent_id: them.userId || them.playerId, opponent_name: them.name, player_id: me.playerId, match_key: g.matchKey,
      won: true, my_score: 0, opp_score: 0, pts: 0, forfeit: true, duration_s: 20 }).then(() => toast('Win by forfeit saved')).catch(() => {});
  };
  // tell the room who won so the line rotates (the room host applies it)
  const reportResult = (win, lose) => {
    const r = { matchKey: g.matchKey, winner: win.cid, winnerName: win.name, loser: lose.cid };
    room.send('lobby', { kotcResult: r });
    if (room.isHost()) import('./onlineplay.js').then(m => m.applyCourtResult(room, r));
  };
  return {
    controller,
    config: { ...g.config, to: 11, kotc: true },
    teamNames: g.roster.map(r => r.name),
    introHtml: matchupHtml(me.build, them.build, { left: me.name, right: them.name }),
    onHostLeft: () => { if (g.simHost && g.simHost !== them.cid) return; forfeitWin(); },
    onEnd: (m, ctx) => {
      ended = true; exitFn = ctx.exit; clearTimeout(watchT); offWatch?.();
      // whoever ran the game reports the result: winner stays on, the loser goes to the back of the line
      if (runsGame) reportResult(g.roster.find(r => r.team === m.winner), g.roster.find(r => r.team !== m.winner));
      endScreen(ctx, m, {
        mode: 'online', me: me.build, opp: them.build, meName: me.name, oppName: them.name, matchKey: g.matchKey,
        save: { mode: 'online', opponent_id: them.userId || them.playerId, opponent_name: them.name, player_id: me.playerId },
        buttons: [
          ['rematch', 'Back to the court (rematch / next up)', () => ctx.exit(`#/room/${room.code}`)],
          ['menu', 'Leave', async () => { await room.leave(); ctx.exit('#/kotc'); }],
        ],
      });
      return true;
    },
  };
}

// ---------------- records ----------------
export async function renderKotcRecords(app) {
  app.innerHTML = `<div class="screen kotc">${topbar('My King of the Court Records', '<button class="btn small" data-nav="#/kotc">King of the Court</button>')}<div class="panel"><p class="muted" style="margin:0">Loading…</p></div></div>`;
  bindNav(app);
  const [r, official, games] = await Promise.all([loadRecord(), loadOfficialPlayers(), signedIn() ? kotcMyGames(25) : Promise.resolve([])]);
  const cpuGames = r.cpu_wins + r.cpu_losses, onGames = r.online_wins + r.online_losses;
  app.querySelector('.screen').innerHTML = `${topbar('My King of the Court Records', '<button class="btn small" data-nav="#/kotc">King of the Court</button>')}
    <div class="panel kotc-title-card">${crownSvg(52)}<div><h2 style="margin:0">${r.is_king ? '👑 King of the Court' : 'Challenger'}</h2><div class="muted">${r.crowned ? `Crowned ${r.crowned} time${r.crowned === 1 ? '' : 's'}` : `Win ${CROWN_STREAK} CPU games in a row to be crowned`}</div></div></div>
    <div class="two-col" style="margin-top:14px">
      <div class="panel"><h2>Vs CPU</h2><div class="kotc-stats small">
        <div><span>${recLine(r, 'cpu')}</span><small>Record</small></div><div><span>${r.cpu_streak}</span><small>Current streak</small></div><div><span>${r.cpu_best_streak}</span><small>Longest streak</small></div></div>
        <p class="muted" style="font-size:13px">Win %: ${cpuGames ? Math.round(100 * r.cpu_wins / cpuGames) : 0}%</p></div>
      <div class="panel"><h2>Online</h2><div class="kotc-stats small">
        <div><span>${recLine(r, 'online')}</span><small>Record</small></div><div><span>${r.online_streak}</span><small>Current streak</small></div><div><span>${r.online_best_streak}</span><small>Longest streak</small></div></div>
        <p class="muted" style="font-size:13px">Win %: ${onGames ? Math.round(100 * r.online_wins / onGames) : 0}%</p></div>
    </div>
    <div class="panel" style="margin-top:14px"><h2>Career</h2><div class="kotc-stats small">
      <div><span>${r.games}</span><small>Games played</small></div><div><span>${r.points}</span><small>Total points</small></div><div><span>${r.cpu_wins + r.online_wins}-${r.cpu_losses + r.online_losses}</span><small>Career record</small></div><div><span>${r.defeated.length}/${official.length}</span><small>Official players beaten</small></div></div>
      <div class="kotc-defeated">${official.map(p => `<span class="pill ${r.defeated.includes(p.id) ? 'beaten' : 'soon'}">${r.defeated.includes(p.id) ? '✓' : '·'} ${esc(displayName(p))}</span>`).join('')}</div></div>
    ${games.length ? `<div class="panel" style="margin-top:14px"><h2>Recent games</h2><table class="tbl"><thead><tr><th>When</th><th>Mode</th><th>Opponent</th><th>Result</th><th>PTS</th></tr></thead><tbody>
      ${games.map(g => `<tr><td>${new Date(g.created_at).toLocaleString()}</td><td>${g.mode === 'cpu' ? `CPU · ${esc(TIER_NAME[g.difficulty] || '')}` : 'Online'}</td><td>${esc(g.opponent_name || '')}</td><td><b style="color:${g.won ? '#4ade80' : '#f87171'}">${g.won ? 'W' : 'L'}</b> ${g.my_score}-${g.opp_score}${g.forfeit ? ' (forfeit)' : ''}</td><td>${g.pts}</td></tr>`).join('')}</tbody></table></div>` : ''}
    ${r.source === 'local' ? '<p class="muted" style="font-size:12px">Guest record — only in this browser. Sign in to save King of the Court to your account.</p>' : r.source === 'error' ? '<p class="muted">Couldn\'t load your record right now.</p>' : ''}`;
  bindNav(app);
}

// ---------------- leaderboard ----------------
export async function renderKotcLeaderboard(app) {
  let by = 'online';
  const draw = async () => {
    app.innerHTML = `<div class="screen kotc">${topbar('King of the Court Leaderboard', '<button class="btn small" data-nav="#/kotc">King of the Court</button>')}
      <div class="seg" id="kby" style="margin-bottom:12px">${[['online', 'Online wins'], ['streak', 'Best CPU streak'], ['crowns', 'Crowns']].map(([k, l]) => `<button type="button" data-b="${k}" class="${k === by ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="panel" id="klb"><p class="muted" style="margin:0">Loading…</p></div></div>`;
    bindNav(app);
    $$('#kby [data-b]', app).forEach(b => b.onclick = () => { by = b.dataset.b; draw(); });
    if (!isConfigured()) { $('#klb', app).innerHTML = '<p class="muted" style="margin:0">Online isn\'t switched on.</p>'; return; }
    let rows;
    try { rows = await kotcLeaderboard(by); } catch (e) { $('#klb', app).innerHTML = `<p class="muted" style="margin:0">${esc(e.message)}</p>`; return; }
    if (rows === null) { $('#klb', app).innerHTML = '<p class="muted" style="margin:0">The leaderboard isn\'t switched on yet — the game owner needs to run supabase/kotc.sql.</p>'; return; }
    const me = getSyncUser()?.id;
    $('#klb', app).innerHTML = rows.length ? `<table class="tbl"><thead><tr><th>#</th><th>Player</th><th>Online</th><th>Online streak (best)</th><th>CPU</th><th>Best CPU streak</th><th>Crowns</th><th>Games</th></tr></thead><tbody>
      ${rows.map((r, i) => `<tr class="${r.user_id === me ? 'mine' : ''}"><td>${i + 1}</td><td>${r.is_king ? '👑 ' : ''}${esc(r.display_name)}</td><td>${r.online_wins}-${r.online_losses}</td><td>${r.online_streak} (${r.online_best_streak})</td><td>${r.cpu_wins}-${r.cpu_losses}</td><td>${r.cpu_best_streak}</td><td>${r.crowned}</td><td>${r.games}</td></tr>`).join('')}</tbody></table>`
      : '<p class="muted" style="margin:0">No King of the Court games yet — be the first.</p>';
  };
  draw();
}
