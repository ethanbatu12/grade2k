// Tiny hash router. Each screen exports render(app, params) and may return a cleanup function.
import { renderMenu } from './ui/menu.js';
import { renderDatabase } from './ui/database.js';
import { renderCreator } from './ui/creator.js';
import { renderMyPlayer } from './ui/myplayer.js';
import { renderStats } from './ui/stats.js';
import { renderSettings } from './ui/settings.js';
import { renderPlaySetup } from './ui/play.js';
import { renderLogin } from './ui/login.js';
import { confirmModal } from './ui/common.js';
import { renderRescue } from './ui/rescue.js';
import { renderOnlineMenu, renderLobby, renderOnlineGame } from './ui/onlineplay.js';
import { renderFriends, renderUserPage } from './ui/friends.js';
import { mountSocial } from './ui/social.js';
import { renderCareer, renderCareerNew, renderCareerPlay, renderHighlights, renderReplay, renderAnnouncerAdmin } from './ui/mycareer.js';
import { renderProfile } from './ui/profile.js';
import { renderMixamo } from './ui/mixamo.js';
import { renderCharacters } from './ui/characters.js';
import { renderKotc, renderKotcCpu, renderKotcCourt, renderKotcPlay, renderKotcOnline, renderKotcRecords, renderKotcLeaderboard } from './ui/kotc.js';
import { preloadMixamoBody } from './game/mixamo.js';
import { renderGlobal, renderPlayerPage, renderAdmin, renderResetPassword } from './ui/online.js';
import { getMode, setMode, isConfigured, currentUser } from './cloud/cloud.js';
import { startSync } from './cloud/sync.js';
import { setNamespace } from './store.js';

const routes = [
  [/^#\/login$/, renderLogin],
  [/^#\/profile$/, renderProfile],
  [/^#\/mixamo$/, renderMixamo],
  [/^#\/characters$/, renderCharacters],
  [/^#\/kotc$/, renderKotc],
  [/^#\/kotc\/cpu$/, renderKotcCpu],
  [/^#\/kotc\/court$/, renderKotcCourt],
  [/^#\/kotc\/play(\/\w+)?$/, renderKotcPlay],
  [/^#\/kotc\/online$/, renderKotcOnline],
  [/^#\/kotc\/records$/, renderKotcRecords],
  [/^#\/kotc\/leaderboard$/, renderKotcLeaderboard],
  [/^#\/global$/, renderGlobal],
  [/^#\/player\/([\w-]+)$/, renderPlayerPage],
  [/^#\/admin$/, renderAdmin],
  [/^#\/admin\/announcer$/, renderAnnouncerAdmin],
  [/^#\/career$/, renderCareer],
  [/^#\/career\/new$/, renderCareerNew],
  [/^#\/career\/play$/, renderCareerPlay],
  [/^#\/highlights$/, renderHighlights],
  [/^#\/replay\/([\w-]+)$/, renderReplay],
  [/^#\/reset-password$/, renderResetPassword],
  [/^#\/rescue$/, renderRescue],
  [/^#\/online$/, renderOnlineMenu],
  [/^#\/friends$/, renderFriends],
  [/^#\/user\/([0-9a-f-]{36})$/, renderUserPage],
  [/^#\/room\/([A-Za-z0-9]{4,6})$/, renderLobby],
  [/^#\/online\/play$/, renderOnlineGame],
  [/^#?\/?$/, renderMenu],
  [/^#\/play$/, renderPlaySetup],
  [/^#\/game\/([\w-]+)$/, (app, m) => import('./game/game.js').then(mod => mod.startGame(app, m[1]))],
  [/^#\/db$/, renderDatabase],
  [/^#\/create$/, (app) => renderCreator(app, null)],
  [/^#\/edit\/([\w-]+)$/, (app, m) => renderCreator(app, m[1])],
  [/^#\/myplayer$/, renderMyPlayer],
  [/^#\/stats$/, renderStats],
  [/^#\/settings$/, renderSettings],
];

const app = document.getElementById('app');
let cleanup = null;
let currentHash = location.hash || '#/';
// A screen can set window.__leaveGuard = async () => boolean to stop navigation (e.g. unsaved changes).
window.__leaveGuard = null;

async function route() {
  if (window.__leaveGuard && (location.hash || '#/') !== currentHash) {
    const target = location.hash;
    history.replaceState(null, '', currentHash); // stay put while we ask
    if (!(await window.__leaveGuard())) return;
    window.__leaveGuard = null;
    history.replaceState(null, '', target);
  }
  // login comes first: until you sign in or pick offline, every screen goes to the login page
  if (!getMode() && location.hash !== '#/login' && location.hash !== '#/reset-password' && location.hash !== '#/rescue') { history.replaceState(null, '', '#/login'); }
  currentHash = location.hash || '#/';
  if (typeof cleanup === 'function') { try { cleanup(); } catch (e) { console.error(e); } }
  cleanup = null;
  document.getElementById('modal-root').innerHTML = '';
  app.innerHTML = '';
  window.scrollTo(0, 0);
  const hash = location.hash || '#/';
  for (const [re, fn] of routes) {
    const m = hash.match(re);
    if (m) {
      try {
        cleanup = await fn(app, m);
      } catch (e) {
        console.error(e);
        app.innerHTML = `<div class="screen"><div class="panel"><h2>Something went wrong</h2><p class="muted">${String(e.message || e)}</p><button class="btn" onclick="location.hash='#/'">Back to menu</button></div></div>`;
      }
      return;
    }
  }
  location.hash = '#/';
}

window.addEventListener('hashchange', route);

// Restore a signed-in session (or offline mode) before showing anything.
async function boot() {
  app.innerHTML = '<div class="loading">Loading…</div>';
  // Coming back from an email link (confirm account / reset password)? Let Supabase read it first.
  const fromEmail = /access_token=|type=(recovery|signup)|[?&]code=/.test(location.hash + location.search);
  const recovery = /type=recovery/.test(location.hash + location.search);
  if (fromEmail && isConfigured()) {
    try {
      const user = await currentUser();
      if (user) setMode('cloud');
    } catch (e) { console.warn(e); }
    history.replaceState(null, '', location.pathname + (recovery ? '#/reset-password' : '#/'));
  }
  const mode = getMode();
  if (mode === 'cloud') {
    let user = null;
    try { if (isConfigured()) user = await currentUser(); } catch (e) { console.warn(e); }
    if (user) { setNamespace(user.id); startSync(user, { askImport: (n) => confirmModal('Bring your players along?', `This computer has ${n} player${n === 1 ? '' : 's'} that aren't in your account yet. Copy them in so they're saved online?`, 'Copy them in', false) }).then(() => { if (location.hash === '#/' || location.hash === '') route(); }); }
    else setMode(null); // session expired → sign in again
  } else {
    setNamespace(null);
  }
  route();
}
mountSocial(); // friend-request / game-invite pop-ups on every screen
boot();
setTimeout(preloadMixamoBody, 1500);
