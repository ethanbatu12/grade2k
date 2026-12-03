// Profile: account, level + XP, jump-shot form, lifetime stats, achievements and recent sessions.
import { getProfile, saveProfile, lifetimeTotals, getPlayer, getMyPlayerId, setNamespace, displayName } from '../store.js';
import { levelFromXp, rankFor, xpForLevel, ACHIEVEMENTS, FORMS, activeForm, XP, FORM_SKILLS, formPoints, LAYUP_PACKAGES, DUNK_PACKAGES, meetsReq, activePackages } from '../data/levels.js';
import { getMode, setMode, signOut, currentUser, isConfigured } from '../cloud/cloud.js';
import { stopSync, onSyncStatus, flush } from '../cloud/sync.js';
import { topbar, bindNav, esc, $, $$, avatarHtml, toast, confirmModal } from './common.js';

const pct = (m, a) => a ? `${((m / a) * 100).toFixed(1)}%` : '—';
const n = (v) => Number(v || 0).toLocaleString();
const when = (t) => { const d = new Date(t); return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); };

export async function renderProfile(app) {
  const online = getMode() === 'cloud';
  let email = '';
  if (online) { try { email = (await currentUser())?.email || ''; } catch {} }

  const draw = () => {
    const prof = getProfile();
    const lv = levelFromXp(prof.xp);
    const rank = rankFor(lv.level);
    const t = lifetimeTotals();
    const me = getMyPlayerId() ? getPlayer(getMyPlayerId()) : null;
    const form = activeForm(prof);
    const nextForm = FORMS.find(f => f.level > lv.level);
    const pts = formPoints(prof);
    const pkgs = activePackages(prof, me?.attributes);
    app.innerHTML = `
    <div class="screen">
      ${topbar('Profile', online ? '<span class="muted" style="font-size:13px"><span class="sync-dot" id="sync-dot"></span> <span id="sync-txt"></span></span>' : '')}
      <section class="panel">
        <div class="prof-head">
          ${me ? avatarHtml(me) : `<div class="avatar" style="background:${rank.color}">${esc((prof.displayName || '?')[0].toUpperCase())}</div>`}
          <div style="flex:1;min-width:220px">
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
              <input class="input" id="dn" value="${esc(prof.displayName)}" placeholder="Your display name" maxlength="24" style="font-family:var(--display);font-size:26px;font-weight:800;max-width:320px">
              <button class="btn small" id="save-dn">Save name</button>
            </div>
            <p class="muted" style="margin:8px 0 0;font-size:13px">
              ${online ? `Signed in as <b>${esc(email)}</b> · saved to your Supabase account` : 'Offline profile · saved in this browser only'}
              ${me ? ` · MyPLAYER: <b>${esc(displayName(me))}</b>` : ''}
            </p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${online ? '<button class="btn" id="signout">Sign out</button>' : `<button class="btn primary" id="go-online">${isConfigured() ? 'Sign in to save online' : 'Set up online saving'}</button>`}
          </div>
        </div>
      </section>

      <div class="two-col" style="margin-top:18px">
        <section class="panel">
          <h2>Level</h2>
          <div style="display:flex;align-items:flex-end;gap:16px;margin-bottom:12px">
            <div class="lvl-big" style="color:${rank.color}">${lv.level}</div>
            <div><div style="font-family:var(--display);font-size:24px;font-weight:800;color:${rank.color};text-transform:uppercase">${rank.name}</div>
            <div class="muted" style="font-size:13px">${n(prof.xp)} XP total</div></div>
          </div>
          <div class="xpbar"><i style="width:${(lv.progress * 100).toFixed(1)}%"></i></div>
          <p class="muted" style="font-size:13px;margin:8px 0 14px">${lv.level >= 99 ? 'Max level!' : `${n(lv.need - lv.into)} XP to level ${lv.level + 1}`}</p>
          <h3 style="font-family:var(--display);text-transform:uppercase;margin:0 0 6px;font-size:16px;color:var(--accent2)">How to earn XP</h3>
          <ul class="muted" style="font-size:13px;line-height:1.7;margin:0;padding-left:18px">
            <li>Every shot you take: +${XP.attempt}</li>
            <li>Makes: +10 per point (+5 more on threes)</li>
            <li>Green release: +15 · Dunk: +20 · 3+ in a row: +5 per make in the streak</li>
            <li>Finish a session with at least one shot: +${XP.session}</li>
          </ul>
        </section>

        <section class="panel">
          <h2>Jump-shot form</h2>
          <p class="muted" style="font-size:13px;margin-top:-6px">Your form gets better as you level up: right now your green windows are <b>+${((form.levelBonus - 1) * 100).toFixed(1)}%</b> wider from your level alone. Unlock new forms below.</p>
          <div style="display:flex;flex-direction:column;gap:8px" id="forms">
            ${FORMS.map(f => {
              const locked = lv.level < f.level;
              return `<div class="form-opt ${form.id === f.id ? 'on' : ''} ${locked ? 'locked' : ''}" data-f="${f.id}" ${locked ? 'aria-disabled="true"' : ''}>
                <div><b>${esc(f.name)}</b><div class="muted" style="font-size:12px">${esc(f.desc)}</div></div>
                <span class="pill ${locked ? 'soon' : ''}" style="${locked ? '' : 'background:var(--accent);color:#160800'}">${locked ? `Level ${f.level}` : form.id === f.id ? 'Equipped' : 'Equip'}</span>
              </div>`;
            }).join('')}
          </div>
          ${nextForm ? `<p class="muted" style="font-size:12px;margin:10px 0 0">Next unlock: <b>${esc(nextForm.name)}</b> at level ${nextForm.level} (${n(xpForLevel(nextForm.level) - prof.xp)} XP away).</p>` : ''}
        </section>
      </div>

      <div class="two-col" style="margin-top:18px">
        <section class="panel">
          <h2 style="display:flex;justify-content:space-between;align-items:center">Form upgrades <span class="pill" style="background:var(--accent);color:#160800">${pts.left} point${pts.left === 1 ? '' : 's'} to spend</span></h2>
          <p class="muted" style="font-size:13px;margin-top:-6px">You earn 1 form point every time you level up. Spend them to improve your jump shot.</p>
          <div id="skills" style="display:flex;flex-direction:column;gap:10px">
            ${FORM_SKILLS.map(sk => { const v = (prof.formUpgrades || {})[sk.id] || 0; return `
              <div class="kb-row" style="gap:12px">
                <div style="flex:1;min-width:0"><b>${esc(sk.name)}</b> <span class="muted" style="font-size:12px">${v}/${sk.max}</span><div class="muted" style="font-size:12px">${esc(sk.desc)}</div>
                  <div class="xpbar" style="height:6px;margin-top:6px"><i style="width:${v / sk.max * 100}%"></i></div></div>
                <button class="btn small" data-up="${sk.id}" ${pts.left > 0 && v < sk.max ? '' : 'disabled'}>+1</button>
              </div>`; }).join('')}
          </div>
          <div style="margin-top:10px"><button class="btn small" id="respec" ${pts.spent ? '' : 'disabled'}>Reset points</button></div>
        </section>
        <section class="panel">
          <h2>Finishing packages</h2>
          <p class="muted" style="font-size:13px;margin-top:-6px">Unlock by level. Dunks also need ${me ? `<b>${esc(displayName(me))}</b>'s` : "your MyPLAYER's"} dunk ratings. Flashier = more XP, a little riskier.</p>
          <h3 style="font-family:var(--display);text-transform:uppercase;margin:6px 0;font-size:16px;color:var(--accent2)">Layups</h3>
          <div style="display:flex;flex-direction:column;gap:6px" id="lay">${LAYUP_PACKAGES.map(pk => pkgRow(pk, lv.level >= pk.level, pk.level > lv.level ? `Level ${pk.level}` : '', pkgs.layup === pk.id)).join('')}</div>
          <h3 style="font-family:var(--display);text-transform:uppercase;margin:14px 0 6px;font-size:16px;color:var(--accent2)">Dunks</h3>
          <div style="display:flex;flex-direction:column;gap:6px" id="dunk">${DUNK_PACKAGES.map(pk => {
            const lvOk = lv.level >= pk.level, rOk = meetsReq(me?.attributes, pk.req);
            const why = !lvOk ? `Level ${pk.level}` : !rOk ? Object.entries(pk.req).map(([k, v]) => `${k === 'vertical' ? 'Vertical' : 'Driving Dunk'} ${v}`).join(' + ') : '';
            return pkgRow(pk, lvOk && rOk, why, pkgs.dunk === pk.id);
          }).join('')}</div>
        </section>
      </div>

      <section class="panel" style="margin-top:18px">
        <h2>Lifetime stats <span class="muted" style="font-size:14px">(all your players)</span></h2>
        <div class="lb-grid" style="grid-template-columns:repeat(auto-fill,minmax(130px,1fr));margin:0">
          ${[['Points', n(t.pts)], ['FG', `${n(t.fgm)}/${n(t.fga)}`], ['FG%', pct(t.fgm, t.fga)], ['3PT', `${n(t.tpm)}/${n(t.tpa)}`], ['3P%', pct(t.tpm, t.tpa)], ['FT', `${n(t.ftm)}/${n(t.fta)}`], ['FT%', pct(t.ftm, t.fta)],
             ['Greens', n(t.greens)], ['Dunks', n(t.dunks)], ['Layups', n(t.layups)], ['Best streak', n(t.bestStreak)], ['1v1 record', `${n(t.wins)}-${n((t.games || 0) - (t.wins || 0))}`], ['Rebounds', n(t.reb)], ['Steals', n(t.stl)], ['Blocks', n(t.blk)], ['Sessions', n((prof.sessions || []).length)]]
            .map(([k, v]) => `<div class="panel" style="padding:12px"><div class="muted" style="font-size:11px;text-transform:uppercase;letter-spacing:.5px">${k}</div><div style="font-family:var(--display);font-weight:800;font-size:28px">${v}</div></div>`).join('')}
        </div>
        <p class="muted" style="font-size:12px;margin:10px 0 0">Per-player numbers and leaderboards are on <a href="#/stats">Stats &amp; Leaderboards</a>.</p>
      </section>

      <section class="panel" style="margin-top:18px">
        <h2>Achievements <span class="muted" style="font-size:14px">(${Object.keys(prof.achievements || {}).length}/${ACHIEVEMENTS.length})</span></h2>
        <div class="lb-grid" style="grid-template-columns:repeat(auto-fill,minmax(230px,1fr));margin:0">
          ${ACHIEVEMENTS.map(a => { const got = prof.achievements?.[a.id]; return `<div class="ach ${got ? '' : 'locked'}"><div class="ico">${got ? '★' : '?'}</div><div><b>${esc(a.name)}</b><div class="muted" style="font-size:12px">${esc(a.desc)}${got ? ` · ${new Date(got).toLocaleDateString()}` : ''}</div></div></div>`; }).join('')}
        </div>
      </section>

      <section class="panel" style="margin-top:18px">
        <h2>Recent sessions</h2>
        ${(prof.sessions || []).length ? `<div class="table-scroll"><table class="tbl"><thead><tr><th>When</th><th>Player</th><th>Mode</th><th class="num">PTS</th><th class="num">FG</th><th class="num">3PT</th><th class="num">FT</th><th class="num">Greens</th><th class="num">Dunks</th><th class="num">XP</th><th class="num">Time</th></tr></thead><tbody>
          ${prof.sessions.map(s => `<tr><td>${when(s.at)}</td><td>${esc(s.playerName || '')}</td><td>${s.mode === '1v1' ? `1v1 vs ${esc(s.opponent || 'CPU')} <b style="color:${s.result === 'W' ? '#4ade80' : '#f87171'}">${s.result || ''}</b>` : s.mode === 'defender' ? 'vs defender' : 'Shootaround'}</td><td class="num">${s.pts || 0}</td><td class="num">${s.fgm || 0}/${s.fga || 0}</td><td class="num">${s.tpm || 0}/${s.tpa || 0}</td><td class="num">${s.ftm || 0}/${s.fta || 0}</td><td class="num">${s.greens || 0}</td><td class="num">${s.dunks || 0}</td><td class="num">+${s.xp || 0}</td><td class="num">${Math.max(1, Math.round((s.seconds || 0) / 60))} min</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="muted">No sessions yet — go to Play Now.</p>'}
      </section>
    </div>`;
    bindNav(app);

    $('#save-dn', app).onclick = () => { const p = getProfile(); p.displayName = $('#dn', app).value.trim(); saveProfile(p); toast('Name saved'); };
    $('#skills', app).onclick = (e) => {
      const b = e.target.closest('[data-up]'); if (!b) return;
      const p = getProfile(); const fp = formPoints(p); if (fp.left <= 0) return;
      p.formUpgrades = { ...(p.formUpgrades || {}) }; p.formUpgrades[b.dataset.up] = (p.formUpgrades[b.dataset.up] || 0) + 1;
      saveProfile(p); draw();
    };
    $('#respec', app).onclick = () => { const p = getProfile(); p.formUpgrades = {}; saveProfile(p); toast('Form points refunded'); draw(); };
    const pick = (id, key) => $(id, app).onclick = (e) => {
      const el = e.target.closest('.form-opt'); if (!el || el.classList.contains('locked')) return;
      const p = getProfile(); p[key] = el.dataset.f; saveProfile(p); toast(`${el.querySelector('b').textContent} equipped`); draw();
    };
    pick('#lay', 'layupPkg'); pick('#dunk', 'dunkPkg');
    $('#forms', app).onclick = (e) => {
      const el = e.target.closest('.form-opt'); if (!el || el.classList.contains('locked')) return;
      const p = getProfile(); p.shotForm = el.dataset.f; saveProfile(p); toast(`${FORMS.find(f => f.id === el.dataset.f).name} equipped`); draw();
    };
    $('#signout', app)?.addEventListener('click', async () => {
      if (!(await confirmModal('Sign out?', 'Your data stays saved in your account. Sign back in any time.', 'Sign out', false))) return;
      flush(); stopSync(); await signOut(); setMode(null); setNamespace(null); location.hash = '#/login';
    });
    $('#go-online', app)?.addEventListener('click', () => { setMode(null); location.hash = '#/login'; });
    const dot = $('#sync-dot', app), txt = $('#sync-txt', app);
    offSync?.();
    if (dot) offSync = onSyncStatus((st) => { dot.className = `sync-dot ${st}`; txt.textContent = { saved: 'All changes saved', saving: 'Saving…', pending: 'Saving…', loading: 'Loading…', error: 'Not saved — retrying', offline: 'Offline — will save when back online', off: '' }[st] || st; });
  };
  let offSync = null;
  draw();
  return () => offSync?.();
}

function pkgRow(pk, unlocked, why, on) {
  return `<div class="form-opt ${on ? 'on' : ''} ${unlocked ? '' : 'locked'}" data-f="${pk.id}">
    <div><b>${esc(pk.name)}</b><div class="muted" style="font-size:12px">${esc(pk.desc)}${pk.xp ? ` · +${pk.xp} XP per make` : ''}</div></div>
    <span class="pill ${unlocked ? '' : 'soon'}" style="${unlocked ? 'background:var(--accent);color:#160800' : ''}">${!unlocked ? esc(why) : on ? 'Equipped' : 'Equip'}</span></div>`;
}
