// First screen: sign in / create account (Supabase), or play offline. Also hosts the cloud setup guide.
import { esc, $, toast, confirmModal } from './common.js';
import { isConfigured, signIn, signUp, resetPassword, setMode } from '../cloud/cloud.js';
import { startSync, mergeSaves } from '../cloud/sync.js';
import { setNamespace, peekSave, getSaveBlob, applySaveBlob } from '../store.js';

/**
 * Players made while signed in (older versions) live under that account on this computer.
 * When playing as a guest, copy them into the guest save so nothing looks lost. Copies only — nothing is deleted.
 */
export function bringAccountPlayersToGuest() {
  const ids = Object.keys(localStorage)
    .map(k => k.match(/^grade2k\.u_(.+)\.players\.v1$/)).filter(Boolean).map(m => m[1]);
  if (!ids.length) return 0;
  setNamespace(null);
  let merged = getSaveBlob();
  const before = (merged.players || []).length;
  for (const id of ids) merged = mergeSaves(merged, peekSave(id));
  applySaveBlob(merged);
  return (merged.players || []).length - before;
}

export async function afterSignIn(user) {
  setMode('cloud');
  await startSync(user, {
    askImport: (n) => confirmModal('Bring your players along?', `This browser has ${n} player${n === 1 ? '' : 's'} saved offline. Copy them into your account so they're saved online too?`, 'Copy them in', false),
  });
}

export function renderLogin(app) {
  let tab = 'signin';

  const draw = () => {
    app.innerHTML = `
    <div class="login-wrap">
      <div class="login-brand">
        <h1 class="wordmark"><span class="g">GRADE</span> <span class="k">2K</span></h1>
        <p class="tag">Your class. Your ratings. Your court.</p>
      </div>
      <div class="panel login-card">
        <div class="seg" id="tabs" style="margin-bottom:16px">
          <button data-t="signin" class="${tab === 'signin' ? 'on' : ''}">Sign in</button>
          <button data-t="signup" class="${tab === 'signup' ? 'on' : ''}">Create account</button>
        </div>
        <form id="auth" autocomplete="on">
          ${tab === 'signup' ? `<div class="field"><label for="dn">Display name</label><input class="input" id="dn" maxlength="24" placeholder="What your profile shows" autocomplete="nickname"></div>` : ''}
          <div class="field"><label for="em">Email</label><input class="input" id="em" type="email" required autocomplete="email" placeholder="you@example.com"></div>
          <div class="field"><label for="pw">Password</label><input class="input" id="pw" type="password" required minlength="6" autocomplete="${tab === 'signup' ? 'new-password' : 'current-password'}" placeholder="At least 6 characters"></div>
          <p class="login-msg" id="msg" role="status"></p>
          <button class="btn primary" style="width:100%" ${isConfigured() ? '' : 'disabled'}>${tab === 'signup' ? 'Create account' : 'Sign in'}</button>
          ${tab === 'signin' ? '<button type="button" class="linkbtn" id="forgot">Forgot password?</button>' : ''}
        </form>
        ${isConfigured() ? '' : '<p class="muted" style="font-size:13px;margin:12px 0 0">Online accounts aren\'t switched on for this copy yet — play as a guest for now.</p>'}
        <div class="or"><span>or</span></div>
        <button class="btn" id="offline" style="width:100%">Play as guest <span class="muted" style="font-weight:500">· saves in this browser only</span></button>
      </div>

    </div>`;
    bind();
  };

  const msg = (id, text, ok = false) => { const el = $(id, app); el.textContent = text; el.className = `login-msg ${ok ? 'ok' : 'err'}`; };

  const bind = () => {
    $('#tabs', app).onclick = (e) => { const b = e.target.closest('[data-t]'); if (b) { tab = b.dataset.t; draw(); } };
    $('#offline', app).onclick = () => {
      setMode('offline'); setNamespace(null);
      const n = bringAccountPlayersToGuest();
      if (n > 0) toast(`Brought ${n} player${n === 1 ? '' : 's'} from your account onto this computer`);
      location.hash = '#/';
    };


    $('#forgot', app)?.addEventListener('click', async () => {
      const email = $('#em', app).value.trim();
      if (!email) { msg('#msg', 'Type your email above first.'); return; }
      try { await resetPassword(email); msg('#msg', 'Password reset email sent.', true); } catch (e) { msg('#msg', e.message); }
    });
    $('#auth', app).onsubmit = async (e) => {
      e.preventDefault();
      const email = $('#em', app).value.trim(), pw = $('#pw', app).value;
      const btn = $('#auth button.primary', app);
      btn.disabled = true; msg('#msg', tab === 'signup' ? 'Creating account…' : 'Signing in…', true);
      try {
        if (tab === 'signup') {
          const { user, needsConfirm } = await signUp(email, pw, $('#dn', app)?.value.trim());
          if (needsConfirm) { msg('#msg', 'Account made! Check your email for a confirm link, then sign in here.', true); tab = 'signin'; btn.disabled = false; return; }
          await afterSignIn(user);
        } else {
          await afterSignIn(await signIn(email, pw));
        }
        location.hash = '#/';
      } catch (err) {
        msg('#msg', err.message || 'Something went wrong.');
        btn.disabled = false;
      }
    };
  };
  draw();
}

function atobSafe(s) { try { return atob(s.replace(/-/g, '+').replace(/_/g, '/')); } catch { return ''; } }
