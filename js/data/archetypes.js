// The 8 archetypes. Each one scores a player's attributes; the best score wins.
const avg = (...v) => v.reduce((s, x) => s + x, 0) / v.length;
const spread = (...v) => Math.max(...v) - Math.min(...v);

export const ARCHETYPES = [
  {
    id: 'sharpshooter', name: 'Sharpshooter', color: '#38bdf8',
    desc: 'Lives behind the arc. Elite three-point and mid-range touch.',
    score: (a) => a.threePoint * 0.5 + a.midRange * 0.3 + a.freeThrow * 0.2,
    pos: { PG: 1, SG: 3, SF: 1, PF: -3, C: -6 },
  },
  {
    id: 'slashing-playmaker', name: 'Slashing Playmaker', color: '#f472b6',
    desc: 'Attacks the rim and finds teammates on the way.',
    score: (a) => avg(a.drivingLayup, a.ballHandle, a.passAccuracy, a.speedWithBall),
    pos: { PG: 3, SG: 1, SF: 0, PF: -4, C: -8 },
  },
  {
    id: 'three-level-scorer', name: '3-Level Scorer', color: '#facc15',
    desc: 'Scores at the rim, from mid-range and from deep.',
    score: (a) => {
      const inside = avg(a.closeShot, a.drivingLayup);
      return avg(inside, a.midRange, a.threePoint) - spread(inside, a.midRange, a.threePoint) * 0.35;
    },
    pos: { PG: 0, SG: 2, SF: 2, PF: 0, C: -5 },
  },
  {
    id: 'lockdown-defender', name: 'Lockdown Defender', color: '#a78bfa',
    desc: 'Smothers ball handlers and jumps passing lanes.',
    score: (a) => a.perimeterDefense * 0.4 + a.steal * 0.3 + a.interiorDefense * 0.15 + a.block * 0.15,
    pos: { PG: 0, SG: 1, SF: 2, PF: 0, C: -3 },
  },
  {
    id: 'glass-cleaner', name: 'Glass Cleaner', color: '#34d399',
    desc: 'Owns the paint and every rebound that comes off the rim.',
    score: (a) => a.offRebound * 0.35 + a.defRebound * 0.35 + a.interiorDefense * 0.15 + a.strength * 0.15,
    pos: { PG: -8, SG: -6, SF: -2, PF: 3, C: 5 },
  },
  {
    id: 'athletic-finisher', name: 'Athletic Finisher', color: '#fb923c',
    desc: 'Explosive leaper who finishes above the rim.',
    score: (a) => a.drivingDunk * 0.35 + a.vertical * 0.25 + a.speed * 0.2 + a.drivingLayup * 0.2,
    pos: { PG: -2, SG: 1, SF: 2, PF: 1, C: -1 },
  },
  {
    id: 'two-way-guard', name: 'Two-Way Guard', color: '#f87171',
    desc: 'Scores and handles on offense, locks up on defense.',
    score: (a) => {
      const o = avg(a.threePoint, a.ballHandle, a.midRange);
      const d = avg(a.perimeterDefense, a.steal);
      return avg(o, d) - Math.abs(o - d) * 0.4;
    },
    pos: { PG: 3, SG: 3, SF: -1, PF: -6, C: -10 },
  },
  {
    id: 'point-forward', name: 'Point Forward', color: '#2dd4bf',
    desc: 'A forward who runs the offense with big-guard skills.',
    score: (a, p) => {
      const base = a.passAccuracy * 0.35 + a.ballHandle * 0.3 + a.defRebound * 0.15 + a.strength * 0.2;
      const tall = (p.heightIn || 78) >= 79 ? 3 : -4; // needs some size
      return base + tall;
    },
    pos: { PG: -6, SG: -3, SF: 3, PF: 3, C: -2 },
  },
];

export const ARCHETYPE_BY_ID = Object.fromEntries(ARCHETYPES.map(a => [a.id, a]));

/** Returns archetypes ranked best-first for a player. */
export function rankArchetypes(player) {
  const a = player.attributes;
  return ARCHETYPES
    .map(t => ({ ...t, value: t.score(a, player) + (t.pos[player.position] ?? 0) }))
    .sort((x, y) => y.value - x.value);
}

/** The archetype shown for a player: their manual pick, or the best auto match. */
export function getArchetype(player) {
  if (player.archetypeOverride && ARCHETYPE_BY_ID[player.archetypeOverride]) {
    return ARCHETYPE_BY_ID[player.archetypeOverride];
  }
  return rankArchetypes(player)[0];
}
