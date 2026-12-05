// Play Online: pick a mode, create a private match or join with a room code, then the lobby
// (teams, ready buttons, host settings, CPU fill) and the game itself.
//   #/online          — online menu
//   #/room/<CODE>     — lobby
//   #/online/play     — the match (host runs it, everyone else sends controls / draws)
import { topbar, bindNav, esc, $, toast, ovrColor } from './common.js';
import { getPlayers, getPlayer, getMyPlayerId, getProfile, getProg, displayName, playerLevel } from '../store.js';
import { activeForm, activePackages, cpuPackages } from '../data/levels.js';
import { calcOverall } from '../data/attributes.js';
import { isConfigured, getMode, joinOnlineMatch, recordOnlineMatch, officialRatingsFor } from '../cloud/cloud.js';
import { loadOfficialPlayers, getOfficialPlayer } from '../cloud/official.js';
import { OWNER_USER_ID } from '../cloud/config.js';
const playable = (id) => getPlayer(id) || getOfficialPlayer(id);
import { getSyncUser, flushNow } from '../cloud/sync.js';
import { MODES, newCode, cleanCode, joinRoom, currentRoom, clientId } from '../net/room.js';
import { mountLobbyChat } from './chat.js';

const PREF = 'grade2k.online.v1';
const prefs = () => { try { return JSON.parse(localStorage.getItem(PREF)) || {}; } catch { return {}; } };
const savePrefs = (p) => { try { localStorage.setItem(PREF, JSON.stringify({ ...prefs(), ...p })); } catch {} };

/** What I bring into a game: my player's build (no photo) + this player's own form and packages. */
function myBuild(playerId) {
  const p = playable(playerId);
  if (!p) return null;
  const { photo, ...rest } = p;
  const g = getProg(p.id);
  return { ...rest, form: activeForm(g), pkgs: activePackages(g, p.attributes) };
}
const myName = () => (getProfile().displayName || '').trim() || prefs().name || '';

/** Make sure this browser has a lobby name and a player to bring (yours, or an official one). Returns false if none. */
export async function prepareOnline() {
  const pr = prefs();
  if (!myName()) savePrefs({ name: (getSyncUser()?.email || 'Player').split('@')[0].slice(0, 20) });
  if (pr.playerId && playable(pr.playerId)) return true;
  const mine = getMyPlayerId() && getPlayer(getMyPlayerId()) ? getMyPlayerId() : getPlayers()[0]?.id;
  if (mine) { savePrefs({ playerId: mine }); return true; }
  const off = await loadOfficialPlayers();
  if (off[0]) { savePrefs({ playerId: off[0].id }); return true; }
  return false;
}
/** Host a new room (or reuse the one I'm hosting) for `mode` and go to its lobby. Returns the room code. */
export async function hostRoomFor(mode) {
  const room = currentRoom();
  if (room && room.isHost()) {
    if (room.me().cfg?.mode !== mode) await room.setMe({ cfg: { ...room.me().cfg, mode } });
    if (location.hash !== `#/room/${room.code}`) location.hash = `#/room/${room.code}`;
    return room.code;
  }
  if (room) await room.leave();
  const code = newCode();
  sessionStorage.setItem('grade2k.roomIntent', JSON.stringify({ host: true, mode }));
  location.hash = `#/room/${code}`;
  return code;
}

// ---------------- online menu ----------------
export function renderOnlineMenu(app) {
  if (!isConfigured()) {
    app.innerHTML = `<div class="screen">${topbar('Play Online')}<div class="panel empty"><h2>Online isn't switched on</h2><p class="muted">This copy of the game isn't connected to the online server.</p></div></div>`;
    bindNav(app); return;
  }
  const players = getPlayers();
  const pr = prefs();
  let mode = pr.mode || '1v1';
  const localIds = new Set(players.map(p => p.id));
  let official = [];
  let pid = pr.playerId && playable(pr.playerId) ? pr.playerId : (getMyPlayerId() || players[0]?.id);
  const signedIn = getMode() === 'cloud' && !!getSyncUser();
  const draw = () => {
    app.innerHTML = `
    <div class="screen">
      ${topbar('Play Online')}
      <div class="panel">
        <h2>1 · Mode</h2>
        <div class="mode-grid">${Object.keys(MODES).map(m => `<button class="mode-card ${m === mode ? 'on' : ''}" data-m="${m}"><b>${m}</b><small>${m === '5v5' ? 'Full court · 4 quarters · fouls' : `Half court · make it take it`}</small></button>`).join('')}</div>
        <h2 style="margin-top:18px">2 · Your player</h2>
        ${players.length || official.length ? `<select class="input" id="pl" style="max-width:420px">${players.map(p => `<option value="${esc(p.id)}" ${p.id === pid ? 'selected' : ''}>${esc(displayName(p))} · ${calcOverall(p.attributes, p.position)} OVR · Lv ${levelOf(p.id)}</option>`).join('')}
          ${official.length ? `<optgroup label="⭐ Official players (play as, can't edit)">${official.map(p => `<option value="${esc(p.id)}" ${p.id === pid ? 'selected' : ''}>${esc(displayName(p))} · ${calcOverall(p.attributes, p.position)} OVR</option>`).join('')}</optgroup>` : ''}</select>`
          : '<p class="muted">Loading the ⭐ official players…</p>'}
        <div class="field" style="margin-top:12px;max-width:420px"><label for="nm">Name in the lobby</label><input class="input" id="nm" maxlength="20" value="${esc(myName())}" placeholder="Your name"></div>
        <p class="muted" style="font-size:13px;margin:6px 0 0">${signedIn ? '✅ Signed in — your stats, wins and losses save to your account.' : '⚠️ Playing as a guest — you can play, but stats only save when you\'re signed in.'}</p>
      </div>
      <div class="two-col" style="margin-top:18px">
        <div class="panel">
          <h2>Create Private Match</h2>
          <p class="muted" style="margin-top:-6px">You host: you get a room code to send to your friends. Empty spots can be filled with CPUs.</p>
          <button class="btn primary" id="create" ${players.length || official.length ? '' : 'disabled'}>Create ${mode} room</button>
        </div>
        <div class="panel">
          <h2>Join With Room Code</h2>
          <div style="display:flex;gap:8px"><input class="input" id="code" maxlength="6" placeholder="e.g. K7Q2M" style="text-transform:uppercase;max-width:180px"><button class="btn primary" id="join" ${players.length || official.length ? '' : 'disabled'}>Join</button></div>
        </div>
      </div>
      <div class="panel" style="margin-top:18px">
        <h2>Practice vs CPU (offline)</h2>
        <p class="muted" style="margin-top:-6px">Same modes and rules, with CPU teammates and opponents — no internet needed.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">${Object.keys(MODES).map(m => `<button class="btn" data-local="${m}" ${players.length || official.length ? '' : 'disabled'}>${m} vs CPU</button>`).join('')}</div>
      </div>
    </div>`;
    bindNav(app);
    app.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { mode = b.dataset.m; savePrefs({ mode }); draw(); });
    $('#pl', app)?.addEventListener('change', (e) => { pid = e.target.value; savePrefs({ playerId: pid }); });
    const name = () => { const n = $('#nm', app).value.trim(); if (!n) { toast('Type a name first'); return null; } savePrefs({ name: n, playerId: pid }); return n; };
    $('#create', app).onclick = () => { if (!name()) return; sessionStorage.setItem('grade2k.roomIntent', JSON.stringify({ host: true, mode })); location.hash = `#/room/${newCode()}`; };
    $('#join', app).onclick = () => { if (!name()) return; const c = cleanCode($('#code', app).value); if (c.length < 4) { toast('Type the room code'); return; } sessionStorage.setItem('grade2k.roomIntent', JSON.stringify({ host: false })); location.hash = `#/room/${c}`; };
    app.querySelectorAll('[data-local]').forEach(b => b.onclick = () => { if (!name()) return; startLocal(b.dataset.local, pid); });
  };
  draw();
  // the owner's players: anyone can play as them (not edit them)
  loadOfficialPlayers().then(list => {
    official = list.filter(p => !localIds.has(p.id));
    if (!pid && official[0]) pid = official[0].id;
    if (official.length && location.hash === '#/online') draw();
  });
}
const levelOf = (id) => playerLevel(id);

// ---------------- local practice vs CPU ----------------
let localGame = null;
async function startLocal(mode, pid) {
  const n = MODES[mode];
  const { makeCpuPlayer } = await import('../game/game.js');
  const build = myBuild(pid);
  const roster = [];
  for (let t = 0; t < 2; t++) for (let i = 0; i < n; i++) {
    const slot = roster.length;
    if (t === 0 && i === 0) roster.push({ slot, team: 0, kind: 'human', cid: clientId(), name: myName() || displayName(build), userId: getSyncUser()?.id || null, playerId: pid, build });
    else roster.push(cpuRow(slot, t, 'pro', makeCpuPlayer));
  }
  localGame = { mode, roster, mySlot: 0, role: 'local', config: { to: 11, quarterLen: 150, diff: 'pro' }, matchKey: `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}` };
  location.hash = '#/online/play';
}
function cpuRow(slot, team, diff, makeCpuPlayer) {
  const b = makeCpuPlayer(diff);
  b.id = `cpu${slot}`; b.name = `CPU ${slot + 1}`;
  b.pkgs = cpuPackages(b.attributes, { rookie: 6, pro: 18, allstar: 30, hof: 50 }[diff] ?? 18);
  return { slot, team, kind: 'cpu', name: `CPU (${diff})`, build: b };
}

// ---------------- lobby ----------------
export async function renderLobby(app, m) {
  const code = cleanCode(m[1]);
  if (!isConfigured()) { location.hash = '#/online'; return; }
  const pr = prefs();
  const pid = pr.playerId && playable(pr.playerId) ? pr.playerId : (getMyPlayerId() || getPlayers()[0]?.id);
  if (!pid || !myName()) { toast('Pick a player and a name first'); location.hash = '#/online'; return; }
  let intent = {};
  try { intent = JSON.parse(sessionStorage.getItem('grade2k.roomIntent')) || {}; } catch {}
  app.innerHTML = `<div class="screen">${topbar(`Room ${code}`)}<div class="panel"><p class="muted" style="margin:0">Connecting…</p></div></div>`;
  bindNav(app);

  let room;
  const existing = currentRoom();
  try {
    if (existing && existing.code === code) room = existing;
    else {
      room = await joinRoom(code, { name: myName(), userId: getSyncUser()?.id || null, team: 0, ready: false, host: !!intent.host,
        playerId: pid, build: myBuild(pid), cfg: intent.host ? (intent.kotc ? { mode: '1v1', to: 11, quarterLen: 150, diff: 'pro', cpuFill: false, kotc: true, line: [], king: null, kingStreak: 0 }
          : { mode: intent.mode || '1v1', to: 11, quarterLen: 150, diff: 'pro', cpuFill: true }) : null });
      sessionStorage.removeItem('grade2k.roomIntent');
    }
  } catch (e) {
    app.innerHTML = `<div class="screen">${topbar(`Room ${code}`)}<div class="panel empty"><h2>Couldn't join</h2><p class="muted">${esc(e.message)}</p><button class="btn" data-nav="#/online">Back</button></div></div>`;
    bindNav(app); return;
  }
  // first time in: join the emptier team
  if (!existing) {
    await new Promise(r => setTimeout(r, 600));
    if (!room.isHost()) {
      // wait a moment for the host to show up, then make sure there's room for me
      for (let i = 0; i < 8 && !room.host(); i++) await new Promise(r => setTimeout(r, 300));
      const host = room.host(), others = room.members().filter(x => x.cid !== room.cid);
      const n = MODES[host?.cfg?.mode] || 1, kotcRoom = !!host?.cfg?.kotc;
      const why = !host ? 'The host left — this match is closed.'
        : host.playing && !kotcRoom ? 'That game already started. Ask your friend to invite you again after it ends.'
        : others.length >= (kotcRoom ? 8 : n * 2) ? (kotcRoom ? 'That court is full (8 players).' : `That ${host.cfg?.mode || ''} match is full.`) : null;
      if (why) {
        await room.leave();
        app.innerHTML = `<div class="screen">${topbar(`Room ${code}`)}<div class="panel empty"><h2>Can't join</h2><p class="muted">${esc(why)}</p><button class="btn" data-nav="#/online">Back</button> <button class="btn" data-nav="#/friends">Friends</button></div></div>`;
        bindNav(app); return;
      }
    }
    const ms = room.members().filter(x => x.cid !== room.cid);
    const t0 = ms.filter(x => x.team === 0).length, t1 = ms.filter(x => x.team === 1).length;
    if (!room.isHost()) await room.setMe({ team: t0 <= t1 ? 0 : 1 });
  } else await room.setMe({ ready: false, playing: false, build: myBuild(room.me().playerId), playerId: room.me().playerId });

  const cfgOf = () => room.host()?.cfg || { mode: '1v1', to: 11, quarterLen: 150, diff: 'pro', cpuFill: true };
  let alive = true;
  const link = `${location.origin}${location.pathname}#/room/${code}`;

  let offChat = null, typed = null;
  const draw = () => {
    if (!alive) return;
    if (cfgOf().kotc) return drawCourt();
    const ms = room.members(), cfg = cfgOf(), n = MODES[cfg.mode] || 1, host = room.host(), iAmHost = room.isHost();
    const team = (t) => ms.filter(x => x.team === t);
    const humansReady = ms.length > 0 && ms.every(x => x.ready || x.host);
    const tooMany = [0, 1].some(t => team(t).length > n);
    const empty = 2 * n - ms.length;
    const canStart = iAmHost && humansReady && !tooMany && (empty === 0 || cfg.cpuFill);
    const card = (x) => {
      const b = x.build || {}, ovr = b.attributes ? calcOverall(b.attributes, b.position) : '?';
      return `<div class="lobby-player ${x.cid === room.cid ? 'me' : ''}"><div class="sw" style="background:${esc(b.appearance?.skin || '#c68642')}"></div>
        <div style="flex:1;min-width:0"><b>${esc(x.name || 'Player')}</b>${x.host ? ' <span class="pill" style="background:var(--accent);color:#160800">HOST</span>' : ''}
        <div class="muted" style="font-size:12px">${esc(displayName(b))} · ${esc(b.position || '')} · <span style="color:${ovrColor(ovr)}">${ovr} OVR</span>${x.userId ? '' : ' · guest'}</div></div>
        <span class="pill ${x.ready || x.host ? '' : 'soon'}" style="${x.ready || x.host ? 'background:#16a34a;color:#fff' : ''}">${x.host ? 'Host' : x.ready ? 'Ready' : 'Not ready'}</span></div>`;
    };
    const col = (t) => `<div class="panel lobby-team"><h2 style="color:${t ? '#f87171' : '#60a5fa'}">Team ${t + 1} <span class="muted" style="font-size:14px">${team(t).length}/${n}</span></h2>
      ${team(t).map(card).join('')}${Array.from({ length: Math.max(0, n - team(t).length) }, () => `<div class="lobby-player empty">${cfg.cpuFill ? '🤖 CPU will fill this spot' : 'Open spot'}</div>`).join('')}</div>`;
    app.innerHTML = `
    <div class="screen">
      ${topbar(`Room ${code}`, `${getSyncUser() ? '<button class="btn small primary" id="invite">+ Invite friends</button> ' : ''}<button class="btn small" id="leave">Leave room</button>`)}
      <div class="panel">
        <div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap">
          <div><div class="muted" style="font-size:12px">ROOM CODE</div><div class="room-code">${code}</div></div>
          <div style="flex:1;min-width:240px"><div class="muted" style="font-size:12px">INVITE LINK — send it to your friends</div>
            <div style="display:flex;gap:6px"><input class="input" id="link" readonly value="${esc(link)}"><button class="btn small" id="copy">Copy</button></div></div>
          <div><div class="muted" style="font-size:12px">MODE</div><b style="font-size:22px">${esc(cfg.mode)}</b> <span class="muted">${cfg.mode === '5v5' ? `full court · ${Math.round(cfg.quarterLen / 60 * 10) / 10}-min quarters` : `half court · to ${cfg.to}`}</span></div>
        </div>
      </div>
      <div class="two-col" style="margin-top:18px">${col(0)}${col(1)}</div>
      <div class="panel lobby-chat" id="chat" style="margin-top:18px"></div>
      <div class="panel" style="margin-top:18px">
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
          <button class="btn" id="switch">Switch team</button>
          ${iAmHost ? '' : `<button class="btn ${room.me().ready ? '' : 'primary'}" id="ready">${room.me().ready ? 'Not ready' : 'Ready'}</button>`}
          ${iAmHost ? `
            <span class="muted">Mode</span><select class="input" id="mode" style="width:auto">${Object.keys(MODES).map(x => `<option ${x === cfg.mode ? 'selected' : ''}>${x}</option>`).join('')}</select>
            ${cfg.mode === '5v5' ? `<span class="muted">Quarters</span><select class="input" id="ql" style="width:auto">${[60, 120, 150, 180, 300].map(x => `<option value="${x}" ${x === cfg.quarterLen ? 'selected' : ''}>${x / 60} min</option>`).join('')}</select>`
              : `<span class="muted">Game to</span><select class="input" id="to" style="width:auto">${[11, 15, 21].map(x => `<option ${x === cfg.to ? 'selected' : ''}>${x}</option>`).join('')}</select>`}
            <span class="muted">CPU</span><select class="input" id="diff" style="width:auto">${['rookie', 'pro', 'allstar', 'hof'].map(x => `<option value="${x}" ${x === cfg.diff ? 'selected' : ''}>${{ rookie: 'Rookie', pro: 'Pro', allstar: 'All-Star', hof: 'Hall of Fame' }[x]}</option>`).join('')}</select>
            <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="fill" ${cfg.cpuFill ? 'checked' : ''}> Fill empty spots with CPUs</label>
            <button class="btn primary" id="start" ${canStart ? '' : 'disabled'}>Start game</button>` : `<span class="muted">Waiting for ${esc(host?.name || 'the host')} to start…</span>`}
        </div>
        <p class="muted" style="font-size:12px;margin:10px 0 0" id="lobby-note">${tooMany ? `⚠️ Too many players on one team for ${cfg.mode} — someone switch teams.` : !humansReady ? 'Waiting for everyone to press Ready.' : empty > 0 && !cfg.cpuFill ? `Waiting for ${empty} more player${empty === 1 ? '' : 's'} (or turn on CPU fill).` : 'Everyone\'s ready.'}</p>
      </div>
    </div>`;
    bindNav(app);
    $('#copy', app).onclick = () => { navigator.clipboard?.writeText(link).then(() => toast('Invite link copied'), () => { $('#link', app).select(); toast('Press Cmd+C to copy'); }); };
    $('#leave', app).onclick = async () => { await room.leave(); location.hash = '#/online'; };
    $('#invite', app)?.addEventListener('click', () => import('./social.js').then(m => m.inviteFriendsModal(code, cfgOf().mode)));
    $('#switch', app).onclick = () => room.setMe({ team: room.me().team ? 0 : 1, ready: false });
    $('#ready', app)?.addEventListener('click', () => room.setMe({ ready: !room.me().ready }));
    const setCfg = (patch) => room.setMe({ cfg: { ...cfgOf(), ...patch } });
    $('#mode', app)?.addEventListener('change', e => setCfg({ mode: e.target.value }));
    $('#to', app)?.addEventListener('change', e => setCfg({ to: Number(e.target.value) }));
    $('#ql', app)?.addEventListener('change', e => setCfg({ quarterLen: Number(e.target.value) }));
    $('#diff', app)?.addEventListener('change', e => setCfg({ diff: e.target.value }));
    $('#fill', app)?.addEventListener('change', e => setCfg({ cpuFill: e.target.checked }));
    $('#start', app)?.addEventListener('click', () => hostStart(room));
    // chat keeps what you were typing when the lobby redraws
    const prev = typed; offChat?.(); offChat = mountLobbyChat($('#chat', app), room);
    const ci = $('#chat input', app); if (ci && prev) { ci.value = prev.v; if (prev.f) { ci.focus(); ci.setSelectionRange(ci.value.length, ci.value.length); } }
    ci?.addEventListener('input', () => { typed = { v: ci.value, f: true }; });
    ci?.addEventListener('blur', () => { if (typed) typed.f = false; });
    $('#chat form', app)?.addEventListener('submit', () => { typed = null; });
  };
  // King of the Court: winner stays on, the loser goes to the back of the line, everyone else waits their turn
  const courtOrder = () => { const ms = room.members(), cfg = cfgOf(); const line = (cfg.line || []).filter(c => ms.some(x => x.cid === c)); for (const x of ms) if (!line.includes(x.cid)) line.push(x.cid); if (cfg.king && line.includes(cfg.king)) { line.splice(line.indexOf(cfg.king), 1); line.unshift(cfg.king); } return line.map(c => ms.find(x => x.cid === c)); };
  const drawCourt = () => {
    const order = courtOrder(), cfg = cfgOf(), host = room.host(), iAmHost = room.isHost();
    const [a, b] = order, rest = order.slice(2);
    const ready = (x) => x && (x.ready || x.host);
    const canStart = iAmHost && order.length >= 2 && ready(a) && ready(b) && !cfg.live;
    const kingIsA = a && cfg.king === a.cid;
    const card = (x, tag) => { if (!x) return `<div class="lobby-player empty">Waiting for a challenger…</div>`; const bd = x.build || {}, o = bd.attributes ? calcOverall(bd.attributes, bd.position) : '?';
      return `<div class="lobby-player ${x.cid === room.cid ? 'me' : ''}"><div style="flex:1;min-width:0"><b>${tag ? tag + ' ' : ''}${esc(x.name || 'Player')}</b>${x.host ? ' <span class="pill" style="background:var(--accent);color:#160800">HOST</span>' : ''}
        <div class="muted" style="font-size:12px">${esc(displayName(bd))} · ${esc(bd.position || '')} · <span style="color:${ovrColor(o)}">${o} OVR</span>${x.userId ? '' : ' · guest'}</div></div>
        <span class="pill ${ready(x) ? '' : 'soon'}" style="${ready(x) ? 'background:#16a34a;color:#fff' : ''}">${x.host ? 'Host' : x.ready ? 'Ready' : 'Not ready'}</span></div>`; };
    app.innerHTML = `
    <div class="screen kotc">
      ${topbar(`👑 Court ${code}`, `${getSyncUser() ? '<button class="btn small primary" id="invite">+ Invite friends</button> ' : ''}<button class="btn small" id="leave">Leave court</button>`)}
      <div class="panel"><div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap">
        <div><div class="muted" style="font-size:12px">ROOM CODE</div><div class="room-code">${code}</div></div>
        <div style="flex:1;min-width:240px"><div class="muted" style="font-size:12px">INVITE LINK</div><div style="display:flex;gap:6px"><input class="input" id="link" readonly value="${esc(link)}"><button class="btn small" id="copy">Copy</button></div></div>
        <div><div class="muted" style="font-size:12px">KING OF THE COURT</div><b>1v1 · to 11 · win by 2 · 1s and 2s</b></div></div></div>
      ${cfg.live ? `<div class="panel" style="margin-top:14px"><b>🏀 Game on: ${esc(cfg.live.a)} vs ${esc(cfg.live.b)}</b> <span class="muted">— the winner stays on; you'll be called up when it's your turn.</span></div>` : ''}
      <div class="two-col" style="margin-top:14px">
        <div class="panel"><h2>${kingIsA ? '👑 The King' : 'On the court'}</h2>${card(a, kingIsA ? '👑' : '')}${kingIsA && cfg.kingStreak ? `<p class="muted" style="font-size:13px;margin:6px 0 0">${cfg.kingStreak} straight win${cfg.kingStreak === 1 ? '' : 's'} on this court</p>` : ''}</div>
        <div class="panel"><h2>Challenger — up next</h2>${card(b, '⚔️')}</div>
      </div>
      <div class="panel" style="margin-top:14px"><h2>The line <span class="muted" style="font-size:14px">${rest.length} waiting · up to 8 on a court</span></h2>${rest.length ? rest.map((x, i) => card(x, `${i + 1}.`)).join('') : '<p class="muted" style="margin:0">Nobody waiting — invite more friends.</p>'}</div>
      <div class="panel lobby-chat" id="chat" style="margin-top:14px"></div>
      <div class="panel" style="margin-top:14px"><div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
        ${iAmHost ? '' : `<button class="btn ${room.me().ready ? '' : 'primary'}" id="ready">${room.me().ready ? 'Not ready' : 'Ready'}</button>`}
        ${iAmHost ? `<button class="btn primary" id="start" ${canStart ? '' : 'disabled'}>Start: ${esc(a?.name || '—')} vs ${esc(b?.name || '—')}</button>` : `<span class="muted">The host starts each game.</span>`}
      </div><p class="muted" style="font-size:12px;margin:10px 0 0">${order.length < 2 ? 'Waiting for a second player.' : !(ready(a) && ready(b)) ? 'The two players up have to press Ready.' : 'Ready to go.'} Winner stays on; the loser goes to the back of the line.</p></div>
    </div>`;
    bindNav(app);
    $('#copy', app).onclick = () => { navigator.clipboard?.writeText(link).then(() => toast('Invite link copied'), () => { $('#link', app).select(); toast('Press Cmd+C to copy'); }); };
    $('#leave', app).onclick = async () => { await room.leave(); location.hash = '#/kotc'; };
    $('#invite', app)?.addEventListener('click', () => import('./social.js').then(m => m.inviteFriendsModal(code, 'King of the Court')));
    $('#ready', app)?.addEventListener('click', () => room.setMe({ ready: !room.me().ready }));
    $('#start', app)?.addEventListener('click', () => hostStart(room, [a, b]));
    offChat?.(); offChat = mountLobbyChat($('#chat', app), room);
  };
  const offResult = room.on('lobby', (msg) => { if (msg?.kotcResult && room.isHost()) applyCourtResult(room, msg.kotcResult); });
  const offMembers = room.on('members', draw);
  const offStart = room.on('start', (g) => {
    room.game = g;
    if (g.config?.kotc && !g.roster.some(r => r.cid === room.cid)) { draw(); return; }   // not your turn yet: wait in the line
    location.hash = '#/online/play';
  });
  const offLeft = room.on('left', (msg) => { if (msg.host && !room.isHost()) { toast('The host closed the room'); room.leave(); location.hash = '#/online'; } });
  // the host's tab closed or lost connection (no "left" message): give it a few seconds, then close the lobby
  let noHostT = null;
  const offHostWatch = room.on('members', () => {
    if (room.isHost() || room.host()) { clearTimeout(noHostT); noHostT = null; return; }
    if (!noHostT) noHostT = setTimeout(() => { if (alive && !room.host()) { toast('The host left — the lobby closed'); room.leave(); location.hash = '#/online'; } }, 5000);
  });
  draw();
  return () => { alive = false; clearTimeout(noHostT); offChat?.(); offResult(); offMembers(); offStart(); offLeft(); offHostWatch(); };
}

async function hostStart(room, pair = null) {
  const cfg = room.me().cfg, n = MODES[cfg.mode];
  if (cfg.kotc && pair) return hostStartCourt(room, cfg, pair);
  const { makeCpuPlayer } = await import('../game/game.js');
  const ms = room.members();
  // nobody brings their own ratings online: everyone plays with the official ratings saved on the server
  // (players that aren't saved there — guests — play at 60 across the board)
  const humanIds = ms.map(x => x.playerId).filter(Boolean);
  const official = await officialRatingsFor(humanIds).catch(() => null);
  const fixBuild = (h) => {
    if (!official || !h.build) return h.build;
    const row = official.find(r => r.id === h.playerId && (!h.userId || r.user_id === h.userId || r.user_id === OWNER_USER_ID));
    const attributes = row ? { ...h.build.attributes, ...row.attributes } : Object.fromEntries(Object.keys(h.build.attributes || {}).map(k => [k, 60]));
    const position = row?.position || h.build.position;
    return { ...h.build, attributes, position, overall: calcOverall(attributes, position) };
  };
  const roster = [];
  for (let t = 0; t < 2; t++) {
    const humans = ms.filter(x => x.team === t);
    for (let i = 0; i < n; i++) {
      const slot = roster.length, h = humans[i];
      if (h) roster.push({ slot, team: t, kind: 'human', cid: h.cid, name: h.name, userId: h.userId || null, playerId: h.playerId, build: fixBuild(h) });
      else roster.push(cpuRow(slot, t, cfg.diff, makeCpuPlayer));
    }
  }
  const game = { mode: cfg.mode, roster, config: { to: cfg.to, quarterLen: cfg.quarterLen, diff: cfg.diff }, matchKey: `${room.code}-${Date.now().toString(36)}` };
  room.game = game;
  await room.setMe({ playing: true });
  await room.send('start', game);
  location.hash = '#/online/play';
}

/** Room host: a court game ended — the winner is King (streak +1 if he already was), the loser goes to the back. */
export function applyCourtResult(room, r) {
  const cfg = room.me().cfg || {};
  if (!cfg.kotc || (cfg.lastResult && cfg.lastResult === r.matchKey)) return;
  const line = (cfg.line?.length ? cfg.line : room.members().map(x => x.cid)).filter(c => c !== r.winner && c !== r.loser);
  room.setMe({ playing: false, cfg: { ...cfg, king: r.winner, kingName: r.winnerName, kingStreak: cfg.king === r.winner ? (cfg.kingStreak || 0) + 1 : 1,
    line: [r.winner, ...line, r.loser], live: null, lastResult: r.matchKey } });
}

async function hostStartCourt(room, cfg, pair) {
  // everyone plays with the official ratings saved online (guests: 60 across the board) — same as every online game
  const official = await officialRatingsFor(pair.map(x => x.playerId).filter(Boolean)).catch(() => null);
  const fix = (h) => {
    if (!official || !h.build) return h.build;
    const row = official.find(r => r.id === h.playerId && (!h.userId || r.user_id === h.userId || r.user_id === OWNER_USER_ID));
    const attributes = row ? { ...h.build.attributes, ...row.attributes } : Object.fromEntries(Object.keys(h.build.attributes || {}).map(k => [k, 60]));
    return { ...h.build, attributes, position: row?.position || h.build.position, overall: calcOverall(attributes, row?.position || h.build.position) };
  };
  const roster = pair.map((h, i) => ({ slot: i, team: i, kind: 'human', cid: h.cid, name: h.name, userId: h.userId || null, playerId: h.playerId, build: fix(h) }));
  const hostPlays = roster.some(r => r.cid === room.cid);
  const game = { mode: '1v1', roster, config: { to: 11, diff: cfg.diff, kotc: true }, matchKey: `kotc-${room.code}-${Date.now().toString(36)}`,
    simHost: hostPlays ? room.cid : roster[0].cid };   // one of the two players runs the game
  room.game = game;
  await room.setMe({ playing: hostPlays, cfg: { ...cfg, live: { a: pair[0].name, b: pair[1].name, at: Date.now() } } });
  await room.send('start', game);
  if (hostPlays) location.hash = '#/online/play';
}

// ---------------- the match ----------------
export async function renderOnlineGame(app) {
  const room = currentRoom();
  const g = localGame || room?.game;
  if (!g) { location.hash = '#/online'; return; }
  const isLocal = !!localGame;
  const mySlot = isLocal ? 0 : g.roster.findIndex(r => r.cid === room.cid);
  if (mySlot < 0) { toast('This game started without you'); location.hash = room ? `#/room/${room.code}` : '#/online'; return; }
  const role = isLocal ? 'local' : g.simHost ? (g.simHost === room.cid ? 'host' : 'client') : room.isHost() ? 'host' : 'client';
  const me = g.roster[mySlot];
  // signed in: tell the server I'm in this match (so the host's result can count for me)
  if (g.config?.kotc && !isLocal) {
    const [{ startTeamGame }, { kotcOnlineOpts }] = await Promise.all([import('../game/teamgame.js'), import('./kotc.js')]);
    return startTeamGame(app, { ...g, mySlot, role, net: room, ...kotcOnlineOpts(room, g, mySlot),
      onExit: (to) => { if (room.isHost()) room.setMe({ playing: false }); location.hash = to || `#/room/${room.code}`; } });
  }
  if (getSyncUser() && me.playerId && !isLocal && !me.build?.official) { flushNow().then(() => joinOnlineMatch(g.matchKey, me.playerId, me.team)).catch(e => console.warn('join match', e)); }
  const { startTeamGame } = await import('../game/teamgame.js');
  return startTeamGame(app, {
    ...g, mySlot, role, net: isLocal ? null : room,
    onExit: (to) => { if (isLocal) localGame = null; location.hash = to || (isLocal ? '#/online' : `#/room/${room.code}`); },
    onResult: async (res) => {
      if (!getSyncUser()) return null;
      const anyUser = res.box.some(r => r.userId);
      if (!anyUser) return null;
      if (isLocal) await flushNow();
      await new Promise(r => setTimeout(r, isLocal ? 0 : 1500)); // let everyone's "I'm in" land first
      await recordOnlineMatch({ match_key: res.matchKey, mode: res.mode, duration_s: Math.max(30, res.duration), target: res.target,
        score: res.score, winner: res.winner, local: isLocal,
        players: res.box.map(r => ({ user_id: r.userId, player_id: r.playerId, team: r.team, pts: r.pts, fgm: r.fgm, fga: r.fga, tpm: r.tpm, tpa: r.tpa, ftm: r.ftm, fta: r.fta, reb: r.reb, ast: r.ast, stl: r.stl, blk: r.blk, greens: r.greens, dunks: r.dunks })) });
      return 'Results saved to everyone\'s online career';
    },
  });
}
