// Room chat: a chat box in the lobby, and in-game chat (Enter to type) with quick messages.
// Messages go over the room's Supabase Realtime channel (the same one the game uses) — nothing is stored.
import { esc, toast } from './common.js';

export const QUICK = ['Nice shot! 🔥', 'Pass it! 🙌', 'Good D 🔒', 'My bad 😅', 'Let\'s go! 💪', 'GG 🤝'];
const MAX = 140;
// light filter for a school game: mask the worst words (whole words only)
const BAD = ['fuck', 'fucking', 'shit', 'bitch', 'cunt', 'nigger', 'nigga', 'faggot', 'fag', 'retard', 'whore', 'slut', 'dick', 'pussy', 'asshole'];
const BAD_RE = new RegExp(`\\b(${BAD.join('|')})\\b`, 'gi');
export const clean = (t) => String(t || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX)
  .replace(BAD_RE, (w) => w[0] + '*'.repeat(w.length - 1));

/** Chat state for a room (kept on the room, so the lobby and the game share history). */
function chatOf(room) {
  if (room._chat) return room._chat;
  const c = room._chat = { msgs: [], listeners: new Set(), sent: [] };
  room.on('chat', (m) => {
    const text = clean(m?.text);
    if (!text) return;
    push(c, { cid: String(m.cid || ''), name: clean(m.name).slice(0, 20) || 'Player', team: m.team === 1 ? 1 : 0, text, t: Date.now() });
  });
  return c;
}
function push(c, msg) {
  c.msgs.push(msg); if (c.msgs.length > 60) c.msgs.shift();
  c.listeners.forEach(fn => { try { fn(msg); } catch (e) { console.error(e); } });
}
/** Send a chat message as me. Rate-limited: one every 0.8 s, 6 per 10 s. */
export function sendChat(room, text) {
  const c = chatOf(room), now = Date.now();
  const t = clean(text);
  if (!t) return false;
  c.sent = c.sent.filter(x => now - x < 10000);
  if (c.sent.length >= 6 || (c.sent.length && now - c.sent[c.sent.length - 1] < 800)) { toast('Slow down a little'); return false; }
  c.sent.push(now);
  const me = room.me();
  const msg = { cid: room.cid, name: me.name || 'Player', team: me.team === 1 ? 1 : 0, text: t };
  room.send('chat', msg);
  push(c, { ...msg, t: now });
  return true;
}
export function onChat(room, fn) { const c = chatOf(room); c.listeners.add(fn); return () => c.listeners.delete(fn); }
export const chatHistory = (room) => chatOf(room).msgs;

const line = (m, myCid) => `<div class="chat-line ${m.cid === myCid ? 'me' : ''}"><b class="t${m.team}">${esc(m.name)}</b> ${esc(m.text)}</div>`;

/** Lobby chat panel. Returns a cleanup function. */
export function mountLobbyChat(el, room) {
  el.innerHTML = `<h2 class="sec">Chat</h2>
    <div class="chat-feed" aria-live="polite"></div>
    <div class="chat-quick">${QUICK.map((q, i) => `<button class="chip" data-q="${i}">${esc(q)}</button>`).join('')}</div>
    <form class="chat-form"><input class="input" maxlength="${MAX}" placeholder="Say something to the lobby…" autocomplete="off"><button class="btn primary small">Send</button></form>`;
  const feed = el.querySelector('.chat-feed');
  const draw = () => { feed.innerHTML = chatHistory(room).map(m => line(m, room.cid)).join('') || '<div class="muted" style="font-size:13px">No messages yet — say hi 👋</div>'; feed.scrollTop = feed.scrollHeight; };
  const inp = el.querySelector('input');
  el.querySelector('form').onsubmit = (e) => { e.preventDefault(); if (sendChat(room, inp.value)) inp.value = ''; };
  el.querySelectorAll('[data-q]').forEach(b => b.onclick = () => sendChat(room, QUICK[+b.dataset.q]));
  const off = onChat(room, draw);
  draw();
  return off;
}

/**
 * In-game chat: the last few messages fade in the corner; Enter opens a box to type (the game ignores your
 * keys while it's open); Enter sends, Esc closes. `setTyping(bool)` lets the game pause your controls.
 */
export function mountGameChat(root, room, { setTyping }) {
  const box = document.createElement('div');
  box.className = 'game-chat';
  box.innerHTML = `<div class="gc-feed"></div>
    <form class="gc-form" hidden><input maxlength="${MAX}" placeholder="Chat — Enter to send, Esc to close" autocomplete="off">
      <div class="gc-quick">${QUICK.map((q, i) => `<button type="button" data-q="${i}">${esc(q)}</button>`).join('')}</div></form>
    <div class="gc-hint">Enter to chat</div>`;
  root.appendChild(box);
  const feed = box.querySelector('.gc-feed'), form = box.querySelector('.gc-form'), inp = form.querySelector('input');
  let open = false;
  const show = (m) => {
    const d = document.createElement('div');
    d.innerHTML = line(m, room.cid);
    const el = d.firstElementChild; feed.appendChild(el);
    while (feed.children.length > 6) feed.firstElementChild.remove();
    setTimeout(() => el.classList.add('old'), 9000);
  };
  chatHistory(room).slice(-3).forEach(show);
  const offChat = onChat(room, show);
  const setOpen = (v) => {
    open = v; form.hidden = !v; box.classList.toggle('open', v); setTyping(v);
    if (v) { inp.value = ''; setTimeout(() => inp.focus(), 0); } else inp.blur();
  };
  const onKey = (e) => {
    if (!open && e.key === 'Enter' && !e.repeat && document.activeElement?.tagName !== 'INPUT') { e.preventDefault(); e.stopPropagation(); setOpen(true); }
  };
  inp.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); }
  });
  form.onsubmit = (e) => { e.preventDefault(); if (!inp.value.trim() || sendChat(room, inp.value)) setOpen(false); };
  form.querySelectorAll('[data-q]').forEach(b => b.onmousedown = (e) => { e.preventDefault(); sendChat(room, QUICK[+b.dataset.q]); setOpen(false); });
  window.addEventListener('keydown', onKey, true);
  return {
    isOpen: () => open,
    dispose() { offChat(); window.removeEventListener('keydown', onKey, true); if (open) setTyping(false); box.remove(); },
  };
}
