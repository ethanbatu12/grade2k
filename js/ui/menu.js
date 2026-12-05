import { getPlayers, getPlayer, getMyPlayerId, getProfile, getProg } from '../store.js';
import { levelFromXp, rankFor } from '../data/levels.js';
import { getMode, isConfigured, isAdmin } from '../cloud/cloud.js';
import { onSyncStatus, canCreatePlayers } from '../cloud/sync.js';

const getMyPlayer = () => { const id = getMyPlayerId(); return id ? getPlayer(id) : null; };
import { playerCard, esc, bindNav } from './common.js';

const ITEMS = [
  { label: 'Play Now',              nav: '#/play' },
  { label: 'MyCareer',              nav: '#/career' },
  { label: '👑 King of the Court',  nav: '#/kotc' },
  { label: 'Play Online',           nav: '#/online' },
  { label: 'Friends',               nav: '#/friends', online: true, signedIn: true },
  { label: 'MyPLAYER',              nav: '#/myplayer' },
  { label: 'Profile & Level',       nav: '#/profile' },
  { label: 'Player Database',       nav: '#/db' },
  { label: 'Create a Player',       nav: '#/create' },
  { label: 'Stats & Leaderboards',  nav: '#/stats' },
  { label: 'Global Leaderboards',   nav: '#/global', online: true },
  { label: 'Characters',            nav: '#/characters' },
  { label: 'Mixamo Characters',     nav: '#/mixamo' },
  { label: 'Settings',              nav: '#/settings' },
];

export async function renderMenu(app) {
  const me = getMyPlayer();
  const count = getPlayers().length;
  const prof = getProfile();
  const lv = levelFromXp(me ? getProg(me.id).xp : 0); // your MyPLAYER's level
  const online = getMode() === 'cloud';
  app.innerHTML = `
  <button class="acct" data-nav="#/profile" title="Your profile">
    <span class="lv">Lv ${lv.level}</span>
    <span>${esc(prof.displayName || (online ? 'Player' : 'Offline player'))} · <span style="color:${rankFor(lv.level).color}">${rankFor(lv.level).name}</span></span>
    ${online ? '<span class="sync-dot" id="sync-dot" title="Cloud save"></span>' : '<span class="muted" style="font-size:11px">offline</span>'}
  </button>
  <div class="menu-wrap">
    <nav class="menu-left">
      <h1 class="wordmark"><span class="g">GRADE</span> <span class="k">2K</span></h1>
      <p class="tag">Your class. Your ratings. Your court.</p>
      ${ITEMS.filter(it => (!it.online || isConfigured()) && (!it.signedIn || getMode() === 'cloud') && (it.nav !== '#/create' || canCreatePlayers())).map((it, i) => it.soon
        ? `<button class="menu-item disabled" aria-disabled="true" title="${esc(it.soon)}">${esc(it.label)} <span class="pill soon">${esc(it.soon)}</span></button>`
        : `<button class="menu-item" data-nav="${it.nav}" ${i === 0 ? 'autofocus' : ''}>${esc(it.label)}</button>`).join('')}
      <div class="menu-foot">Stage 1 · ${count} player${count === 1 ? '' : 's'} · ${online ? 'saved to your Supabase account' : 'saved in this browser only'}</div>
    </nav>
    <section class="menu-right">
      <div class="menu-hero" id="hero"></div>
      <div class="menu-feature">
        ${me ? playerCard(me, { mine: true, clickable: true }) : `
          <div class="panel">
            <h2>Start here</h2>
            ${canCreatePlayers() ? `<p class="muted" style="margin-top:0">Create yourself, set your ratings, then take the court in Play Now.</p>
            <button class="btn primary" data-nav="#/create">Create a Player</button>` : `<p class="muted" style="margin-top:0">Pick one of the ⭐ official players and take the court.</p>
            <button class="btn primary" data-nav="#/play">Play Now</button>`}
          </div>`}
      </div>
    </section>
  </div>`;
  bindNav(app);
  if (online) isAdmin().then(yes => {
    if (!yes) return;
    const b = document.createElement('button');
    b.className = 'menu-item'; b.textContent = 'Admin Dashboard'; b.onclick = () => { location.hash = '#/admin'; };
    app.querySelector('.menu-foot')?.before(b);
  });
  const offSync = onSyncStatus((st) => { const d = document.getElementById('sync-dot'); if (d) { d.className = `sync-dot ${st}`; d.title = `Cloud save: ${st}`; } });
  app.querySelector('.menu-feature .card')?.addEventListener('click', () => { location.hash = '#/myplayer'; });

  // Decorative spinning ball. Loaded lazily so the menu still works if 3D fails.
  let dispose = null;
  try {
    const { mountHero } = await import('../game/hero.js');
    dispose = mountHero(document.getElementById('hero'));
  } catch (e) { console.warn('Hero 3D unavailable', e); }
  // Friends: online count + requests / invites waiting
  let offSocial = null;
  if (online) import('../cloud/friends.js').then(({ onSocial }) => {
    offSocial = onSocial((st) => {
      const b = app.querySelector('.menu-item[data-nav="#/friends"]'); if (!b) return;
      const on = st.friends.filter(f => f.status !== 'offline').length, waiting = st.requests.filter(r => r.incoming).length + st.invites.length;
      b.innerHTML = `Friends${on ? ` <span class="pill on-pill">${on} online</span>` : ''}${waiting ? ` <span class="badge-n">${waiting}</span>` : ''}`;
    });
  });
  return () => { dispose?.(); offSync(); offSocial?.(); };
}
