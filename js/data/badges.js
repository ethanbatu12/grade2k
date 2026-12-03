// Badges are earned automatically from attributes.
// `active: true` means the badge already changes gameplay in Stage 1.

export const TIERS = [
  { id: 'bronze', name: 'Bronze',      min: 70, level: 1, color: '#cd7f32' },
  { id: 'silver', name: 'Silver',      min: 78, level: 2, color: '#cbd5e1' },
  { id: 'gold',   name: 'Gold',        min: 86, level: 3, color: '#fbbf24' },
  { id: 'hof',    name: 'Hall of Fame', min: 93, level: 4, color: '#c084fc' },
];

export const BADGES = [
  { id: 'splash-zone',    name: 'Splash Zone',     cat: 'Shooting',   attrs: ['threePoint'],               active: true,  effect: 'Higher make chance on threes' },
  { id: 'mid-maestro',    name: 'Mid Maestro',     cat: 'Shooting',   attrs: ['midRange'],                 active: true,  effect: 'Higher make chance on mid-range jumpers' },
  { id: 'charity-stripe', name: 'Charity Stripe',  cat: 'Shooting',   attrs: ['freeThrow'],                active: true,  effect: 'Higher free-throw make chance' },
  { id: 'quick-trigger',  name: 'Quick Trigger',   cat: 'Shooting',   attrs: ['threePoint', 'midRange'],   active: true,  effect: 'Wider green release window on jumpers' },
  { id: 'soft-touch',     name: 'Soft Touch',      cat: 'Finishing',  attrs: ['closeShot', 'drivingLayup'], active: true, effect: 'Higher make chance on layups and close shots' },
  { id: 'rim-wrecker',    name: 'Rim Wrecker',     cat: 'Finishing',  attrs: ['drivingDunk', 'standingDunk'], active: true, effect: 'More reliable dunks' },
  { id: 'sky-walker',     name: 'Sky Walker',      cat: 'Physicals',  attrs: ['vertical'],                 active: true,  effect: 'Jumps higher' },
  { id: 'jet-pack',       name: 'Jet Pack',        cat: 'Physicals',  attrs: ['speed', 'acceleration'],    active: true,  effect: 'Faster top speed and burst' },
  { id: 'iron-lungs',     name: 'Iron Lungs',      cat: 'Physicals',  attrs: ['stamina'],                  active: true,  effect: 'Sprint energy drains slower' },
  { id: 'handles-for-days', name: 'Handles for Days', cat: 'Playmaking', attrs: ['ballHandle'],           active: false, effect: 'Dribble moves (Stage 2)' },
  { id: 'court-vision',   name: 'Court Vision',    cat: 'Playmaking', attrs: ['passAccuracy'],             active: false, effect: 'Passing (Stage 2)' },
  { id: 'shadow',         name: 'Shadow',          cat: 'Defense',    attrs: ['perimeterDefense'],         active: false, effect: 'On-ball defense (Stage 2)' },
  { id: 'quick-hands',    name: 'Quick Hands',     cat: 'Defense',    attrs: ['steal'],                    active: false, effect: 'Steals (Stage 2)' },
  { id: 'rim-guardian',   name: 'Rim Guardian',    cat: 'Defense',    attrs: ['block', 'interiorDefense'], active: false, effect: 'Shot blocking (Stage 2)' },
  { id: 'board-boss',     name: 'Board Boss',      cat: 'Rebounding', attrs: ['offRebound', 'defRebound'], active: false, effect: 'Rebounding (Stage 2)' },
  { id: 'bully-ball',     name: 'Bully Ball',      cat: 'Physicals',  attrs: ['strength'],                 active: false, effect: 'Post play and contact (Stage 2)' },
];

export const BADGE_BY_ID = Object.fromEntries(BADGES.map(b => [b.id, b]));

/** List of { badge, tier } a player has earned, best tier first. */
export function getBadges(player) {
  const out = [];
  for (const b of BADGES) {
    const v = b.attrs.reduce((s, k) => s + (player.attributes[k] ?? 0), 0) / b.attrs.length;
    let tier = null;
    for (const t of TIERS) if (v >= t.min) tier = t;
    if (tier) out.push({ badge: b, tier });
  }
  return out.sort((x, y) => y.tier.level - x.tier.level);
}

/** Tier level 0-4 of one badge for a player (0 = not earned). */
export function badgeLevel(player, badgeId) {
  const hit = getBadges(player).find(x => x.badge.id === badgeId);
  return hit ? hit.tier.level : 0;
}
