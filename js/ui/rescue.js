// #/rescue — finds every Grade 2K save in this browser (guest + any account that was signed in here)
// and lets you download all their players in one backup file, or copy them into the save you're using now.
import { esc, toast } from './common.js';
import { getNamespace, setNamespace, peekSave, getSaveBlob, importAll } from '../store.js';
import { mergeSaves } from '../cloud/sync.js';
import { normalizeUrl } from '../cloud/cloud.js';

const atobSafe = (x) => { try { return atob(x.replace(/-/g, '+').replace(/_/g, '/')); } catch { return ''; } };

function findSaves() {
  const slots = new Set(['']);
  for (const k of Object.keys(localStorage)) {
    const m = k.match(/^grade2k\.u_(.+)\.(players|stats|profile|settings|me)\.v1$/);
    if (m) slots.add(m[1]);
  }
  return [...slots].map(id => {
    const blob = peekSave(id || null);
    return { id, label: id ? `Account save ${id.slice(0, 8)}…` : 'Guest save (no account)', blob, players: blob.players || [] };
  });
}

export function renderRescue(app) {
  const draw = () => {
    const saves = findSaves();
    const all = saves.reduce((acc, s) => mergeSaves(acc, s.blob), {});
    const total = (all.players || []).length;
    app.innerHTML = `
    <div class="screen">
      <div class="topbar"><button class="back" onclick="location.hash='#/'">← Menu</button><h1>Find my players</h1></div>
      <div class="panel">
        <p class="muted" style="margin-top:0">Every Grade 2K save in <b>this browser</b> at <b>${esc(location.host)}</b>:</p>
        ${saves.map(s => `<div style="padding:8px 0;border-bottom:1px solid var(--line)"><b>${esc(s.label)}</b> — ${s.players.length} player${s.players.length === 1 ? '' : 's'}
          <div class="muted" style="font-size:13px">${s.players.map(p => esc(p.nickname || p.name || 'Unnamed')).join(', ') || '—'}</div></div>`).join('')}
        <p style="margin:14px 0 0"><b>${total}</b> different player${total === 1 ? '' : 's'} in total.</p>
        <div class="row" style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px">
          <button class="btn primary" id="dl" ${total ? '' : 'disabled'}>Download all ${total} in one backup file</button>
          <button class="btn" id="merge" ${total ? '' : 'disabled'}>Copy all into the save I'm using now</button>
        </div>
        <p class="muted" style="font-size:12px;margin:10px 0 0">Nothing is deleted. If your players aren't listed here, they were made at a different address or in a different browser.</p>
      </div>
      <div class="panel">
        <h2>Get players from an OLD Supabase project</h2>
        <p class="muted" style="margin-top:0">If you made players while signed in to an older project, they're saved there. Enter that old project's details and the account you used — this only <b>reads</b> your save and downloads it as a backup file.</p>
        <form id="old" autocomplete="off">
          <div class="field"><label for="ou">Old project URL (or its supabase.com/dashboard/project/… address)</label><input class="input" id="ou" required placeholder="https://xxxx.supabase.co"></div>
          <div class="field"><label for="ok">Old project's publishable / anon key</label><input class="input" id="ok" required placeholder="sb_publishable_… or eyJ…"></div>
          <div class="field"><label for="oe">Email you used there</label><input class="input" id="oe" type="email" required></div>
          <div class="field"><label for="op">Password you used there</label><input class="input" id="op" type="password" required></div>
          <p class="login-msg" id="omsg" role="status"></p>
          <button class="btn primary">Find my players there</button>
        </form>
      </div>
    </div>`;
    app.querySelector('#old').onsubmit = async (e) => {
      e.preventDefault();
      const msg = app.querySelector('#omsg');
      const say = (t, ok = false) => { msg.textContent = t; msg.className = `login-msg ${ok ? 'ok' : 'err'}`; };
      const key = app.querySelector('#ok').value.trim();
      if (/^sb_secret_/.test(key) || /service_role/.test(atobSafe(key.split('.')[1] || ''))) { say('That\'s a SECRET key — use the publishable / anon key instead.'); return; }
      say('Signing in to the old project…', true);
      try {
        const { createClient } = await import('@supabase/supabase-js');
        const c = createClient(normalizeUrl(app.querySelector('#ou').value), key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'grade2k.rescue' } });
        const { data: auth, error } = await c.auth.signInWithPassword({ email: app.querySelector('#oe').value.trim(), password: app.querySelector('#op').value });
        if (error) throw error;
        const uid = auth.user.id;
        let found = {};
        for (const table of ['grade2k_saves', 'saves']) {
          const r = await c.from(table).select('data').eq('user_id', uid).maybeSingle();
          if (!r.error && r.data?.data) found = mergeSaves(found, r.data.data);
        }
        await c.auth.signOut().catch(() => {});
        const n = (found.players || []).length;
        if (!n) { say('Signed in, but there are no saved players in that project for this account.'); return; }
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([JSON.stringify({ ...found, app: 'grade2k', me: found.myplayer, exportedAt: new Date().toISOString() })], { type: 'application/json' }));
        a.download = `grade2k-old-project-${n}-players.json`;
        document.body.appendChild(a); a.click(); a.remove();
        say(`Found ${n} players: ${found.players.map(p => p.nickname || p.name).join(', ')}. Saved to Downloads as a backup file.`, true);
      } catch (err) { say(err.message || String(err)); }
    };
    app.querySelector('#dl').onclick = () => {
      const data = { ...all, app: 'grade2k', exportedAt: new Date().toISOString() };
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
      a.download = `grade2k-all-players-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a); a.click(); a.remove();
      toast('Backup downloaded — check your Downloads folder');
    };
    app.querySelector('#merge').onclick = () => {
      const cur = getNamespace();
      const merged = mergeSaves(getSaveBlob(), all);
      importAll(JSON.stringify({ ...merged, app: 'grade2k', me: merged.myplayer })); // (also triggers an online save when signed in)
      toast(`Copied — this save now has ${(merged.players || []).length} players`);
      setNamespace(cur ? cur.replace(/^u_|\.$/g, '') : null);
      draw();
    };
  };
  draw();
}
