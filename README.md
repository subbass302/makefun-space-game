[![make.fun · best-space-exploration-game-20261204-1200](https://make.fun/badge/best-space-exploration-game-20261204-1200.svg)](https://make.fun/bounty/best-space-exploration-game-20261204-1200?utm_source=github&utm_medium=readme&utm_campaign=best-space-exploration-game-20261204-1200)
[![rank](https://make.fun/badge/best-space-exploration-game-20261204-1200/subbass302/makefun-space-game/rank.svg)](https://make.fun/bounty/best-space-exploration-game-20261204-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-space-exploration-game-20261204-1200)
[![reward](https://make.fun/badge/best-space-exploration-game-20261204-1200/subbass302/makefun-space-game/reward.svg)](https://make.fun/bounty/best-space-exploration-game-20261204-1200?utm_source=github&utm_medium=readme&utm_campaign=best-space-exploration-game-20261204-1200)

# Nebula Drift — Chart the Dark

A space-exploration game for the make.fun contest "Make the best space exploration game".

**The hook:** every world you chart without taking a hit raises your survey streak
(+0.25× score, up to ×2.5) — so the fastest route and the safest route are never
the same route. Every world also carries a trait: rich seams pay +14 fuel when
charted, thin atmospheres chart 45% faster, calm anchors pay +80 score, and
anomalies surge +30 energy. Fuel is always ticking down, the HUD prices your
next leg before you fly it (target, distance, fuel), each sector posts an
optional contract worth +300, and the jump gate only opens once the sector's
chart quota is met. Five named sectors stand between you and the home beacon.

## How to play

1. **Fly** with WASD / arrow keys (Shift to boost), hold the mouse to steer, or use
   the touch joystick on a phone. The ship drifts with real inertia — thrust and
   coast are both decisions.
2. **Chart worlds:** stay inside the dashed ring around a planet or anomaly until
   the blue arc fills — your survey beam locks on while you hold position.
   Charted worlds land in the on-screen **survey log** with their score and
   trait payout. Meet the sector quota to unlock the jump gate.
3. **Read the route:** the HUD forecasts your next leg — target world, its
   trait, distance, and roughly how much fuel the leg burns — plus the par
   bonus still on the table. The dashed line in the world and on the chart
   (minimap) is that route. A rich world is worth a detour when the tank is low.
3. **Scan:** press Space for a pulse that reveals hidden anomalies (purple
   shimmers on the map). Pulses cost energy and recharge over a few seconds.
4. **Star cores** (golden diamonds) refill fuel and energy. An empty tank means
   drifting — drift into a core to recover, or the run ends stranded.
5. **Hazards:** asteroids and gravity wells damage the hull and reset your survey
   streak. A hit grants brief invulnerability, so one rock cannot grind you down.
6. **Refits:** clearing a sector pays a bonus for speed and remaining hull, then
   offers one of three upgrades — hull plating, ion engine, deep scanner, fuel
   scoop, shield matrix, or star cells.
7. **Contracts:** each sector posts one optional contract (+300) — chart an
   anomaly, clear with hull 80+, or scoop 3 star cores — tracked live in the HUD.
8. **Goal:** clear five sectors to reach the home beacon, then keep exploring in
   endless mode. The edge arrow always points at your next objective; the chart
   tracks worlds, cores, gravity wells, the gate, and your route.

## Features

- Five named, escalating sectors (First Reach → Homeward Dark, then endless),
  each with its own nebula palette: more worlds to chart, denser asteroid
  fields, and gravity wells from Sector 2 on. Every sector is generated from a
  seed, so routes are learnable and runs are reproducible.
- World traits that make charting order a decision: rich seams (+14 fuel),
  thin atmospheres (45% faster charting), calm anchors (+80 score), and wild
  anomalies (+30 energy, +60 score) — labelled on every world and paid out in
  the survey log.
- Resource pressure that makes routes matter: fuel drains idle and faster under
  thrust, boost burns energy, scans cost energy, and cores sit off the direct
  line. The HUD prices the next leg in fuel before you commit, and one
  optional contract per sector rewards detours the quota alone would not.
- A survey streak multiplier that rewards clean flying, a live survey beam and
  orbiting sparks while charting, an engine trail that shows thrust and drift,
  score popups, particles, screen shake on hits, a discovery log, and a
  persistent best score.
- Fully playable with keyboard, mouse, or touch; responsive from phone portrait
  to a 1280×480 wide banner; zero external requests; works offline. All art and
  sound are drawn and synthesized in code — no asset files.

## Repo layout

- `main.ts` — contest hand-in: copies `game/` and `screenshots/` to `/output` and
  writes `/output/dossier.json` via the vendored `buildDossier`.
- `serve.ts` — tiny static server for local play (`node serve.ts`, then open
  localhost:8080).
- `game/index.html` — page markup and screens (start, how-to, refit, game over, win).
- `game/src/logic.js` — pure game rules (no DOM): seeded sector generation, ship
  physics, charting, world traits, sector contracts, route forecasting,
  scanning, resources, hazards, upgrades, scoring, and the autopilot. The same
  module drives the browser game, the screenshot staging, and the Node test suite.
- `game/src/render.js` — canvas rendering: starfield, planets, anomalies, gate,
  ship, HUD, minimap, and the survey log.
- `game/src/game.js` — input (keyboard/mouse/touch), screen flow, audio, main loop.
- `game/src/shots.js` — screenshot scenes (`?shot=play|start|howto|upgrade|win&seed=N`),
  reached by playing the real rules forward with the autopilot, so each frame is a
  genuine game state and the same seed always gives the same frame.
- `game/src/style.css` — all styling.
- `screenshots/` — four real gameplay renders at 1280×480 (cover first).
- `shots.json` — the screenshot scene list.
- `vendor/makefun-game.ts` — contest toolkit library (verbatim).
- `LICENSE` — MIT.

## Run it

```
node serve.ts                      # play locally at localhost:8080
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts   # build the hand-in into out/
```

## How it was tested

- **Logic (Node):** 242,999 assertions, 0 failures — sector generation invariants
  across sectors, quota reachability, thrust/fuel/energy accounting, charting and
  the discovery log, world-trait payouts (rich refuel, swift chart speed, calm
  and wild score/energy), sector contracts (all three kinds, met and failed),
  route-forecast pricing, gate opening and sector completion, scan reveal and
  cooldown, core refuel, asteroid hits with invulnerability and shield blocks,
  hull-loss and stranded endings, drift rescue, the five-sector win and endless
  continuation, upgrade effects, autopilot wins on three seeds, run
  determinism, and a 12-run fuzz asserting state invariants after every tick.
- **Browser (headless Chrome via CDP):** in-page autopilot playthrough reaches the
  win screen (score 14,390, 29 worlds charted, 10 cores); keyboard input moves
  the ship; 390×844 mobile viewport has no horizontal overflow; zero console
  errors; zero non-localhost requests.
- **Gate checks:** game files within caps; 4 screenshots, JPEG 1280×480, each
  under 256 KiB with distinct hashes; two `main.ts` runs produce byte-identical
  output trees including `dossier.json`.
