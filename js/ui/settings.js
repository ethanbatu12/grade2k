import { getSettings, saveSettings, DEFAULT_KEYBINDS, KEYBIND_LABELS, exportAll, importAll, clearAll } from '../store.js';
import { topbar, bindNav, esc, $, $$, keyLabel, toast, confirmModal } from './common.js';
import { getMode } from '../cloud/cloud.js';

export function renderSettings(app) {
  const s = getSettings();
  let listening = null; // action currently waiting for a key

  app.innerHTML = `
  <div class="screen">
    ${topbar('Settings')}
    <div class="two-col">
      <section class="panel">
        <h2>Controls</h2>
        <p class="muted" style="font-size:13px;margin-top:-6px">Click a binding, then press any key or mouse button. Esc cancels. Esc always pauses in-game.</p>
        <div id="kb"></div>
        <div style="margin-top:14px"><button class="btn small" id="kb-reset">Reset to defaults</button></div>
      </section>
      <div class="sections">
        <section class="panel">
          <h2>Game</h2>
          <div class="set-row"><span>Sound volume</span><input type="range" min="0" max="1" step="0.05" id="vol" value="${s.volume}" style="max-width:180px"></div>
          <div class="set-row"><span>🎙️ Announcer (spoken commentary)</span><input type="checkbox" id="ann" ${s.announcer !== false ? 'checked' : ''}></div>
          <div class="set-row"><span>Announcer volume <button class="btn small" id="annTest" type="button">Test</button></span><input type="range" min="0" max="1" step="0.05" id="annVol" value="${s.announcerVolume ?? 0.9}" style="max-width:180px"></div>
          <div class="set-row"><span>Announcer voice</span><select class="input" id="annVoice" style="max-width:260px"><option value="">Most natural (automatic)</option></select></div>
          <p class="muted" style="font-size:12px;margin:0 0 6px">Voices come from your browser. The most human ones: <b>Microsoft Edge</b> "Natural" voices (best), Mac "Enhanced"/"Premium" voices (download them in System Settings → Accessibility → Spoken Content → System voice → Manage Voices), or Chrome's "Google" voices.</p>
          <div class="set-row"><span>Camera distance</span>
            <div class="seg" id="cam" style="min-width:220px">${['close', 'default', 'far'].map(v => `<button data-v="${v}" class="${s.cameraDistance === v ? 'on' : ''}">${v[0].toUpperCase() + v.slice(1)}</button>`).join('')}</div></div>
          <div class="set-row"><span>Show make % with shot feedback</span><input type="checkbox" id="details" ${s.showShotDetails ? 'checked' : ''}></div>
          <div class="set-row"><span>Shift-lock mouse sensitivity</span><input type="range" min="0.3" max="2.5" step="0.1" id="sens" value="${s.mouseSens || 1}" style="max-width:180px"></div>
          <div class="set-row"><span>Show controls overlay at start</span><input type="checkbox" id="showctl" ${s.showControls ? 'checked' : ''}></div>
        </section>
        <section class="panel">
          <h2>Graphics</h2>
          <div class="set-row"><span>Quality</span>
            <div class="seg" id="quality" style="min-width:160px">${['high', 'low'].map(v => `<button data-v="${v}" class="${s.quality === v ? 'on' : ''}">${v[0].toUpperCase() + v.slice(1)}</button>`).join('')}</div></div>
          <div class="set-row"><span>Shadows</span><input type="checkbox" id="shadows" ${s.shadows ? 'checked' : ''}></div>
          <p class="muted" style="font-size:12px;margin:10px 0 0">Choose Low if the game feels choppy on an older Mac.</p>
        </section>
        <section class="panel">
          <h2>Account</h2>
          <p class="muted" style="font-size:13px;margin-top:-6px">${getMode() === 'cloud' ? 'Signed in — everything is saved to your Supabase account and on this device.' : 'Offline — everything is saved in this browser only.'}</p>
          <button class="btn small" data-nav="#/profile">${getMode() === 'cloud' ? 'Profile & sign out' : 'Profile & sign in'}</button>
        </section>
        <section class="panel">
          <h2>Your data</h2>
          <p class="muted" style="font-size:13px;margin-top:-6px">Players, photos and stats live only in this browser. Back them up to a file to move them to another browser.</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn small" id="export">Download backup</button>
            <label class="btn small" style="margin:0">Restore backup<input type="file" id="import" accept="application/json,.json" hidden></label>
            <button class="btn small danger" id="wipe">Erase everything</button>
          </div>
        </section>
      </div>
    </div>
  </div>`;
  bindNav(app);

  const save = () => saveSettings(s);
  const drawKb = () => {
    $('#kb', app).innerHTML = Object.keys(DEFAULT_KEYBINDS).filter(a => KEYBIND_LABELS[a]).map(a => `
      <div class="kb-row"><span>${esc(KEYBIND_LABELS[a])}</span>
      <button class="btn small key ${listening === a ? 'listening' : ''}" data-a="${a}">${listening === a ? 'Press a key…' : esc(keyLabel(s.keybinds[a]))}</button></div>`).join('');
  };
  drawKb();

  const assign = (code) => {
    const action = listening;
    listening = null;
    // If another action already uses this input, swap so nothing is left unbound twice.
    const clash = Object.keys(s.keybinds).find(k => k !== action && s.keybinds[k] === code);
    if (clash) { s.keybinds[clash] = s.keybinds[action]; toast(`Swapped with "${KEYBIND_LABELS[clash]}"`); }
    s.keybinds[action] = code;
    save(); drawKb();
  };
  const onKey = (e) => {
    if (!listening) return;
    e.preventDefault(); e.stopPropagation();
    if (e.code === 'Escape') { listening = null; drawKb(); return; }
    assign(e.code);
  };
  const onMouse = (e) => {
    if (!listening) return;
    if (e.target.closest?.('.key')?.dataset.a === listening && e.button === 0 && e.detail === 0) return;
    e.preventDefault(); e.stopPropagation();
    assign(`Mouse${e.button}`);
  };
  const noMenu = (e) => { if (listening) e.preventDefault(); };
  $('#kb', app).addEventListener('click', (e) => {
    const b = e.target.closest('[data-a]');
    if (!b || listening) return;
    e.stopPropagation();
    // wait a tick so this click doesn't bind itself
    setTimeout(() => { listening = b.dataset.a; drawKb(); }, 0);
  });
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('mousedown', onMouse, true);
  window.addEventListener('contextmenu', noMenu, true);

  $('#kb-reset', app).onclick = () => { s.keybinds = { ...DEFAULT_KEYBINDS }; save(); drawKb(); toast('Controls reset'); };
  $('#vol', app).oninput = (e) => { s.volume = Number(e.target.value); save(); };
  $('#ann', app).onchange = (e) => { s.announcer = e.target.checked; save(); };
  $('#annVol', app).oninput = (e) => { s.announcerVolume = Number(e.target.value); save(); };
  import('../game/announcer.js').then(({ englishVoices, voiceScore, setAnnouncerVoice }) => {
    const fill = () => {
      const sel = $('#annVoice', app); if (!sel) return;
      const vs = englishVoices();
      sel.innerHTML = '<option value="">Most natural (automatic)</option>' + vs.map(v => `<option value="${esc(v.name)}" ${s.announcerVoice === v.name ? 'selected' : ''}>${voiceScore(v) >= 70 ? '⭐ ' : ''}${esc(v.name)} (${esc(v.lang)})</option>`).join('');
    };
    fill(); speechSynthesis?.addEventListener?.('voiceschanged', fill);
    $('#annVoice', app).onchange = (e) => { s.announcerVoice = e.target.value || null; save(); setAnnouncerVoice(s.announcerVoice); };
  }).catch(() => {});
  $('#annTest', app).onclick = async () => {
    const { Announcer, announcerSupported } = await import('../game/announcer.js');
    if (!announcerSupported()) { toast('This browser can\'t speak — try Chrome, Edge or Safari'); return; }
    const a = new Announcer({ who: () => null, teamName: () => '', volume: s.announcerVolume ?? 0.9 });
    a.say('Bang! From downtown! The announcer is ready to go.', 3, 1.6);
    setTimeout(() => a.dispose(), 6000);
  };
  $('#sens', app).oninput = (e) => { s.mouseSens = Number(e.target.value); save(); };
  $('#details', app).onchange = (e) => { s.showShotDetails = e.target.checked; save(); };
  $('#showctl', app).onchange = (e) => { s.showControls = e.target.checked; save(); };
  $('#shadows', app).onchange = (e) => { s.shadows = e.target.checked; save(); };
  for (const [id, key] of [['cam', 'cameraDistance'], ['quality', 'quality']]) {
    $(`#${id}`, app).addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      $$('button', $(`#${id}`, app)).forEach(x => x.classList.toggle('on', x === b));
      s[key] = b.dataset.v; save();
    });
  }

  $('#export', app).onclick = () => {
    const blob = new Blob([exportAll()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `grade2k-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $('#import', app).onchange = async (e) => {
    const f = e.target.files?.[0]; if (!f) return;
    try {
      const text = await f.text();
      if (await confirmModal('Restore backup?', 'This replaces the players, stats and settings in this browser with the ones in the file.', 'Restore', false)) {
        importAll(text); toast('Backup restored'); renderSettings(app);
      }
    } catch (err) { toast(err.message || 'That file could not be read'); }
    e.target.value = '';
  };
  $('#wipe', app).onclick = async () => {
    const msg = getMode() === 'cloud'
      ? 'Deletes every player, photo, stat, XP and setting from your online account AND this browser. Download a backup first if you might want them back.'
      : 'Deletes every player, photo, stat, XP and setting from this browser. Download a backup first if you might want them back.';
    if (await confirmModal('Erase everything?', msg, 'Erase')) {
      clearAll(); toast('All data erased'); location.hash = '#/';
    }
  };

  return () => {
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('mousedown', onMouse, true);
    window.removeEventListener('contextmenu', noMenu, true);
  };
}
