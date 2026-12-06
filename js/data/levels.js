// Account leveling: XP earned by playing, levels, rank titles and achievements. Pure data/math.

export const MAX_LEVEL = 99;

/** Total XP needed to reach a level (level 1 = 0 XP). */
export const xpForLevel = (L) => Math.round(150 * Math.pow(Math.max(0, L - 1), 1.5));

export function levelFromXp(xp) {
  let L = 1;
  while (L < MAX_LEVEL && xp >= xpForLevel(L + 1)) L++;
  const cur = xpForLevel(L), next = xpForLevel(Math.min(MAX_LEVEL, L + 1));
  return { level: L, into: xp - cur, need: Math.max(1, next - cur), progress: L >= MAX_LEVEL ? 1 : (xp - cur) / Math.max(1, next - cur) };
}

export const RANKS = [
  { min: 1, name: 'Rookie', color: '#94a3b8' },
  { min: 5, name: 'Prospect', color: '#60a5fa' },
  { min: 10, name: 'Starter', color: '#34d399' },
  { min: 20, name: 'Pro', color: '#facc15' },
  { min: 30, name: 'All-Star', color: '#fb923c' },
  { min: 45, name: 'MVP', color: '#f472b6' },
  { min: 60, name: 'Legend', color: '#c084fc' },
  { min: 80, name: 'Hall of Famer', color: '#fde047' },
];
export const rankFor = (level) => [...RANKS].reverse().find(r => level >= r.min);

/** XP for in-game events. */
export const XP = {
  attempt: 2,
  make: (value, { green = false, dunk = false, streak = 0 } = {}) =>
    value * 10 + (value === 3 ? 5 : 0) + (green ? 15 : 0) + (dunk ? 20 : 0) + (streak >= 3 ? 5 * Math.min(streak, 10) : 0),
  session: 25,
};

/** Achievements checked against lifetime totals (sum of all players + profile). */
export const ACHIEVEMENTS = [
  { id: 'first-bucket', name: 'First Bucket', desc: 'Make your first shot', test: (t) => t.fgm + t.ftm >= 1 },
  { id: 'first-green', name: 'Green Light', desc: 'Hit a perfect release', test: (t) => t.greens >= 1 },
  { id: 'first-dunk', name: 'Posterized', desc: 'Throw down a dunk', test: (t) => t.dunks >= 1 },
  { id: 'heat-check', name: 'Heat Check', desc: 'Make 10 in a row', test: (t) => t.bestStreak >= 10 },
  { id: 'hundred', name: 'Century', desc: 'Score 100 total points', test: (t) => t.pts >= 100 },
  { id: 'thousand', name: 'Bucket Getter', desc: 'Score 1,000 total points', test: (t) => t.pts >= 1000 },
  { id: 'splash-50', name: 'Splash Brother', desc: 'Make 50 threes', test: (t) => t.tpm >= 50 },
  { id: 'green-25', name: 'Lights Out', desc: 'Hit 25 greens', test: (t) => t.greens >= 25 },
  { id: 'level-10', name: 'Starter Status', desc: 'Reach level 10', test: (t) => t.level >= 10 },
  { id: 'level-30', name: 'All-Star', desc: 'Reach level 30', test: (t) => t.level >= 30 },
];

/**
 * Jump-shot forms. Your form improves as you level up:
 *  - every level adds a little to the green window (up to +8% at level 41)
 *  - better forms unlock at certain levels; pick one on your Profile.
 */
export const FORMS = [
  { id: 'standard', name: 'Standard Form', level: 1, desc: 'Balanced, reliable release.', form: { window: 1, dark: 1, speed: 1 } },
  { id: 'quick', name: 'Quick Trigger', level: 8, desc: 'Meter fills 6% faster — get it off before the defense arrives.', form: { window: 1, dark: 1, speed: 0.94 } },
  { id: 'smooth', name: 'Smooth Stroke', level: 15, desc: 'Light green window 6% wider.', form: { window: 1.06, dark: 1, speed: 1 } },
  { id: 'pure', name: 'Pure Form', level: 25, desc: 'Dark green (auto make) window 10% wider.', form: { window: 1, dark: 1.1, speed: 1 } },
  { id: 'signature', name: 'Signature Jumper', level: 40, desc: '+5% light green, +8% dark green, 4% faster.', form: { window: 1.05, dark: 1.08, speed: 0.96 } },
];
export const levelFormBonus = (level) => 1 + Math.min(0.08, (level - 1) * 0.002);

/**
 * Form upgrades: every level-up earns 1 form point to spend on your jump shot (max 10 per skill).
 */
export const FORM_SKILLS = [
  { id: 'release', name: 'Quick Release', desc: 'Meter fills 0.6% faster per point', max: 10 },
  { id: 'window', name: 'Green Window', desc: 'Light green 1% wider per point', max: 10 },
  { id: 'dark', name: 'Dark Green', desc: 'Dark green (auto make) 1.2% wider per point', max: 10 },
  { id: 'height', name: 'High Release', desc: 'Release point higher — 2% harder to block per point', max: 10 },
  { id: 'range', name: 'Deep Range', desc: 'Distance penalty starts 6 cm farther out per point', max: 10 },
];
export const formPoints = (profile) => {
  const level = levelFromXp(profile.xp || 0).level;
  const spent = Object.values(profile.formUpgrades || {}).reduce((s, v) => s + v, 0);
  return { total: level - 1, spent, left: Math.max(0, level - 1 - spent) };
};

/** The form multipliers the shot meter should use for this profile. */
export function activeForm(profile) {
  const level = levelFromXp(profile.xp || 0).level;
  const chosen = FORMS.find(f => f.id === profile.shotForm && level >= f.level) || FORMS[0];
  const b = levelFormBonus(level);
  const u = profile.formUpgrades || {};
  return {
    id: chosen.id, name: chosen.name, levelBonus: b,
    // everything together tops out around +20% light green / +20% dark green: ratings still decide who can shoot
    window: Math.min(1.2, chosen.form.window * b * (1 + 0.01 * (u.window || 0))),
    dark: Math.min(1.2, chosen.form.dark * (1 + 0.012 * (u.dark || 0))),   // its own boost (the light-green boost is NOT stacked on top)
    speed: Math.max(0.9, chosen.form.speed * (1 - 0.006 * (u.release || 0))),
    releaseLift: 0.01 * (u.height || 0),             // meters higher release point
    blockMult: Math.max(0.8, 1 - 0.02 * (u.height || 0)),
    range: 0.06 * (u.range || 0),                     // meters before distance starts to hurt
  };
}

// ---------------- Dribble moves ----------------
// dur = seconds for an average handler · burst = speed of the push · cd = cooldown after the move
// protect = how hard it is to strip during the move (lower = safer) · ankle = chance to break a defender
export const DRIBBLE_MOVES = {
  cross:    { name: 'Crossover',         key: 'cross',    dur: 0.32, burst: 1.15, switchHand: true,  ankle: 0.05, cd: 0.35, protect: 1.1 },
  btl:      { name: 'Between the Legs',  key: 'btl',      dur: 0.38, burst: 0.95, switchHand: true,  ankle: 0.03, cd: 0.35, protect: 0.7 },
  btb:      { name: 'Behind the Back',   key: 'btb',      dur: 0.42, burst: 0.95, switchHand: true,  ankle: 0.04, cd: 0.40, protect: 0.55 },
  hesi:     { name: 'Hesitation',        key: 'hesi',     dur: 0.55, burst: 1.15, switchHand: false, ankle: 0.07, cd: 0.45, protect: 0.9 },
  spin:     { name: 'Spin Move',         key: 'spin',     dur: 0.55, burst: 1.0,  switchHand: false, ankle: 0.05, cd: 0.60, protect: 0.5 },
  // T: a spin where the ball keeps bouncing — pound it, swing it around, catch it in the other hand
  dspin:    { name: 'Spin Dribble',      key: 'dspin',    dur: 0.6,  burst: 1.05, switchHand: true,  ankle: 0.05, cd: 0.55, protect: 0.6 },
  stepback: { name: 'Step-Back',         key: 'stepback', dur: 0.42, burst: 1.0,  switchHand: false, ankle: 0.03, cd: 0.60, protect: 0.8 },
};

// ---------------- Finish packages ----------------
// level = account level needed; req = minimum ratings. chance = make-chance change; xp = bonus XP on a make.
export const LAYUP_PACKAGES = [
  { id: 'standard', name: 'Standard Layup', level: 1, desc: 'Simple and reliable.', chance: 0, xp: 0 },
  { id: 'euro', name: 'Euro Step', level: 5, desc: 'Sidestep the defender: contests hurt 40% less.', chance: 0, xp: 5, coverMult: 0.6 },
  { id: 'reverse', name: 'Reverse Layup', level: 12, desc: 'Use the rim to protect it: half as likely to be blocked.', chance: -0.02, xp: 8, blockMult: 0.5 },
  { id: 'floater', name: 'Floater', level: 18, desc: 'Finish from up to 15 ft over bigger defenders.', chance: -0.03, xp: 8, range: 4.6, coverMult: 0.65 },
  { id: 'fingerroll', name: 'Finger Roll', level: 25, desc: 'Silky touch: +6% make chance.', chance: 0.06, xp: 6 },
];
export const DUNK_PACKAGES = [
  { id: 'twohand', name: 'Two-Hand Flush', level: 1, req: {}, desc: 'Strong and safe.', chance: 0.03, xp: 0 },
  { id: 'tomahawk', name: 'Tomahawk', level: 8, req: { drivingDunk: 65 }, desc: 'Cock it back and hammer it.', chance: 0, xp: 10 },
  { id: 'windmill', name: 'Windmill', level: 16, req: { vertical: 75, drivingDunk: 70 }, desc: 'Full arm windmill.', chance: -0.04, xp: 20 },
  { id: 'reverse', name: 'Reverse Jam', level: 22, req: { drivingDunk: 75 }, desc: 'Turn and throw it down backwards.', chance: -0.03, xp: 18 },
  { id: '360', name: '360', level: 32, req: { vertical: 82, drivingDunk: 82 }, desc: 'Full spin in the air.', chance: -0.06, xp: 30 },
  { id: 'btl', name: 'Between the Legs', level: 45, req: { vertical: 88, drivingDunk: 88 }, desc: 'The showstopper.', chance: -0.08, xp: 40 },
];
export const meetsReq = (attrs, req = {}) => Object.entries(req).every(([k, v]) => (attrs?.[k] ?? 0) >= v);

/** Which packages this profile/player has equipped (falls back to the best unlocked one it qualifies for). */
export function activePackages(profile, attrs) {
  const level = levelFromXp(profile.xp || 0).level;
  const lay = LAYUP_PACKAGES.find(p => p.id === profile.layupPkg && level >= p.level) || LAYUP_PACKAGES[0];
  const dunk = DUNK_PACKAGES.find(p => p.id === profile.dunkPkg && level >= p.level && meetsReq(attrs, p.req)) || DUNK_PACKAGES[0];
  return { layup: lay.id, dunk: dunk.id };
}
/** CPU players: pick a random package their ratings (and a pretend level) allow. */
export function cpuPackages(attrs, level, rng = Math.random) {
  const lays = LAYUP_PACKAGES.filter(p => p.level <= level);
  const dunks = DUNK_PACKAGES.filter(p => p.level <= level && meetsReq(attrs, p.req));
  return { layup: lays[Math.floor(rng() * lays.length)].id, dunk: dunks[Math.floor(rng() * dunks.length)].id };
}
