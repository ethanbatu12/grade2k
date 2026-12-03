// #/friends        — friends list (online on top), requests, find players
// #/user/<userId>  — someone's profile: name, status, character, builds, record and career stats
import { topbar, bindNav, esc, $, toast, confirmModal, ovrColor, playerCard } from './common.js';
import { getMode, isConfigured } from '../cloud/cloud.js';
import { getSyncUser } from '../cloud/sync.js';
import { toBuild } from '../cloud/official.js';
import {
  onSocial, getSocial, refresh, searchUsers, sendFriendRequest, respondFriendRequest, cancelFriendRequest, removeFriend,
  userProfile, relationTo, STATUS_LABEL, socialUser, startSocial,
} from '../cloud/friends.js';
import { friendRow, inviteFriend, acceptInvite } from './social.js';

const ORDER = { game: 0, lobby: 1, online: 2, offline: 3 };
let tab = 'friends';

function needSignIn(app, title) {
  if (isConfigured() && getMode() === 'cloud' && getSyncUser()) return false;
  app.innerHTML = `<div class="screen">${topbar(title)}<div class="panel empty"><h2>Sign in to use Friends</h2>
    <p class="muted">Friends, online status and game invites are saved to your account, so they work on any computer.</p>
    <button class="btn primary" data-nav="#/login">Sign in</button></div></div>`;
  bindNav(app);
  return true;
}

export function renderFriends(app) {
  if (needSignIn(app, 'Friends')) return;
  if (!socialUser()) startSocial(getSyncUser());
  app.innerHTML = `
  <div class="screen social">
    ${topbar('Friends', '<button class="btn small" id="refresh">↻ Refresh</button>')}
    <div class="social-head panel">
      <div class="seg" id="tabs">
        <button data-t="friends">Friends <span class="cnt" id="c-friends"></span></button>
        <button data-t="requests">Requests <span class="cnt hot" id="c-req"></span></button>
        <button data-t="find">Add Friends</button>
      </div>
    </div>
    <div id="body"></div>
  </div>`;
  bindNav(app);
  const body = $('#body', app);
  let results = null, q = '', searching = false;

  const draw = () => {
    const st = getSocial();
    app.querySelectorAll('#tabs [data-t]').forEach(b => b.classList.toggle('on', b.dataset.t === tab));
    const online = st.friends.filter(f => f.status !== 'offline').length;
    const incoming = st.requests.filter(r => r.incoming);
    $('#c-friends', app).textContent = st.friends.length ? `${online}/${st.friends.length}` : '';
    $('#c-req', app).textContent = incoming.length + st.invites.length || '';
    if (st.error) { body.innerHTML = `<div class="panel"><p class="muted" style="margin:0">⚠️ ${esc(st.error)}</p></div>`; return; }
    if (!st.loaded) { body.innerHTML = '<div class="panel"><p class="muted" style="margin:0">Loading…</p></div>'; return; }

    if (tab === 'friends') {
      const fr = [...st.friends].sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.display_name.localeCompare(b.display_name));
      const on = fr.filter(f => f.status !== 'offline'), off = fr.filter(f => f.status === 'offline');
      const rows = (list) => list.map(f => friendRow(f, { invite: true, actions: `<button class="btn small ghost" data-remove="${esc(f.friend_id)}" title="Remove friend">✕</button>` })).join('');
      body.innerHTML = !fr.length ? `<div class="panel empty"><h2>No friends yet</h2><p class="muted">Search for your friends by username and send them a request.</p><button class="btn primary" id="goFind">Add Friends</button></div>` : `
        <div class="panel"><h2 class="sec">Online <span class="muted">${on.length}</span></h2>
          ${on.length ? `<div class="friend-list">${rows(on)}</div>` : '<p class="muted" style="margin:0">Nobody\'s on right now.</p>'}</div>
        <div class="panel"><h2 class="sec">Offline <span class="muted">${off.length}</span></h2>
          ${off.length ? `<div class="friend-list">${rows(off)}</div>` : '<p class="muted" style="margin:0">Everyone\'s online!</p>'}</div>`;
      $('#goFind', body)?.addEventListener('click', () => { tab = 'find'; draw(); });
    }

    if (tab === 'requests') {
      const out = st.requests.filter(r => !r.incoming);
      body.innerHTML = `
        ${st.invites.length ? `<div class="panel"><h2 class="sec">Game invites</h2><div class="friend-list">${st.invites.map(i => `
          <div class="friend-row"><span class="dot online"></span><div class="fr-main"><a class="fr-name" href="#/user/${esc(i.from_user)}">${esc(i.from_name)}</a>
          <div class="fr-status">Invited you to a ${esc(i.mode)} game · room ${esc(i.room_code)}</div></div>
          <button class="btn small primary" data-join="${esc(i.id)}">Accept</button></div>`).join('')}</div></div>` : ''}
        <div class="panel"><h2 class="sec">Friend requests <span class="muted">${incoming.length}</span></h2>
          ${incoming.length ? `<div class="friend-list">${incoming.map(r => `
            <div class="friend-row"><span class="avatar-dot">${esc(r.other_name[0] || '?').toUpperCase()}</span><div class="fr-main"><a class="fr-name" href="#/user/${esc(r.from_user)}">${esc(r.other_name)}</a><div class="fr-status">wants to be friends</div></div>
            <button class="btn small primary" data-accept="${esc(r.id)}">Accept</button><button class="btn small" data-decline="${esc(r.id)}">Decline</button></div>`).join('')}</div>`
            : '<p class="muted" style="margin:0">No requests waiting.</p>'}</div>
        <div class="panel"><h2 class="sec">Sent <span class="muted">${out.length}</span></h2>
          ${out.length ? `<div class="friend-list">${out.map(r => `
            <div class="friend-row"><span class="avatar-dot">${esc(r.other_name[0] || '?').toUpperCase()}</span><div class="fr-main"><a class="fr-name" href="#/user/${esc(r.to_user)}">${esc(r.other_name)}</a><div class="fr-status">Pending</div></div>
            <button class="btn small" data-cancel="${esc(r.id)}">Cancel</button></div>`).join('')}</div>`
            : '<p class="muted" style="margin:0">No requests sent.</p>'}</div>`;
    }

    if (tab === 'find') {
      body.innerHTML = `<div class="panel">
        <h2 class="sec">Find players</h2>
        <input class="input search" id="q" placeholder="Search by username…" maxlength="24" value="${esc(q)}" autocomplete="off">
        <div id="results" style="margin-top:12px">${searching ? '<p class="muted">Searching…</p>' : results == null ? '<p class="muted" style="margin:0">Type at least 2 letters of their username.</p>'
          : !results.length ? '<p class="muted" style="margin:0">No players found.</p>'
          : `<div class="friend-list">${results.map(u => {
              const rel = relationTo(u.id);
              const btn = rel === 'friend' ? '<span class="pill">Friends ✓</span>'
                : rel === 'sent' ? '<span class="pill soon">Request sent</span>'
                : rel === 'received' ? `<button class="btn small primary" data-add="${esc(u.id)}">Accept request</button>`
                : `<button class="btn small primary" data-add="${esc(u.id)}">+ Add Friend</button>`;
              return `<div class="friend-row"><span class="avatar-dot">${esc((u.display_name || '?')[0]).toUpperCase()}</span>
                <div class="fr-main"><a class="fr-name" href="#/user/${esc(u.id)}">${esc(u.display_name)}</a></div>${btn}</div>`;
            }).join('')}</div>`}</div></div>`;
      const inp = $('#q', body);
      inp.focus(); inp.setSelectionRange(q.length, q.length);
      let t = null;
      inp.addEventListener('input', () => {
        q = inp.value; clearTimeout(t);
        t = setTimeout(async () => {
          if (q.trim().length < 2) { results = null; draw(); return; }
          try { results = await searchUsers(q); } catch (e) { toast(e.message); results = []; }
          if (tab === 'find') draw();
        }, 280);
      });
    }
  };

  body.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const d = b.dataset;
    const run = async (fn, ok) => { b.disabled = true; try { await fn(); if (ok) toast(ok); } catch (err) { toast(err.message); } finally { b.disabled = false; draw(); } };
    if (d.invite) { const f = getSocial().friends.find(x => x.friend_id === d.invite); if (f) inviteFriend(f); }
    else if (d.remove) {
      const f = getSocial().friends.find(x => x.friend_id === d.remove);
      if (f && await confirmModal(`Remove ${f.display_name}?`, 'They won\'t be on your friends list anymore and can\'t invite you to games.', 'Remove')) run(() => removeFriend(f.friend_id), 'Friend removed');
    }
    else if (d.accept) run(() => respondFriendRequest(d.accept, true), 'Friend added');
    else if (d.decline) run(() => respondFriendRequest(d.decline, false), 'Request declined');
    else if (d.cancel) run(() => cancelFriendRequest(d.cancel), 'Request cancelled');
    else if (d.add) run(async () => { const r = await sendFriendRequest(d.add); toast(r === 'accepted' ? 'You\'re now friends!' : r === 'sent' ? 'Friend request sent' : r === 'already friends' ? 'You\'re already friends' : 'Request already sent'); });
    else if (d.join) { const inv = getSocial().invites.find(i => i.id === d.join); if (inv) run(() => acceptInvite(inv)); }
  });
  app.querySelector('#tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (b) { tab = b.dataset.t; draw(); } });
  $('#refresh', app).onclick = () => refresh().then(() => toast('Updated'));
  const off = onSocial(() => { if (tab !== 'find' || results) draw(); });
  draw();
  return () => off();
}

// ---------------- someone's profile ----------------
const pct = (m, a) => (a ? `${((m / a) * 100).toFixed(1)}%` : '—');

export async function renderUserPage(app, m) {
  if (needSignIn(app, 'Profile')) return;
  const uid = m[1];
  app.innerHTML = `<div class="screen social">${topbar('Player Profile', '<button class="btn small" data-nav="#/friends">Friends</button>')}<div id="body"><div class="panel"><p class="muted" style="margin:0">Loading…</p></div></div></div>`;
  bindNav(app);
  const body = $('#body', app);
  let data, preview = null, alive = true;
  try { data = await userProfile(uid); } catch (e) { body.innerHTML = `<div class="panel"><p class="muted">Couldn't load: ${esc(e.message)}</p></div>`; return; }
  if (!data.profile) { body.innerHTML = '<div class="panel empty"><h2>Player not found</h2></div>'; return; }
  const players = data.players;
  const main = players[0] ? toBuild(players[0]) : null;
  const sum = (k) => players.reduce((s, r) => s + (r[k] || 0), 0);
  const box = (l, v) => `<div><b style="font-size:22px">${v}</b><div class="muted" style="font-size:12px">${l}</div></div>`;

  const draw = () => {
    if (!alive) return;
    const rel = relationTo(uid);
    const fr = getSocial().friends.find(f => f.friend_id === uid);
    const status = fr ? fr.status : data.status;
    const btns = rel === 'me' ? '<span class="pill">This is you</span>'
      : rel === 'friend' ? `${status === 'online' || status === 'lobby' ? '<button class="btn primary" id="inv">🏀 Invite to Game</button>' : status === 'game' ? '<button class="btn" disabled>In a game</button>' : ''} <button class="btn ghost" id="rm">Remove friend</button>`
      : rel === 'sent' ? '<button class="btn" disabled>Request sent</button>'
      : rel === 'received' ? '<button class="btn primary" id="add">Accept friend request</button>'
      : '<button class="btn primary" id="add">+ Add Friend</button>';
    body.innerHTML = `
      <div class="panel profile-hero" style="--c1:${esc(main?.appearance?.jersey || '#1d4ed8')}">
        <div class="char-stage" id="stage">${main ? '' : '<div class="muted">No player yet</div>'}</div>
        <div class="ph-info">
          <div class="ph-name">${esc(data.profile.display_name)}</div>
          ${status ? `<div class="fr-status ${status}"><span class="dot ${status}"></span> ${esc(STATUS_LABEL[status] || 'Offline')}${status !== 'offline' && fr?.mode ? ` · ${esc(fr.mode)}` : ''}</div>`
            : '<div class="muted" style="font-size:13px">Add them as a friend to see when they\'re online</div>'}
          ${main ? `<div class="ph-build"><span class="ovr" style="color:${ovrColor(players[0].overall)}">${players[0].overall}</span> <b>${esc(players[0].nickname || players[0].name)}</b>
            <span class="muted">· ${esc(players[0].position)} · ${esc(players[0].archetype || '')} · ${Math.floor(players[0].height_in / 12)}'${players[0].height_in % 12}" · ${players[0].weight_lb} lb</span></div>` : ''}
          <div class="ph-actions">${btns}</div>
        </div>
      </div>
      <div class="panel"><h2>Record & career</h2><div class="stat-strip">
        ${box('Wins', sum('wins'))}${box('Losses', sum('losses'))}${box('Games', sum('games') + sum('sessions'))}${box('Points', sum('pts'))}${box('Rebounds', sum('reb'))}${box('Assists', sum('ast'))}
        ${box('Steals', sum('stl'))}${box('Blocks', sum('blk'))}${box('FG%', pct(sum('fgm'), sum('fga')))}${box('3PT%', pct(sum('tpm'), sum('tpa')))}${box('Greens', sum('greens'))}${box('Dunks', sum('dunks'))}
      </div></div>
      <div class="panel"><h2>Players <span class="muted">${players.length}</span></h2>
        ${players.length ? `<div class="grid">${players.map(r => playerCard({ ...toBuild(r), official: true, level: r.level || 1 }, { clickable: true,
          actions: `<span class="muted" style="font-size:12px">${r.wins}-${r.losses} · ${r.pts} pts</span>` })).join('')}</div>` : '<p class="muted" style="margin:0">No saved players.</p>'}
      </div>`;
    bindNav(body);
    body.querySelectorAll('.grid .card').forEach(c => c.addEventListener('click', () => { location.hash = `#/player/${c.dataset.id}`; }));
    $('#add', body)?.addEventListener('click', async (e) => { e.target.disabled = true; try { const r = await sendFriendRequest(uid); toast(r === 'accepted' ? 'You\'re now friends!' : 'Friend request sent'); } catch (err) { toast(err.message); } draw(); });
    $('#rm', body)?.addEventListener('click', async () => { if (await confirmModal(`Remove ${data.profile.display_name}?`, 'They won\'t be on your friends list anymore.', 'Remove')) { try { await removeFriend(uid); toast('Friend removed'); } catch (err) { toast(err.message); } } });
    $('#inv', body)?.addEventListener('click', () => fr && inviteFriend(fr));
    if (main) mountCharacter($('#stage', body), main).then(p => { if (!alive) p?.dispose(); else { preview?.dispose(); preview = p; } });
  };
  const off = onSocial(() => { if (alive) draw(); });
  return () => { alive = false; off(); preview?.dispose(); };
}

/** A small turning 3D preview of a player's character (falls back to nothing if WebGL isn't available). */
export async function mountCharacter(el, build) {
  if (!el) return null;
  try {
    const THREE = await import('three');
    const { buildCharacter } = await import('../game/character/rig.js');
    const w = el.clientWidth || 220, h = el.clientHeight || 260;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(w, h);
    el.innerHTML = ''; el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x334155, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(2, 4, 3); scene.add(key);
    const ch = buildCharacter(build, { shadows: false, detail: 'high' });
    scene.add(ch.root);
    const H = ch.dims?.H || 1.9;
    const cam = new THREE.PerspectiveCamera(30, w / h, 0.1, 50);
    cam.position.set(0, H * 0.62, H * 2.35); cam.lookAt(0, H * 0.52, 0);
    let raf = 0, t = 0, last = performance.now();
    const loop = (now) => { raf = requestAnimationFrame(loop); const dt = Math.min(0.05, (now - last) / 1000); last = now; t += dt; ch.root.rotation.y = Math.sin(t * 0.6) * 0.6; renderer.render(scene, cam); };
    raf = requestAnimationFrame(loop);
    return { dispose() { cancelAnimationFrame(raf); renderer.dispose(); renderer.domElement.remove(); } };
  } catch (e) { console.warn('preview', e); return null; }
}
