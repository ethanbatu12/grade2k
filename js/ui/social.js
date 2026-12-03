// Social layer that lives on every screen: notifications (friend requests, game invites, answers) and the
// invite flows (pick a mode → host a lobby → invite; accept → join the friend's lobby).
import { esc, toast } from './common.js';
import { onSocial, getSocial, respondFriendRequest, respondGameInvite, sendGameInvite, dismissInvite, STATUS_LABEL } from '../cloud/friends.js';
import { currentRoom } from '../net/room.js';

let mounted = false;
const seen = new Set();          // notifications already shown (so a refresh doesn't pop them again)

export function mountSocial() {
  if (mounted) return;
  mounted = true;
  const stack = document.createElement('div');
  stack.className = 'notify-stack';
  document.body.appendChild(stack);
  onSocial((st, ev) => {
    if (!ev) {
      // invites that arrived while this tab was closed / before it subscribed
      for (const inv of st.invites) if (!seen.has(inv.id)) showInvite(stack, inv);
      return;
    }
    if (ev.type === 'request' && !seen.has(ev.id)) {
      seen.add(ev.id);
      card(stack, { icon: '👋', title: `${ev.name} sent you a friend request`, actions: [
        ['Accept', 'primary', () => respondFriendRequest(ev.id, true).then(() => toast(`You and ${ev.name} are now friends`))],
        ['Decline', '', () => respondFriendRequest(ev.id, false)],
      ], timeout: 20000 });
    }
    if (ev.type === 'friendAdded') card(stack, { icon: '🤝', title: `${ev.name} accepted your friend request`, timeout: 6000 });
    if (ev.type === 'invite' && !seen.has(ev.invite.id)) showInvite(stack, ev.invite);
    if (ev.type === 'inviteGone') stack.querySelector(`[data-invite="${ev.id}"]`)?.remove();
    if (ev.type === 'inviteAnswer') card(stack, { icon: ev.status === 'accepted' ? '✅' : '✖️', title: ev.status === 'accepted' ? `${ev.name} accepted — joining your lobby` : `${ev.name} declined your invite`, timeout: 6000 });
  });
}

function card(stack, { icon, title, sub = '', actions = [], timeout = 0, attrs = '' }) {
  const el = document.createElement('div');
  el.className = 'notify';
  el.innerHTML = `<div class="ni">${icon}</div><div class="nb"><b>${esc(title)}</b>${sub ? `<div class="muted">${sub}</div>` : ''}
    ${actions.length ? `<div class="na">${actions.map(([l, cls], i) => `<button class="btn small ${cls}" data-i="${i}">${esc(l)}</button>`).join('')}</div>` : ''}</div>
    <button class="nx" aria-label="Dismiss">×</button>`;
  if (attrs) for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  const close = () => el.remove();
  el.querySelector('.nx').onclick = close;
  el.querySelectorAll('[data-i]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    try { await actions[+b.dataset.i][2](); close(); } catch (e) { toast(e.message || 'Something went wrong'); b.disabled = false; }
  });
  stack.prepend(el);
  if (timeout) setTimeout(close, timeout);
  return el;
}

function showInvite(stack, inv) {
  seen.add(inv.id);
  const left = Math.max(5, 180 - Math.round((Date.now() - new Date(inv.created_at).getTime()) / 1000));
  const el = card(stack, {
    icon: '🏀', title: `${inv.from_name} invited you to a ${inv.mode} game`, sub: `Room ${esc(inv.room_code)} · <span class="cd">${left}</span>s`,
    attrs: { 'data-invite': inv.id }, timeout: left * 1000,
    actions: [
      ['Accept', 'primary', () => acceptInvite(inv)],
      ['Decline', '', () => respondGameInvite(inv.id, false).catch(() => dismissInvite(inv.id))],
    ],
  });
  el.classList.add('invite');
  const cd = el.querySelector('.cd'); let n = left;
  const t = setInterval(() => { n--; if (cd) cd.textContent = Math.max(0, n); if (n <= 0 || !el.isConnected) { clearInterval(t); dismissInvite(inv.id); } }, 1000);
}

/** Accept an invite and go to the friend's lobby. */
export async function acceptInvite(inv) {
  const playing = /^#\/(online\/play|game\/)/.test(location.hash);
  if (playing) {
    const { confirmModal } = await import('./common.js');
    if (!(await confirmModal('Leave this game?', `Joining ${inv.from_name}'s lobby ends the game you're in.`, 'Join', false))) return;
  }
  const r = await respondGameInvite(inv.id, true);
  const { prepareOnline } = await import('./onlineplay.js');
  if (!(await prepareOnline())) throw new Error('You need a player to play online');
  const room = currentRoom();
  if (room && room.code !== r.room_code) await room.leave();
  window.__leaveGuard = null;
  location.hash = `#/room/${r.room_code}`;
}

const MODE_INFO = { '1v1': 'Half court · make it take it', '2v2': 'Half court · make it take it', '3v3': 'Half court · make it take it', '5v5': 'Full court · 4 quarters · fouls' };

/** Friends list → Invite: choose a mode, host a lobby, send the invite. */
export function inviteFriend(friend) {
  const root = document.getElementById('modal-root');
  const room = currentRoom();
  const inMyRoom = room && room.isHost();
  root.innerHTML = `<div class="modal-bg"><div class="panel modal" role="dialog" aria-modal="true">
    <h2>Invite ${esc(friend.display_name)}</h2>
    <p>${inMyRoom ? `They'll join your lobby (room ${esc(room.code)}).` : 'Pick a mode — you\'ll host the lobby and they\'ll join you.'}</p>
    <div class="mode-pick">${Object.keys(MODE_INFO).map(m => `<button class="mode-card" data-m="${m}"><b>${m}</b><small>${MODE_INFO[m]}</small></button>`).join('')}</div>
    <div class="row"><button class="btn" data-a="no">Cancel</button></div></div></div>`;
  const done = () => { root.innerHTML = ''; };
  root.querySelector('[data-a=no]').onclick = done;
  root.querySelector('.modal-bg').onclick = (e) => { if (e.target.classList.contains('modal-bg')) done(); };
  root.querySelectorAll('[data-m]').forEach(b => b.onclick = async () => {
    root.querySelectorAll('[data-m]').forEach(x => x.disabled = true);
    try {
      const { prepareOnline, hostRoomFor } = await import('./onlineplay.js');
      if (!(await prepareOnline())) throw new Error('You need a player to play online');
      const code = await hostRoomFor(b.dataset.m);
      await sendGameInvite(friend.friend_id, code, b.dataset.m);
      done();
      toast(`Invite sent to ${friend.display_name}`);
    } catch (e) { toast(e.message || 'Could not send the invite'); root.querySelectorAll('[data-m]').forEach(x => x.disabled = false); }
  });
}

/** From the lobby: a list of friends with Invite buttons for this room. */
export function inviteFriendsModal(code, mode) {
  const root = document.getElementById('modal-root');
  const draw = () => {
    const fr = [...getSocial().friends].sort((a, b) => (a.status === 'offline') - (b.status === 'offline'));
    root.innerHTML = `<div class="modal-bg"><div class="panel modal" role="dialog" aria-modal="true" style="width:min(480px,94vw)">
      <h2>Invite friends to ${esc(mode)}</h2>
      ${fr.length ? `<div class="friend-list compact">${fr.map(f => friendRow(f, { invite: true, inRoom: f.room_code === code })).join('')}</div>`
        : '<p>No friends yet. Add some from <a href="#/friends">Friends</a>.</p>'}
      <div class="row"><button class="btn" data-a="no">Done</button></div></div></div>`;
    root.querySelector('[data-a=no]').onclick = close;
    root.querySelector('.modal-bg').onclick = (e) => { if (e.target.classList.contains('modal-bg')) close(); };
    root.querySelectorAll('[data-invite]').forEach(b => b.onclick = async () => {
      b.disabled = true; b.textContent = 'Sending…';
      try { await sendGameInvite(b.dataset.invite, code, mode); b.textContent = 'Invited ✓'; }
      catch (e) { toast(e.message); b.disabled = false; b.textContent = 'Invite'; }
    });
  };
  const off = onSocial(() => { if (root.querySelector('.friend-list, .modal')) draw(); });
  const close = () => { off(); root.innerHTML = ''; };
  draw();
}

/** One friend row (shared by the Friends page and the lobby invite list). */
export function friendRow(f, { invite = false, inRoom = false, actions = '' } = {}) {
  const st = f.status || 'offline';
  const canInvite = st === 'online' || st === 'lobby';
  const label = STATUS_LABEL[st] + (st !== 'offline' && f.mode ? ` · ${f.mode}` : '');
  return `<div class="friend-row" data-uid="${esc(f.friend_id)}">
    <span class="dot ${st}" title="${esc(STATUS_LABEL[st])}"></span>
    <div class="fr-main"><a class="fr-name" href="#/user/${esc(f.friend_id)}">${esc(f.display_name)}</a><div class="fr-status ${st}">${esc(label)}</div></div>
    ${invite ? (inRoom ? '<span class="pill">In this lobby</span>'
      : st === 'game' ? '<button class="btn small" disabled title="They\'re playing a game right now">In a game</button>'
      : `<button class="btn small ${canInvite ? 'primary' : ''}" data-invite="${esc(f.friend_id)}" ${canInvite ? '' : 'disabled title="Offline"'}>Invite</button>`) : ''}
    ${actions}
  </div>`;
}
