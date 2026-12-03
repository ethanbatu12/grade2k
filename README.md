# Grade 2K — Stage 1

A browser basketball game where you create yourself and your classmates as rated players.

## How to open it
Double-click **start-grade2k.command** in this folder. It starts a tiny local web server and opens
http://localhost:8420 in Safari. (Needs an internet connection the first time each session, to load the
3D library and fonts from a CDN.)

Manual way, from Terminal in this folder:

    python3 serve.py

(`serve.py` is a tiny local server that tells the browser not to keep old copies, so updates show up straight away.)

then open http://localhost:8420.

## Accounts & saving
The game uses **one central Supabase project** (yours). Players never set anything up — they just
create an account (email + password) on the login screen.
- **Play as guest** — everything stays in this browser (localStorage).
- **Create account / Sign in** — players, settings, XP, forms and packages save to the account; player builds
  (no photos) are published to the global database; every game is sent to `record_game()` on the server,
  which checks it before it counts toward career stats, wins and leaderboards.
- Pages: **Global Leaderboards** (`#/global`), public player profiles (`#/player/<id>`), **Admin Dashboard** (`#/admin`, admins only),
  and `#/reset-password` for the forgot-password email.

One-time owner setup:
1. Paste your Project URL and **publishable** key into `js/cloud/config.js` (never the secret/service_role key).
2. Supabase → SQL Editor → run `supabase/schema.sql` (safe to re-run).
3. Authentication → URL Configuration → add `http://localhost:8420` and your Vercel URL as redirect URLs.
4. Make yourself admin: run the `insert into public.admins …` line at the bottom of `schema.sql` with your email.

Settings → "Download backup" still saves a JSON file you can restore anywhere.

## Online & team games (Play Online)
- Modes: **1v1, 2v2, 3v3** (half court, make it take it, check at the top after a make/violation/out of bounds,
  take it back past the arc after a stop, first to 11/15/21 win by 2) and **5v5** (full court, teams switch ends at
  halftime, 4 quarters + OT, game clock + 24s shot clock, inbound after a make, reach-in and shooting fouls,
  team fouls/bonus, free throws, 6 fouls = fouled out).
- **T = pass** in team games (to the teammate you point at, favoring open players; lobs over a defender in the lane).
  Quick tap of Shoot = pump fake (you pick up your dribble: then moving = travel, a dribble move = double dribble).
  Jumping with the ball and landing with it = travel.
- Create Private Match → room code + invite link → lobby (teams, switch team, ready, host settings, CPU fill) → play.
  Practice vs CPU (offline) uses the same rules.
- How it works: rooms run on your Supabase project's Realtime (no extra server). The host's browser runs the official
  game; everyone else sends their controls and draws the host's state. Results go to `record_online_match()` on the
  server, which only counts signed-in players who joined that match and checks every stat line and the team totals.
- Ratings are admin-only: friends' players start at 60 everywhere; the admin edits ratings in Admin Dashboard.
- Each player has their own level, XP, jump-shot forms, upgrades and packages.
- Database update for an existing project: run `supabase/update-2026-12.sql` once (safe to re-run).

## Profile & leveling
Every shot earns XP; levels unlock rank titles and better jump-shot forms (bigger green windows / faster release),
and each level adds a little to your green windows on its own. Profile shows lifetime stats, achievements and recent sessions.

## Shooting
Hold E and release in the meter. Light green = high chance; dark green (center) = automatic make.
Both windows shrink with distance and with defender coverage (no defenders until Stage 2, so Shootaround is always "Wide Open").

## Modes
- **Shootaround** — free practice (free-throw line with T).
- **Shootaround + Defender** — a CPU guards you, contests, blocks and steals; the ball always comes back to you.
- **1v1 vs CPU** — half court, 2s and 3s, first to 11/15/21. Loser's ball after a make, take it back past the arc after
  a defensive rebound or steal, 24-second shot clock. Opponent = a generated CPU or any player in your database.
  Difficulty (Rookie → Hall of Fame) sets reaction time and shot timing; the opponent's ratings decide what it's good at.
  On defense: hold Q to guard, R to reach for a steal, Space to contest/block.

## Mixamo
Menu → Mixamo Animations has a step-by-step guide. You download FBX files with your own Adobe account and drop them in;
they're kept in this browser's IndexedDB and used for your player when "Use in games" is on.

## Stack
No build step and no Node needed: plain ES modules + an import map that loads three.js 0.170 from jsDelivr.

## Code map
- `js/data/` — attributes, position-weighted overall, archetypes, badges (pure data/math)
- `js/store.js` — local save (per-account namespaces), players, settings/keybinds, stats, profile/XP, backup
- `js/cloud/` — `cloud.js` (Supabase client, sign-in, setup SQL), `sync.js` (download/merge/upload)
- `js/data/levels.js` — XP rules, levels, ranks, achievements, jump-shot forms
- `js/game/mixamo.js` — Mixamo file storage + FBX character/animation player
- `js/game/ai.js` — CPU player (offense + defense) that outputs the same commands as the keyboard
- `js/game/match.js` — 1v1 rules (score, check ball, take it back, shot clock, win) and defender-practice rules
- `js/ui/` — menu, database, creator, MyPLAYER, stats, settings, play setup
- `js/game/sim.js` — **GameSim**: authoritative state + rules. Takes one command per player per tick.
- `js/game/physics.js` — ball physics (gravity, floor, rim torus, backboard box, net)
- `js/game/ratings.js` — ratings → movement numbers, shot meter, make chance, trajectory solving
- `js/game/input.js` — KeyboardMouseInput → command. Swap for CPU AI (Stage 2) or network input (online).
- `js/game/game.js` — glue: renderer loop, camera, HUD, sound, saving stats
- `js/game/character/` — the players: `rig.js` (19-bone skeleton, sculpted skinned body, head/face/hair, hands, uniform, shoes,
  all generated from each player's height, wingspan, weight, strength and looks), `animator.js` (blended idle/walk/run/sprint,
  jump, jump shot, dribble, layup, dunk, defense; two-bone IK plants feet and puts hands on the ball), `materials.js`, `builder.js`
- `js/game/court.js`, `textures.js`, `hud.js`, `sfx.js` — arena visuals and audio

### Controls (defaults, rebindable in Settings)
WASD move · Shift sprint · Space jump · **hold E to shoot** (driving at the rim, E lays it up or dunks) · G layup/dunk only ·
Z crossover · X hesitation · C step-back · V spin · F behind the back · B between the legs ·
⌘ Cmd (Ctrl on Windows) shift lock on/off · Q defensive stance · R steal · T free-throw line · N camera · H controls · Esc pause

Dribbling depends on ratings: Ball Handling (most), Speed With Ball, Acceleration and overall set dribble speed,
how tight the ball stays, how fast each move is, its cooldown, and how responsive the animation looks.

1v1: first to 11 (win by 2), make it take it. After every basket the ball is dead (nobody can pick it up);
the scorer checks it at the top of the key (press E to check), then play resumes. Stepping on/over the
sideline, baseline or back past half court with the ball is a turnover; a loose ball out of bounds goes
to the team that didn't touch it last.

### Seams for later stages
- New players/AI: add actors to `GameSim` and feed each a command from any `poll()`-style source.
- Online: run `GameSim` on one machine, send commands in and `sim.snapshot()` out.
- How shots work: the release timing + ratings decide a make chance; a make is aimed at the middle of the
  rim and a miss at the rim edge, then real physics flies the ball. Planned misses sometimes rattle in.
