// Small shared UI helpers: escaping, player cards, modals.
import { calcOverall, POSITION_NAMES } from '../data/attributes.js';
import { getArchetype } from '../data/archetypes.js';
import { getBadges } from '../data/badges.js';
import { fmtHeight, displayName, playerLevel } from '../store.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function initials(p) {
  const n = (p.nickname || p.name || '?').trim();
  const parts = n.split(/\s+/);
  return esc(((parts[0]?.[0] || '?') + (parts[1]?.[0] || '')).toUpperCase());
}

export function avatarHtml(p) {
  return p.photo
    ? `<div class="avatar"><img src="${esc(p.photo)}" alt=""></div>`
    : `<div class="avatar" style="background:${esc(p.appearance?.jersey || '#1d4ed8')}">${initials(p)}</div>`;
}

export function ovrColor(o) {
  if (o >= 90) return '#c084fc';
  if (o >= 80) return '#fbbf24';
  if (o >= 70) return '#4ade80';
  if (o >= 60) return '#60a5fa';
  return '#cbd5e1';
}

export function badgeChip(tier, letter) {
  return `<div class="bdg" title="${esc(tier.name)}" style="background:${tier.color}"><span>${esc(letter)}</span></div>`;
}

/** A roster-style player card. `actions` is optional extra HTML at the bottom. */
export function playerCard(p, { actions = '', clickable = false, mine = false, extraClass = '' } = {}) {
  const ovr = calcOverall(p.attributes, p.position);
  const arch = getArchetype(p);
  const badges = getBadges(p);
  const top = badges.slice(0, 6).map(b => badgeChip(b.tier, b.badge.name[0])).join('');
  return `
  <div class="card ${clickable ? 'clickable' : ''} ${extraClass}" data-id="${esc(p.id)}" style="--c1:${esc(p.appearance?.jersey || '#1d4ed8')}">
    ${mine ? '<span class="pill mine" style="background:var(--accent);color:#160800">My Player</span>' : ''}
    <div class="card-top">
      <div>
        <div class="ovr" style="color:${ovrColor(ovr)}">${ovr}<small>OVR</small></div>
        <div class="card-pos">${esc(p.position)}</div>
      </div>
      ${avatarHtml(p)}
    </div>
    <div class="card-body">
      <div class="card-name">${esc(displayName(p))}</div>
      <div class="card-sub">#${esc(p.number)} · ${esc(POSITION_NAMES[p.position] || p.position)} · ${fmtHeight(p.heightIn)} · ${esc(p.weightLb)} lb${p.id ? ` · <b>Lv ${p.official ? p.level : playerLevel(p.id)}</b>` : ''}</div>
      <div class="arch"><i style="background:${arch.color}"></i>${esc(arch.name)}</div>
      ${badges.length ? `<div class="badge-row">${top}${badges.length > 6 ? `<span class="muted" style="font-size:12px;align-self:center">+${badges.length - 6}</span>` : ''}</div>` : ''}
    </div>
    ${actions ? `<div class="card-actions">${actions}</div>` : ''}
  </div>`;
}

/** Simple confirm dialog. Resolves true/false. */
export function confirmModal(title, message, okLabel = 'Delete', danger = true) {
  return new Promise((resolve) => {
    const root = document.getElementById('modal-root');
    root.innerHTML = `
      <div class="modal-bg">
        <div class="panel modal" role="dialog" aria-modal="true">
          <h2>${esc(title)}</h2>
          <p>${esc(message)}</p>
          <div class="row">
            <button class="btn" data-a="no">Cancel</button>
            <button class="btn ${danger ? 'danger' : 'primary'}" data-a="yes">${esc(okLabel)}</button>
          </div>
        </div>
      </div>`;
    const done = (v) => { root.innerHTML = ''; document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') done(false); };
    document.addEventListener('keydown', onKey);
    root.querySelector('[data-a=no]').onclick = () => done(false);
    root.querySelector('[data-a=yes]').onclick = () => done(true);
    root.querySelector('.modal-bg').onclick = (e) => { if (e.target.classList.contains('modal-bg')) done(false); };
    root.querySelector('[data-a=yes]').focus();
  });
}

export function toast(msg) {
  const el = document.createElement('div');
  el.textContent = msg;
  Object.assign(el.style, {
    position: 'fixed', bottom: '24px', left: '50%', transform: 'translateX(-50%)', zIndex: 60,
    background: '#0f172a', border: '1px solid #334155', padding: '10px 16px', borderRadius: '10px',
    fontWeight: 600, boxShadow: '0 10px 30px rgba(0,0,0,.4)',
  });
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2200);
}

export function topbar(title, right = '') {
  return `<div class="topbar"><button class="back" data-nav="#/">← Menu</button><h1>${esc(title)}</h1><div class="spacer"></div>${right}</div>`;
}

/** Wire up any [data-nav] element inside root to change the route. */
export function bindNav(root) {
  $$('[data-nav]', root).forEach(el => el.addEventListener('click', (e) => {
    e.stopPropagation();
    location.hash = el.dataset.nav;
  }));
}

/** Readable label for a key code like "KeyW" or "Mouse0". */
export function keyLabel(code) {
  if (!code) return '—';
  const map = { Mouse0: 'Left Click', Mouse1: 'Middle Click', Mouse2: 'Right Click', Space: 'Space', ShiftLeft: 'Left Shift', ShiftRight: 'Right Shift', ControlLeft: 'Left Ctrl', AltLeft: 'Left Option', MetaLeft: '⌘ Cmd', MetaRight: '⌘ Cmd', ControlRight: 'Right Ctrl', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Enter: 'Enter', Tab: 'Tab' };
  if (map[code]) return map[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return code;
}
