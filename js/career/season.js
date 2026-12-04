// MyCareer season rules (pure logic, no UI): the league, the schedule, simulating the other games,
// standings, playoffs, your per-game performance grade, achievements and XP.
//
// The league: 8 teams. Your team = your official player (the star) + CPU teammates.
// Every other team is led by two of the other official players + CPU teammates.
// Regular season: play every other team once (7 games). Top 4 make the playoffs:
// semifinal (1 v 4, 2 v 3) → championship. Official players always keep their real ratings.
import { calcOverall } from '../data/attributes.js';
import { levelFromXp, FORMS, LAYUP_PACKAGES, DUNK_PACKAGES, meetsReq } from '../data/levels.js';

export const FORMATS = {
  '3v3': { mode: '3v3', label: '3v3 half court', size: 3, to: 15, desc: 'Fast games to 15 · make it take it' },
  '5v5': { mode: '5v5', label: '5v5 full court', size: 5, quarterLen: 120, desc: '4 × 2-minute quarters · fouls & free throws' },
};
export const DIFFS = { rookie: 'Rookie', pro: 'Pro', allstar: 'All-Star', hof: 'Hall of Fame' };

const CITY = ['Brooklyn', 'Riverside', 'Lakeview', 'Downtown', 'Harbor', 'Westfield', 'Northgate', 'Summit'];
const MASCOT = ['Ballers', 'Hoopers', 'Kings', 'Flight', 'Storm', 'Ice', 'Royals', 'Blaze'];
const COLORS = ['#1d4ed8', '#dc2626', '#16a34a', '#9333ea', '#ea580c', '#0891b2', '#ca8a04', '#db2777'];

const rand = (seed) => { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); };
const shuffle = (arr, r) => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
export const ovr = (p) => p.overall || calcOverall(p.attributes, p.position);

/** A brand-new career for one official player. */
export function newCareer({ player, officials, format = '3v3', diff = 'pro', userName = 'You' }) {
  const id = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  return {
    id, version: 1, playerId: player.id, playerName: player.nickname || player.name, format, diff, userName,
    createdAt: Date.now(), updatedAt: Date.now(),
    prog: { xp: 0, shotForm: null, formUpgrades: {}, layupPkg: null, dunkPkg: null },
    totals: emptyLine(), games: 0, wins: 0, losses: 0,
    records: { pts: 0, reb: 0, ast: 0, stl: 0, blk: 0, tpm: 0 },
    achievements: {},              // id -> time unlocked
    titles: 0, seasonsPlayed: 0,
    history: [],                   // finished seasons: { n, record, finish, avg }
    season: newSeason(1, player, officials, seed()),
  };
}
const seed = () => Math.floor(Math.random() * 1e9);

export function newSeason(n, player, officials, s) {
  const r = rand(s);
  const others = shuffle(officials.filter(o => o.id !== player.id), r);
  const teams = [{ id: 'T0', name: `${CITY[0]} ${MASCOT[0]}`, color: COLORS[0], mine: true, stars: [player.id] }];
  const city = shuffle(CITY.slice(1), r), masc = shuffle(MASCOT.slice(1), r);
  for (let i = 0; i < 7; i++) teams.push({ id: `T${i + 1}`, name: `${city[i]} ${masc[i]}`, color: COLORS[i + 1], mine: false, stars: others.slice(i * 2, i * 2 + 2).map(o => o.id) });
  // round robin (circle method): 7 weeks, every team plays once a week
  const ids = teams.map(t => t.id), weeks = [];
  for (let w = 0; w < 7; w++) {
    const games = [];
    for (let i = 0; i < 4; i++) { const a = ids[i], b = ids[7 - i]; games.push(w % 2 ? { home: b, away: a } : { home: a, away: b }); }
    weeks.push(games);
    ids.splice(1, 0, ids.pop()); // rotate everyone but the first
  }
  return { n, seed: s, teams, week: 0, phase: 'regular', weeks: weeks.map(g => ({ games: g.map(x => ({ ...x, score: null })) })), playoffs: null,
    stats: emptyLine(), games: [], champion: null, done: false, playerStats: {} };
}

export const emptyLine = () => ({ g: 0, pts: 0, reb: 0, ast: 0, stl: 0, blk: 0, tov: 0, fgm: 0, fga: 0, tpm: 0, tpa: 0, ftm: 0, fta: 0, dunks: 0, ankles: 0, gameWinners: 0 });

export const teamById = (season, id) => season.teams.find(t => t.id === id);
export const myTeam = (season) => season.teams.find(t => t.mine);

/** My next game (or null when the season is over). */
export function nextGame(season) {
  if (season.done) return null;
  if (season.phase === 'regular') {
    const g = season.weeks[season.week]?.games.find(x => teamById(season, x.home).mine || teamById(season, x.away).mine);
    return g ? { ...g, round: `Week ${season.week + 1}`, stage: 'regular' } : null;
  }
  const po = season.playoffs;
  const round = po.rounds[po.round];
  const g = round?.games.find(x => !x.score && (teamById(season, x.home).mine || teamById(season, x.away).mine));
  return g ? { ...g, round: round.name, stage: 'playoffs' } : null;
}

/** Team strength (for simulating CPU-vs-CPU games): stars' overalls + the CPU difficulty. */
function strength(season, team, officialsById, diff) {
  const base = { rookie: 58, pro: 68, allstar: 78, hof: 86 }[diff] ?? 68;
  const stars = team.stars.map(id => ovr(officialsById[id] || { overall: base }));
  return (stars.reduce((s, x) => s + x, 0) + base * Math.max(0, 3 - stars.length)) / Math.max(3, stars.length);
}
/** Add one game line to a player's season stats. */
export function addPlayerLine(season, playerId, line) {
  season.playerStats ||= {};
  const t = season.playerStats[playerId] ||= emptyLine();
  addLine(t, { ...line, g: 1 });
}
/**
 * A simulated game's box score for the official players on both teams: their share of the team's points
 * comes from their ratings (scorers score, bigs rebound, playmakers pass, defenders get stops).
 */
function simStarLines(season, g, officialsById, r, fmt) {
  const big = fmt === '5v5' ? 1.6 : 1;
  for (const [teamId, pts] of [[g.home, g.score[0]], [g.away, g.score[1]]]) {
    const team = teamById(season, teamId); if (!team || team.mine) continue;
    const stars = team.stars.map(id => officialsById[id]).filter(Boolean);
    const scoreW = (p) => { const a = p.attributes; return Math.max(1, (a.threePoint + a.midRange + a.closeShot + a.drivingLayup) / 4 - 40); };
    const total = stars.reduce((s, p) => s + scoreW(p), 0) + (fmt === '5v5' ? 90 : 30); // CPU teammates take the rest
    for (const p of stars) {
      const a = p.attributes;
      const share = scoreW(p) / total * (0.8 + r() * 0.4);
      let pts1 = Math.round(pts * share);
      const tpm = Math.min(Math.floor(pts1 / 3), Math.round(pts1 * (a.threePoint / 99) * 0.12 * (0.5 + r())));
      const fgm = Math.max(0, Math.round((pts1 - tpm * 3) / 2) + tpm);
      pts1 = (fgm - tpm) * 2 + tpm * 3;
      const fga = fgm + Math.round(fgm * (0.6 + r() * 0.6) * (110 - (a.midRange + a.closeShot) / 2) / 50);
      const n = (k, w) => Math.max(0, Math.round(((a[k] ?? 60) - 45) / 55 * w * big * (0.5 + r())));
      addPlayerLine(season, p.id, { pts: pts1, fgm, fga, tpm, tpa: tpm + Math.round(tpm * (0.4 + r())), reb: n('defRebound', 4) + n('offRebound', 2), ast: n('passAccuracy', 3), stl: n('steal', 1.4), blk: n('block', 1.2), tov: Math.round(r() * 2) });
    }
  }
}
function simScore(a, b, r, fmt) {
  const top = fmt === '5v5' ? 44 : 15;
  const pa = 1 / (1 + Math.exp(-(a - b) / 6));
  const aWins = r() < pa;
  if (fmt === '5v5') {
    const w = Math.round(top + r() * 14), l = Math.max(10, w - 1 - Math.round(r() * 12));
    return aWins ? [w, l] : [l, w];
  }
  const l = Math.max(3, Math.round(top - 2 - r() * 9));
  return aWins ? [top + (l >= top - 1 ? 1 : 0), l] : [l, top + (l >= top - 1 ? 1 : 0)];
}

/** Record my game's result, simulate everyone else's games that week/round, and move the season forward. */
export function recordMyGame(career, game, result, officialsById) {
  const season = career.season;
  const r = rand(season.seed + season.games.length * 97 + 13);
  const mine = (x) => teamById(season, x.home).mine || teamById(season, x.away).mine;
  const iAmHome = teamById(season, game.home).mine;
  const score = iAmHome ? [result.myScore, result.oppScore] : [result.oppScore, result.myScore];
  if (season.phase === 'regular') {
    const wk = season.weeks[season.week];
    for (const g of wk.games) {
      if (mine(g)) g.score = score;
      else { g.score = simScore(strength(season, teamById(season, g.home), officialsById, career.diff), strength(season, teamById(season, g.away), officialsById, career.diff), r, career.format); simStarLines(season, g, officialsById, r, career.format); }
    }
    season.week++;
    if (season.week >= season.weeks.length) startPlayoffs(season);
  } else {
    const po = season.playoffs, round = po.rounds[po.round];
    for (const g of round.games) {
      if (g.score) continue;
      if (mine(g)) g.score = score;
      else { g.score = simScore(strength(season, teamById(season, g.home), officialsById, career.diff), strength(season, teamById(season, g.away), officialsById, career.diff), r, career.format); simStarLines(season, g, officialsById, r, career.format); }
    }
    advancePlayoffs(season);
  }
  return season;
}

export function standings(season) {
  const rows = Object.fromEntries(season.teams.map(t => [t.id, { team: t, w: 0, l: 0, pf: 0, pa: 0 }]));
  for (const wk of season.weeks) for (const g of wk.games) {
    if (!g.score) continue;
    const [h, a] = g.score, H = rows[g.home], A = rows[g.away];
    H.pf += h; H.pa += a; A.pf += a; A.pa += h;
    if (h > a) { H.w++; A.l++; } else { A.w++; H.l++; }
  }
  return Object.values(rows).sort((x, y) => (y.w - x.w) || ((y.pf - y.pa) - (x.pf - x.pa)) || (y.pf - x.pf));
}

function startPlayoffs(season) {
  const top = standings(season).slice(0, 4).map(r => r.team.id);
  season.phase = 'playoffs';
  season.playoffs = { seeds: top, round: 0, rounds: [{ name: 'Semifinal', games: [{ home: top[0], away: top[3], score: null }, { home: top[1], away: top[2], score: null }] }] };
  const me = myTeam(season).id;
  if (!top.includes(me)) {
    // missed the playoffs: the rest of the playoffs gets simulated when you finish the season
    season.missedPlayoffs = true;
  }
}
function advancePlayoffs(season) {
  const po = season.playoffs, round = po.rounds[po.round];
  if (round.games.some(g => !g.score)) return;
  const winners = round.games.map(g => (g.score[0] > g.score[1] ? g.home : g.away));
  if (round.name === 'Semifinal') { po.rounds.push({ name: 'Championship', games: [{ home: winners[0], away: winners[1], score: null }] }); po.round++; }
  else { season.champion = winners[0]; season.done = true; season.phase = 'done'; }
  const me = myTeam(season).id;
  if (!season.done && !po.rounds[po.round].games.some(g => g.home === me || g.away === me)) season.eliminated = true;
}
/** Simulate whatever is left (after you're eliminated or missed the playoffs). */
export function simRest(career, officialsById) {
  const season = career.season, r = rand(season.seed + 999);
  let guard = 10;
  while (!season.done && guard--) {
    const po = season.playoffs; if (!po) break;
    for (const g of po.rounds[po.round].games) if (!g.score) { g.score = simScore(strength(season, teamById(season, g.home), officialsById, career.diff), strength(season, teamById(season, g.away), officialsById, career.diff), r, career.format); simStarLines(season, g, officialsById, r, career.format); }
    advancePlayoffs(season);
  }
}
export const iAmOut = (season) => !!(season.missedPlayoffs || season.eliminated);

// ---------------- your performance ----------------
/** Game score → letter grade (scaled for the format). */
export function performance(line, format, won) {
  const gs = line.pts + 0.4 * line.fgm - 0.7 * line.fga - 0.4 * (line.fta - line.ftm) + 0.7 * line.reb + 0.7 * line.ast + line.stl + 0.7 * line.blk - line.tov + (won ? 2 : 0);
  const per = format === '5v5' ? gs / 1.2 : gs;
  const scale = [[22, 'A+'], [17, 'A'], [14, 'A-'], [11, 'B+'], [9, 'B'], [7, 'B-'], [5, 'C+'], [3, 'C'], [1, 'C-'], [-1, 'D'], [-99, 'F']];
  const grade = scale.find(([min]) => per >= min)[1];
  return { score: Math.round(gs * 10) / 10, grade };
}
export function xpForGame(line, won, grade, stage) {
  const g = { 'A+': 160, A: 130, 'A-': 110, 'B+': 95, B: 80, 'B-': 70, 'C+': 60, C: 50, 'C-': 40, D: 30, F: 20 }[grade] || 40;
  return Math.round(g + (won ? 80 : 25) + line.pts * 2 + line.ast * 4 + (line.reb + line.stl + line.blk) * 3 + (stage === 'playoffs' ? 60 : 0));
}

// ---------------- achievements ----------------
export const ACHIEVEMENTS = [
  { id: 'debut', name: 'Welcome to the League', desc: 'Play your first career game', xp: 50, test: (c) => c.games >= 1 },
  { id: 'firstWin', name: 'First W', desc: 'Win your first career game', xp: 75, test: (c) => c.wins >= 1 },
  { id: 'pts20', name: 'Bucket Getter', desc: 'Score 20+ in a game', xp: 120, test: (c, l) => l && l.pts >= 20 },
  { id: 'pts30', name: 'Thirty Piece', desc: 'Score 30+ in a game', xp: 250, test: (c, l) => l && l.pts >= 30 },
  { id: 'dbldbl', name: 'Double-Double', desc: '10+ in two stats in one game', xp: 150, test: (c, l) => l && ['pts', 'reb', 'ast', 'stl', 'blk'].filter(k => l[k] >= 10).length >= 2 },
  { id: 'tripdbl', name: 'Triple-Double', desc: '10+ in three stats in one game', xp: 400, test: (c, l) => l && ['pts', 'reb', 'ast', 'stl', 'blk'].filter(k => l[k] >= 10).length >= 3 },
  { id: 'threes5', name: 'Splash Brother', desc: 'Make 5 threes in a game', xp: 150, test: (c, l) => l && l.tpm >= 5 },
  { id: 'lock5', name: 'Pickpocket', desc: '4+ steals in a game', xp: 120, test: (c, l) => l && l.stl >= 4 },
  { id: 'swat5', name: 'Not In My House', desc: '4+ blocks in a game', xp: 120, test: (c, l) => l && l.blk >= 4 },
  { id: 'dish8', name: 'Floor General', desc: '8+ assists in a game', xp: 120, test: (c, l) => l && l.ast >= 8 },
  { id: 'perfect', name: 'Perfect Night', desc: '100% shooting on 6+ shots', xp: 150, test: (c, l) => l && l.fga >= 6 && l.fgm === l.fga },
  { id: 'gradeA', name: 'Straight A\'s', desc: 'Get an A+ performance grade', xp: 150, test: (c, l, g) => g === 'A+' },
  { id: 'winner', name: 'Clutch Gene', desc: 'Hit a game-winning shot', xp: 200, test: (c) => c.totals.gameWinners >= 1 },
  { id: 'ankles5', name: 'Ankle Collector', desc: 'Break 5 ankles in your career', xp: 150, test: (c) => c.totals.ankles >= 5 },
  { id: 'dunks10', name: 'Poster Child', desc: '10 career dunks', xp: 150, test: (c) => c.totals.dunks >= 10 },
  { id: 'pts500', name: '500 Club', desc: '500 career points', xp: 300, test: (c) => c.totals.pts >= 500 },
  { id: 'wins10', name: 'Winner', desc: '10 career wins', xp: 250, test: (c) => c.wins >= 10 },
  { id: 'playoffs', name: 'Postseason Bound', desc: 'Make the playoffs', xp: 200, test: (c) => c.season.phase !== 'regular' && !c.season.missedPlayoffs },
  { id: 'unbeaten', name: 'Perfect Season', desc: 'Go 7-0 in the regular season', xp: 400, test: (c) => c.season.phase !== 'regular' && standings(c.season).find(r => r.team.mine)?.l === 0 },
  { id: 'champ', name: 'Champion', desc: 'Win the championship', xp: 600, test: (c) => c.season.champion && teamById(c.season, c.season.champion)?.mine },
  { id: 'dynasty', name: 'Dynasty', desc: 'Win 3 championships', xp: 1000, test: (c) => c.titles >= 3 },
  { id: 'reel', name: 'Highlight Reel', desc: 'Save 10 favorite highlights', xp: 150, test: (c) => (c.favorites || 0) >= 10 },
];
/** Check achievements; returns the newly unlocked ones (and adds their XP). */
export function checkAchievements(career, line = null, grade = null) {
  const got = [];
  for (const a of ACHIEVEMENTS) {
    if (career.achievements[a.id]) continue;
    let ok = false; try { ok = !!a.test(career, line, grade); } catch { ok = false; }
    if (ok) { career.achievements[a.id] = Date.now(); career.prog.xp += a.xp; got.push(a); }
  }
  return got;
}

// ---------------- rewards: your jumper and packages unlock as your career levels up ----------------
export function careerLevel(career) { return levelFromXp(career.prog.xp || 0); }
/** Equip the best jumper / layup / dunk package your career level (and ratings) allow. Returns names newly equipped. */
export function equipBest(career, attrs) {
  const L = careerLevel(career).level, p = career.prog, got = [];
  const form = [...FORMS].reverse().find(f => L >= f.level);
  const lay = [...LAYUP_PACKAGES].reverse().find(x => L >= x.level);
  const dunk = [...DUNK_PACKAGES].reverse().find(x => L >= x.level && meetsReq(attrs, x.req));
  if (form && p.shotForm !== form.id) { if (p.shotForm) got.push(form.name); p.shotForm = form.id; }
  if (lay && p.layupPkg !== lay.id) { if (p.layupPkg) got.push(lay.name); p.layupPkg = lay.id; }
  if (dunk && p.dunkPkg !== dunk.id) { if (p.dunkPkg) got.push(dunk.name); p.dunkPkg = dunk.id; }
  return got;
}
export const REWARDS = () => [
  ...FORMS.map(f => ({ level: f.level, kind: 'Jumper', name: f.name, desc: f.desc })),
  ...LAYUP_PACKAGES.map(f => ({ level: f.level, kind: 'Layup package', name: f.name, desc: f.desc })),
  ...DUNK_PACKAGES.map(f => ({ level: f.level, kind: 'Dunk package', name: f.name, desc: f.desc, req: f.req })),
].filter(x => x.level > 1).sort((a, b) => a.level - b.level);

export const addLine = (t, l) => { for (const k of Object.keys(emptyLine())) t[k] = (t[k] || 0) + (l[k] || 0); return t; };
export const avg = (t, k) => (t.g ? (t[k] / t.g).toFixed(1) : '0.0');
/** League leaders: every official player (you included) with their season stats. */
export function leaders(season, officialsById, career) {
  return season.teams.flatMap(t => t.stars.map(id => ({ id, team: t, p: officialsById[id], line: (season.playerStats || {})[id] || (t.mine && id === career.playerId ? season.stats : null) || emptyLine(), mine: t.mine && id === career.playerId })))
    .filter(x => x.p);
}
export const pct = (m, a) => (a ? (m / a * 100).toFixed(1) + '%' : '—');
