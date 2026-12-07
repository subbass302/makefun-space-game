// NEBULA DRIFT — pure game logic (no DOM, no Date, no Math.random).
//
// You pilot a survey probe through uncharted sectors. Fly close to planets
// and anomalies to chart them, scoop star cores for fuel and energy, dodge
// asteroids and gravity wells, and reach the jump gate once the sector's
// chart quota is met. Clear five sectors to reach the home beacon. Worlds
// carry traits (rich worlds refuel you, swift worlds chart fast, calm
// worlds pay bonus score, anomalies surge energy) and each sector posts
// an optional contract, so the route through a sector is a real decision
// priced in fuel — routeForecast() puts that price on the HUD, and
// routeBoard() prices the next candidate legs side by side (fuel cost
// and what is left in the tank, projected score at the current streak,
// chart time, hazard risk along the corridor) so the player can pin a
// deliberate route (R / 1–3) instead of always taking the nearest
// world. When the gate opens the board keeps pricing the remaining
// worlds against exiting now, because the par bonus decays.
//
// Everything here is deterministic: a seeded RNG drives sector generation,
// the simulation advances in fixed 1/60s ticks, and the same seed plus the
// same input stream always produces the same run. The browser game, the
// screenshot autopilot, and the Node test suite all drive this module.

export const TICK = 1 / 60;
export const WORLD_W = 2400;
export const WORLD_H = 1600;
export const SECTORS_TO_WIN = 5;

const SHIP_R = 14;
const BASE_THRUST = 260; // units/s^2
const BASE_MAX_SPEED = 240; // units/s
const DAMPING = 0.55; // velocity kept per second at rest thrust
const TURN_RATE = 9; // rad/s toward thrust direction
const BOOST_MULT = 1.7;
const BOOST_DRAIN = 26; // energy per second
const ENERGY_REGEN = 7; // per second
const SCAN_COST = 30;
const SCAN_COOLDOWN = 150; // ticks
const FUEL_IDLE_DRAIN = 0.55; // per second
const FUEL_THRUST_DRAIN = 1.5; // extra per second while thrusting
const CORE_FUEL = 16;
const CORE_ENERGY = 22;
const HIT_DAMAGE = 12;
const HIT_INVULN = 90; // ticks
const CHART_RATE = 1 / 110; // progress per tick inside chart radius
const STRAND_TICKS = 180;
const PAR_SECONDS = 150;

// ---------- seeded RNG (mulberry32) ----------

export function makeRng(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rngRange(rng, lo, hi) {
  return lo + rng() * (hi - lo);
}

function rngInt(rng, lo, hi) {
  return Math.floor(rngRange(rng, lo, hi + 1));
}

function dist2(ax, ay, bx, by) {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// ---------- sector themes & world traits ----------

// Each sector has a name and a nebula palette (render.js reads the palette
// index from the sector number), so the five legs of the trip home feel
// like different places rather than the same field five times.
export const SECTOR_NAMES = [
  'First Reach', 'Ember Reach', 'Glass Expanse', 'Hollow Deep', 'Homeward Dark',
];

export function sectorName(sector) {
  const s = Math.max(1, sector);
  if (s <= SECTOR_NAMES.length) return SECTOR_NAMES[s - 1];
  return 'Uncharted ' + s;
}

// Every chartable world carries a trait, shown on its label and in the
// survey log, so the order you chart worlds in is a real route decision:
// a rich world refuels you, a swift world is quick to chart, a calm world
// pays bonus score, and anomalies (wild) surge your energy.
export const TRAITS = {
  rich: { label: 'Rich seams', short: '+14 fuel', chartMult: 1, scoreBonus: 0, fuel: 14, energy: 0 },
  swift: { label: 'Thin atmosphere', short: 'fast chart', chartMult: 1.45, scoreBonus: 0, fuel: 0, energy: 0 },
  calm: { label: 'Calm anchor', short: '+80 score', chartMult: 1, scoreBonus: 80, fuel: 0, energy: 0 },
  wild: { label: 'Wild magnetosphere', short: '+30 energy', chartMult: 1, scoreBonus: 60, fuel: 0, energy: 30 },
};
const PLANET_TRAITS = ['rich', 'swift', 'calm'];

// One optional contract per sector: a side objective worth bonus score,
// shown in the HUD with live progress. It rewards detours the quota alone
// would never justify.
export function sectorContract(sector) {
  const kind = ((Math.max(1, sector) - 1) % 3 + 3) % 3;
  if (kind === 0) return { id: 'anomaly', text: 'Contract: chart an anomaly', bonus: 300 };
  if (kind === 1) return { id: 'clean', text: 'Contract: clear with hull 80+', bonus: 300 };
  return { id: 'cores', text: 'Contract: scoop 3 star cores', bonus: 300 };
}

// ---------- upgrades ----------

export const UPGRADES = [
  {
    id: 'hull',
    name: 'Hull Plating',
    blurb: '+30 max hull, repair 30 now',
    apply(s) {
      s.ship.maxHull += 30;
      s.ship.hull = Math.min(s.ship.maxHull, s.ship.hull + 30);
    },
  },
  {
    id: 'engine',
    name: 'Ion Engine',
    blurb: '+14% thrust, +10% top speed',
    apply(s) {
      s.mods.thrust *= 1.14;
      s.mods.maxSpeed *= 1.1;
    },
  },
  {
    id: 'scanner',
    name: 'Deep Scanner',
    blurb: '+35% chart speed, wider reveal',
    apply(s) {
      s.mods.chartRate *= 1.35;
      s.mods.revealR *= 1.3;
    },
  },
  {
    id: 'scoop',
    name: 'Fuel Scoop',
    blurb: 'Cores give +40% fuel, drain -15%',
    apply(s) {
      s.mods.coreFuel *= 1.4;
      s.mods.fuelDrain *= 0.85;
    },
  },
  {
    id: 'shield',
    name: 'Shield Matrix',
    blurb: 'Blocks one hit each sector, +20 energy',
    apply(s) {
      s.mods.shield = true;
      s.ship.maxEnergy += 20;
      s.ship.energy = s.ship.maxEnergy;
    },
  },
  {
    id: 'cells',
    name: 'Star Cells',
    blurb: '+30 max energy, scan costs less',
    apply(s) {
      s.ship.maxEnergy += 30;
      s.ship.energy = s.ship.maxEnergy;
      s.mods.scanCost *= 0.7;
    },
  },
];

// Offer three distinct upgrades, rotating deterministically by sector so a
// given seed always presents the same choices.
export function upgradeOffers(sector, seed) {
  const rng = makeRng((seed ^ (sector * 2654435761)) >>> 0);
  const pool = UPGRADES.map((u) => u.id);
  const picks = [];
  while (picks.length < 3 && pool.length > 0) {
    const i = Math.floor(rng() * pool.length);
    picks.push(pool.splice(i, 1)[0]);
  }
  return picks;
}

// ---------- sector generation ----------

const PLANET_NAMES = [
  'Kepler', 'Vesper', 'Ondine', 'Talos', 'Mireille', 'Cinder', 'Halcyon',
  'Brine', 'Sable', 'Aurora', 'Fenwick', 'Lumen', 'Ostara', 'Pyre',
  'Callisto', 'Nereid', 'Tundra', 'Zephyr', 'Iolite', 'Marisol',
];
const ANOMALY_NAMES = [
  'Whispering Rift', 'Glass Nebula', 'Echo Bloom', 'Silent Choir',
  'Drift Relic', 'Pale Signal', 'Hollow Star', 'Velvet Void',
  'First Light Scar', 'Memory Reef',
];

export function sectorConfig(sector) {
  const s = Math.max(1, sector);
  return {
    quota: Math.min(3 + s, 7),
    planets: Math.min(4 + s, 9),
    anomalies: Math.min(1 + Math.floor(s / 2), 4),
    cores: 7 + s,
    asteroids: Math.min(8 + s * 2, 24),
    wells: s >= 2 ? Math.min(1 + Math.floor(s / 2), 3) : 0,
  };
}

function farEnough(x, y, placed, minD) {
  for (const p of placed) {
    if (dist2(x, y, p.x, p.y) < minD * minD) return false;
  }
  return true;
}

export function generateSector(sector, seed) {
  const cfg = sectorConfig(sector);
  const rng = makeRng((seed + sector * 1013904223) >>> 0);
  const placed = [{ x: 160, y: WORLD_H / 2 }]; // ship start keeps clear
  const place = (minD, margin) => {
    for (let tries = 0; tries < 80; tries++) {
      const x = rngRange(rng, margin, WORLD_W - margin);
      const y = rngRange(rng, margin, WORLD_H - margin);
      if (farEnough(x, y, placed, minD)) {
        placed.push({ x, y });
        return { x, y };
      }
    }
    const x = rngRange(rng, margin, WORLD_W - margin);
    const y = rngRange(rng, margin, WORLD_H - margin);
    placed.push({ x, y });
    return { x, y };
  };

  const planets = [];
  for (let i = 0; i < cfg.planets; i++) {
    const p = place(230, 130);
    planets.push({
      kind: 'planet',
      id: 'p' + i,
      x: p.x,
      y: p.y,
      r: rngRange(rng, 26, 46),
      hue: rngInt(rng, 0, 359),
      ring: rng() < 0.35,
      name: PLANET_NAMES[(sector * 7 + i * 3) % PLANET_NAMES.length] + '-' + (sector * 10 + i + 1),
      trait: PLANET_TRAITS[rngInt(rng, 0, PLANET_TRAITS.length - 1)],
      charted: false,
      progress: 0,
      revealed: true,
    });
  }

  const anomalies = [];
  for (let i = 0; i < cfg.anomalies; i++) {
    const p = place(260, 150);
    anomalies.push({
      kind: 'anomaly',
      id: 'a' + i,
      x: p.x,
      y: p.y,
      r: rngRange(rng, 20, 30),
      hue: rngInt(rng, 250, 320),
      name: ANOMALY_NAMES[(sector * 3 + i * 5) % ANOMALY_NAMES.length],
      trait: 'wild',
      charted: false,
      progress: 0,
      revealed: false,
    });
  }

  const cores = [];
  for (let i = 0; i < cfg.cores; i++) {
    const p = place(90, 70);
    cores.push({ kind: 'core', id: 'c' + i, x: p.x, y: p.y, r: 10, taken: false, phase: rng() * Math.PI * 2 });
  }

  const asteroids = [];
  for (let i = 0; i < cfg.asteroids; i++) {
    const p = place(120, 60);
    const ang = rng() * Math.PI * 2;
    const spd = rngRange(rng, 14, 42);
    const verts = [];
    const nv = rngInt(rng, 7, 10);
    for (let v = 0; v < nv; v++) verts.push(rngRange(rng, 0.62, 1.05));
    asteroids.push({
      kind: 'asteroid',
      id: 'r' + i,
      x: p.x,
      y: p.y,
      vx: Math.cos(ang) * spd,
      vy: Math.sin(ang) * spd,
      r: rngRange(rng, 13, 30),
      rot: rng() * Math.PI * 2,
      spin: rngRange(rng, -0.7, 0.7),
      verts,
    });
  }

  const wells = [];
  for (let i = 0; i < cfg.wells; i++) {
    const p = place(320, 200);
    wells.push({ kind: 'well', id: 'w' + i, x: p.x, y: p.y, r: 26, pullR: 190, strength: rngRange(rng, 9000, 14000) });
  }

  const gatePos = place(300, 140);
  const gate = { kind: 'gate', x: gatePos.x, y: gatePos.y, r: 34, open: false };

  return { cfg, planets, anomalies, cores, asteroids, wells, gate };
}

// ---------- game state ----------

export function createGame(seed) {
  const s = {
    seed: seed >>> 0,
    phase: 'start', // start | play | upgrade | over | win
    sector: 1,
    tick: 0,
    sectorTick: 0,
    score: 0,
    bestCombo: 1,
    combo: 1, // survey streak multiplier, 1 .. 2.5
    chartedTotal: 0,
    coresTotal: 0,
    endless: false,
    overReason: '',
    events: [],
    ship: null,
    mods: null,
    world: null,
    offers: [],
    lastSectorBonus: 0,
    pinnedId: null, // route-board target the player pinned (R / 1–3)
    log: [], // discovery log: {text, kind, sector} newest last, capped
  };
  resetShip(s, true);
  loadSector(s, 1);
  return s;
}

function resetShip(s, fresh) {
  s.ship = {
    x: 160,
    y: WORLD_H / 2,
    vx: 0,
    vy: 0,
    angle: 0,
    hull: 100,
    maxHull: 100,
    fuel: 100,
    maxFuel: 100,
    energy: 100,
    maxEnergy: 100,
    invuln: 0,
    scanCd: 0,
    shieldUp: false,
    strandedTicks: 0,
    thrusting: false,
    boosting: false,
  };
  s.mods = {
    thrust: 1,
    maxSpeed: 1,
    chartRate: 1,
    revealR: 340,
    coreFuel: 1,
    fuelDrain: 1,
    scanCost: 1,
    shield: false,
  };
  if (fresh) {
    s.score = 0;
    s.combo = 1;
    s.bestCombo = 1;
    s.chartedTotal = 0;
    s.coresTotal = 0;
    s.log = [];
  }
}

function loadSector(s, sector) {
  s.sector = sector;
  s.sectorTick = 0;
  s.world = generateSector(sector, s.seed);
  s.ship.x = 160;
  s.ship.y = WORLD_H / 2;
  s.ship.vx = 0;
  s.ship.vy = 0;
  s.ship.angle = 0;
  s.ship.invuln = 0;
  s.ship.scanCd = 0;
  s.ship.strandedTicks = 0;
  s.ship.shieldUp = s.mods.shield;
  s.chartedThisSector = 0;
  s.coresThisSector = 0;
  s.anomalyThisSector = false;
  s.contract = sectorContract(sector);
  s.contractMet = false;
  s.pinnedId = null;
  s.offers = [];
}

export function startRun(s) {
  resetShip(s, true);
  s.endless = false;
  s.overReason = '';
  loadSector(s, 1);
  s.phase = 'play';
  s.events.push({ type: 'sector', sector: 1 });
  return s;
}

export function chartables(s) {
  return s.world.planets.concat(s.world.anomalies);
}

export function quotaMet(s) {
  return s.chartedThisSector >= s.world.cfg.quota;
}

// ---------- route board: priced candidate legs ----------

// Distance from point (px,py) to the segment ship->target, for pricing
// how hazardous a leg's corridor is before the player commits to it.
function segmentDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = clamp(t, 0, 1);
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

// Hazard risk along a leg: rocks whose drift corridor crosses the route
// count 1, gravity wells whose pull reaches it count 2.
export function legRisk(s, target) {
  const ship = s.ship;
  let rocks = 0;
  for (const a of s.world.asteroids) {
    if (segmentDist(a.x, a.y, ship.x, ship.y, target.x, target.y) < a.r + 95) rocks++;
  }
  let wells = 0;
  for (const w of s.world.wells) {
    if (segmentDist(w.x, w.y, ship.x, ship.y, target.x, target.y) < w.pullR * 0.85) wells++;
  }
  const score = rocks + wells * 2;
  return { rocks, wells, score, label: score === 0 ? 'low' : score <= 2 ? 'med' : 'high' };
}

// Price one leg the way the HUD advertises it: distance, fuel burned at
// cruise thrust, fuel left on arrival, chart time, the score the world
// pays at the streak it would complete with, and corridor risk.
export function priceLeg(s, target, kind) {
  const ship = s.ship;
  const units = Math.hypot(target.x - ship.x, target.y - ship.y);
  const cruiseSeconds = units / 175;
  const fuelEst = Math.max(1, Math.round(cruiseSeconds * (FUEL_IDLE_DRAIN + FUEL_THRUST_DRAIN * 0.72) * s.mods.fuelDrain));
  const risk = legRisk(s, target);
  const trait = target.trait ? TRAITS[target.trait] : null;
  let scoreEst = 0;
  let chartSec = 0;
  if (kind === 'world') {
    const comboOnChart = Math.min(2.5, s.combo + 0.25);
    scoreEst = Math.round(((target.kind === 'anomaly' ? 150 : 100) + (trait ? trait.scoreBonus : 0)) * comboOnChart);
    chartSec = Math.round((1 / (CHART_RATE * s.mods.chartRate * (trait ? trait.chartMult : 1)) / 60) * 10) / 10;
  } else if (kind === 'core') {
    scoreEst = Math.round(25 * s.combo);
  } else if (kind === 'gate') {
    const parLeft = Math.max(0, Math.round((PAR_SECONDS - s.sectorTick / 60) * 2));
    scoreEst = 250 + parLeft + Math.round(ship.hull) + (contractProgress(s).done ? s.contract.bonus : 0);
  }
  // Value density for ordering the board: payout and trait refills count
  // for the leg, fuel and corridor risk count against it. A contract
  // anomaly and a low-tank core detour get their strategic weight.
  let value = scoreEst - fuelEst * 3.5 - risk.score * 28 - units * 0.02;
  if (trait) value += trait.fuel * 5 + trait.energy * 1.2;
  if (kind === 'world' && target.kind === 'anomaly' && s.contract && s.contract.id === 'anomaly' && !s.anomalyThisSector) value += 120;
  if (kind === 'core') value += ship.fuel < 40 ? 190 : 30;
  if (kind === 'gate') value += 400;
  return {
    id: kind === 'gate' ? 'gate' : target.id,
    kind,
    target,
    name: kind === 'gate' ? 'Jump gate' : kind === 'core' ? 'Star core' : target.name,
    trait: target.trait || null,
    distM: Math.round(units / 10),
    fuelEst,
    fuelAfter: Math.round(ship.fuel - fuelEst),
    chartSec,
    scoreEst,
    risk: risk.label,
    riskScore: risk.score,
    value: Math.round(value),
    pinned: s.pinnedId === (kind === 'gate' ? 'gate' : target.id),
    charting: kind === 'world' && target.progress > 0.05,
  };
}

// The route board: the next candidate legs, priced side by side and
// ordered by value. The world currently under the survey beam is not a
// "next leg" and is left off unless nothing else remains. With the
// gate open the board prices exiting now against charting on — the par
// bonus decays while you linger, so the comparison is the decision.
export function routeBoard(s, limit) {
  const max = limit || 3;
  if (!s.world) return [];
  const ship = s.ship;
  const entries = [];
  if (s.world.gate.open) entries.push(priceLeg(s, s.world.gate, 'gate'));
  if (ship.fuel < 30) {
    let best = Infinity;
    let core = null;
    for (const c of s.world.cores) {
      if (c.taken) continue;
      const d = dist2(ship.x, ship.y, c.x, c.y);
      if (d < best) { best = d; core = c; }
    }
    if (core) entries.push(priceLeg(s, core, 'core'));
  }
  const worlds = [];
  for (const c of chartables(s)) {
    if (c.charted || !c.revealed) continue;
    if (c.progress > 0.05 && dist2(ship.x, ship.y, c.x, c.y) < (c.r + 90) * (c.r + 90)) continue;
    worlds.push(priceLeg(s, c, 'world'));
  }
  worlds.sort((a, b) => b.value - a.value);
  for (const e of worlds) {
    if (entries.length >= max + (s.world.gate.open ? 1 : 0)) break;
    entries.push(e);
  }
  if (entries.length === 0) {
    // only the world under the beam remains: price it so the board
    // still shows what finishing this chart pays
    for (const c of chartables(s)) {
      if (!c.charted && c.revealed) entries.push(priceLeg(s, c, 'world'));
    }
  }
  entries.sort((a, b) => b.value - a.value);
  return entries.slice(0, Math.max(max, entries.length > max && s.world.gate.open ? max + 1 : max));
}

// Pin a board leg as the advertised route. The pin holds until the
// target is charted/collected or the player pins another leg.
export function pinTarget(s, id) {
  const entry = routeBoard(s, 8).find((e) => e.id === id);
  if (!entry) return false;
  s.pinnedId = id;
  pushLog(s, 'Route pinned: ' + entry.name + ' · ≈' + entry.fuelEst + ' fuel · risk ' + entry.risk, 'note');
  return true;
}

// Cycle the pin through the board (R key): next leg after the current
// pin, wrapping. Returns the newly pinned entry or null.
export function cyclePin(s) {
  const board = routeBoard(s, 5);
  if (board.length === 0) return null;
  const cur = board.findIndex((e) => e.id === s.pinnedId);
  const next = board[(cur + 1) % board.length];
  pinTarget(s, next.id);
  return next;
}

// The route the HUD advertises: the pinned leg when the player pinned
// one, the gate once it opens, otherwise the board's best-value leg.
// Fuel is the resource that makes routes matter, so the forecast prices
// the leg before the player commits to it.
export function routeForecast(s) {
  const board = routeBoard(s, 5);
  if (board.length === 0) return null;
  let entry = null;
  if (s.pinnedId) {
    entry = board.find((e) => e.id === s.pinnedId) || null;
    if (!entry) s.pinnedId = null; // pinned target resolved; fall back
  }
  if (!entry && s.world.gate.open) entry = board.find((e) => e.kind === 'gate') || null;
  if (!entry) entry = board[0];
  const parLeft = Math.max(0, Math.round((PAR_SECONDS - s.sectorTick / 60) * 2));
  return {
    target: entry.target,
    kind: entry.kind,
    name: entry.name,
    trait: entry.trait,
    distM: entry.distM,
    fuelEst: entry.fuelEst,
    fuelAfter: entry.fuelAfter,
    scoreEst: entry.scoreEst,
    risk: entry.risk,
    pinned: !!s.pinnedId && entry.id === s.pinnedId,
    parBonus: parLeft,
  };
}

// Live contract progress for the HUD: done flag plus a short progress note.
export function contractProgress(s) {
  const contract = s.contract || sectorContract(s.sector);
  if (contract.id === 'anomaly') return { text: contract.text, note: s.anomalyThisSector ? 'done' : 'scan to find one', done: !!s.anomalyThisSector, bonus: contract.bonus };
  if (contract.id === 'clean') return { text: contract.text, note: 'hull ' + Math.ceil(s.ship.hull), done: s.ship.hull >= 80, bonus: contract.bonus };
  return { text: contract.text, note: Math.min(3, s.coresThisSector || 0) + '/3', done: (s.coresThisSector || 0) >= 3, bonus: contract.bonus };
}

function pushLog(s, text, kind) {
  s.log.push({ text, kind: kind || 'note', sector: s.sector });
  if (s.log.length > 40) s.log.splice(0, s.log.length - 40);
}

function addScore(s, base, x, y, label) {
  const pts = Math.round(base * s.combo);
  s.score += pts;
  s.events.push({ type: 'score', pts, x, y, label });
  return pts;
}

// ---------- simulation step ----------

export function step(s, input) {
  s.events = [];
  if (s.phase !== 'play') return s;
  const ship = s.ship;
  const w = s.world;
  s.tick++;
  s.sectorTick++;

  // --- thrust & steering ---
  let mx = clamp(input.mx || 0, -1, 1);
  let my = clamp(input.my || 0, -1, 1);
  const mag = Math.hypot(mx, my);
  if (mag > 1) {
    mx /= mag;
    my /= mag;
  }
  const wantBoost = !!input.boost && mag > 0.05 && ship.energy > 1 && ship.fuel > 0;
  ship.boosting = wantBoost;
  ship.thrusting = mag > 0.05 && ship.fuel > 0;

  if (ship.thrusting) {
    const accel = BASE_THRUST * s.mods.thrust * (wantBoost ? BOOST_MULT : 1);
    ship.vx += mx * accel * TICK;
    ship.vy += my * accel * TICK;
    const target = Math.atan2(my, mx);
    let diff = target - ship.angle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    ship.angle += clamp(diff, -TURN_RATE * TICK, TURN_RATE * TICK);
    ship.fuel -= FUEL_THRUST_DRAIN * s.mods.fuelDrain * TICK;
  }
  if (wantBoost) ship.energy -= BOOST_DRAIN * TICK;
  ship.fuel -= FUEL_IDLE_DRAIN * s.mods.fuelDrain * TICK;
  ship.fuel = clamp(ship.fuel, 0, ship.maxFuel);
  ship.energy = clamp(ship.energy + ENERGY_REGEN * TICK, 0, ship.maxEnergy);

  // damping + speed cap
  const keep = Math.pow(DAMPING, TICK);
  ship.vx *= keep;
  ship.vy *= keep;
  const maxSpd = BASE_MAX_SPEED * s.mods.maxSpeed * (wantBoost ? 1.45 : 1);
  const spd = Math.hypot(ship.vx, ship.vy);
  if (spd > maxSpd) {
    ship.vx = (ship.vx / spd) * maxSpd;
    ship.vy = (ship.vy / spd) * maxSpd;
  }

  // gravity wells pull the ship (softened inverse-square, capped)
  for (const well of w.wells) {
    const d2 = dist2(ship.x, ship.y, well.x, well.y);
    const pullR = well.pullR;
    if (d2 < pullR * pullR && d2 > 1) {
      const d = Math.sqrt(d2);
      const f = Math.min(well.strength / d2, 320);
      ship.vx += ((well.x - ship.x) / d) * f * TICK;
      ship.vy += ((well.y - ship.y) / d) * f * TICK;
    }
    // touching the core of a well hurts like a rock
    if (d2 < (well.r + SHIP_R) * (well.r + SHIP_R)) hitShip(s, well.x, well.y);
  }

  ship.x += ship.vx * TICK;
  ship.y += ship.vy * TICK;
  ship.x = clamp(ship.x, SHIP_R, WORLD_W - SHIP_R);
  ship.y = clamp(ship.y, SHIP_R, WORLD_H - SHIP_R);

  if (ship.invuln > 0) ship.invuln--;
  if (ship.scanCd > 0) ship.scanCd--;

  // --- scan pulse ---
  if (input.scan && ship.scanCd === 0 && ship.energy >= SCAN_COST * s.mods.scanCost) {
    ship.energy -= SCAN_COST * s.mods.scanCost;
    ship.scanCd = SCAN_COOLDOWN;
    let found = 0;
    for (const a of w.anomalies) {
      if (!a.revealed && dist2(ship.x, ship.y, a.x, a.y) < s.mods.revealR * s.mods.revealR) {
        a.revealed = true;
        found++;
        pushLog(s, 'Anomaly sighted: ' + a.name, 'anomaly');
        s.events.push({ type: 'reveal', x: a.x, y: a.y, name: a.name });
      }
    }
    s.events.push({ type: 'scan', x: ship.x, y: ship.y, r: s.mods.revealR, found });
  }
  // anomalies also reveal at close range even without a pulse
  for (const a of w.anomalies) {
    if (!a.revealed && dist2(ship.x, ship.y, a.x, a.y) < 120 * 120) {
      a.revealed = true;
      pushLog(s, 'Anomaly sighted: ' + a.name, 'anomaly');
      s.events.push({ type: 'reveal', x: a.x, y: a.y, name: a.name });
    }
  }

  // --- charting ---
  for (const c of chartables(s)) {
    if (c.charted || !c.revealed) continue;
    const chartR = c.r + 74;
    if (dist2(ship.x, ship.y, c.x, c.y) < chartR * chartR) {
      const trait = TRAITS[c.trait] || TRAITS.calm;
      c.progress += CHART_RATE * s.mods.chartRate * trait.chartMult;
      if (c.progress >= 1) {
        c.progress = 1;
        c.charted = true;
        s.chartedThisSector++;
        s.chartedTotal++;
        if (c.kind === 'anomaly') s.anomalyThisSector = true;
        s.combo = Math.min(2.5, s.combo + 0.25);
        s.bestCombo = Math.max(s.bestCombo, s.combo);
        const pts = addScore(s, (c.kind === 'anomaly' ? 150 : 100) + trait.scoreBonus, c.x, c.y, c.name);
        if (trait.fuel) ship.fuel = clamp(ship.fuel + trait.fuel, 0, ship.maxFuel);
        if (trait.energy) ship.energy = clamp(ship.energy + trait.energy, 0, ship.maxEnergy);
        pushLog(s, 'Charted ' + c.name + ' +' + pts + ' · ' + trait.short, c.kind);
        if (s.pinnedId === c.id) s.pinnedId = null;
        s.events.push({ type: 'chart', x: c.x, y: c.y, name: c.name, kind: c.kind, trait: c.trait });
        if (quotaMet(s) && !w.gate.open) {
          w.gate.open = true;
          pushLog(s, 'Jump gate open — exit now or chart on?', 'sector');
          s.events.push({ type: 'gateOpen', x: w.gate.x, y: w.gate.y });
        }
      }
    } else if (c.progress > 0) {
      c.progress = Math.max(0, c.progress - CHART_RATE * 0.4);
    }
  }

  // --- cores ---
  for (const core of w.cores) {
    if (core.taken) continue;
    if (dist2(ship.x, ship.y, core.x, core.y) < (SHIP_R + core.r + 4) * (SHIP_R + core.r + 4)) {
      core.taken = true;
      s.coresTotal++;
      s.coresThisSector++;
      ship.fuel = clamp(ship.fuel + CORE_FUEL * s.mods.coreFuel, 0, ship.maxFuel);
      ship.energy = clamp(ship.energy + CORE_ENERGY, 0, ship.maxEnergy);
      addScore(s, 25, core.x, core.y, 'Star core');
      if (s.pinnedId === core.id) s.pinnedId = null;
      if (s.contract && s.contract.id === 'cores' && s.coresThisSector === 3) {
        pushLog(s, 'Contract cores complete (3/3)', 'sector');
      }
      s.events.push({ type: 'core', x: core.x, y: core.y });
    }
  }

  // --- asteroids ---
  for (const a of w.asteroids) {
    a.x += a.vx * TICK;
    a.y += a.vy * TICK;
    a.rot += a.spin * TICK;
    if (a.x < a.r) { a.x = a.r; a.vx = Math.abs(a.vx); }
    if (a.x > WORLD_W - a.r) { a.x = WORLD_W - a.r; a.vx = -Math.abs(a.vx); }
    if (a.y < a.r) { a.y = a.r; a.vy = Math.abs(a.vy); }
    if (a.y > WORLD_H - a.r) { a.y = WORLD_H - a.r; a.vy = -Math.abs(a.vy); }
    const rr = a.r * 0.82 + SHIP_R;
    if (dist2(ship.x, ship.y, a.x, a.y) < rr * rr) {
      hitShip(s, a.x, a.y);
      // bounce the rock away so one rock cannot grind the hull
      const d = Math.max(1, Math.hypot(a.x - ship.x, a.y - ship.y));
      a.vx += ((a.x - ship.x) / d) * 30;
      a.vy += ((a.y - ship.y) / d) * 30;
    }
  }

  // --- gate ---
  if (w.gate.open && dist2(ship.x, ship.y, w.gate.x, w.gate.y) < (w.gate.r + SHIP_R) * (w.gate.r + SHIP_R)) {
    completeSector(s);
    return s;
  }

  // --- lose conditions ---
  if (ship.hull <= 0) {
    ship.hull = 0;
    s.phase = 'over';
    s.overReason = 'hull';
    s.events.push({ type: 'over', reason: 'hull' });
    return s;
  }
  if (ship.fuel <= 0 && Math.hypot(ship.vx, ship.vy) < 6) {
    ship.strandedTicks++;
    if (ship.strandedTicks >= STRAND_TICKS) {
      s.phase = 'over';
      s.overReason = 'stranded';
      s.events.push({ type: 'over', reason: 'stranded' });
      return s;
    }
  } else {
    ship.strandedTicks = 0;
  }

  return s;
}

function hitShip(s, fromX, fromY) {
  const ship = s.ship;
  if (ship.invuln > 0 || s.phase !== 'play') return;
  // knockback away from the hazard
  const d = Math.max(1, Math.hypot(ship.x - fromX, ship.y - fromY));
  ship.vx += ((ship.x - fromX) / d) * 130;
  ship.vy += ((ship.y - fromY) / d) * 130;
  ship.invuln = HIT_INVULN;
  if (ship.shieldUp) {
    ship.shieldUp = false;
    s.events.push({ type: 'shieldBlock', x: ship.x, y: ship.y });
    return;
  }
  ship.hull -= HIT_DAMAGE;
  s.combo = 1;
  s.events.push({ type: 'hit', x: ship.x, y: ship.y, hull: ship.hull });
}

function completeSector(s) {
  const seconds = s.sectorTick / 60;
  const timeBonus = Math.max(0, Math.round((PAR_SECONDS - seconds) * 2));
  const hullBonus = Math.round(s.ship.hull);
  s.lastSectorBonus = 250 + timeBonus + hullBonus;
  s.score += s.lastSectorBonus;
  pushLog(s, 'Sector ' + s.sector + ' route charted +' + s.lastSectorBonus, 'sector');
  // the sector contract pays out on clear, judged on what the run did
  const contract = s.contract || sectorContract(s.sector);
  s.contractMet =
    (contract.id === 'anomaly' && s.anomalyThisSector) ||
    (contract.id === 'clean' && s.ship.hull >= 80) ||
    (contract.id === 'cores' && s.coresThisSector >= 3);
  if (s.contractMet) {
    s.score += contract.bonus;
    s.lastSectorBonus += contract.bonus;
    pushLog(s, 'Contract met +' + contract.bonus, 'sector');
    s.events.push({ type: 'contract', bonus: contract.bonus });
  }
  s.events.push({ type: 'sectorClear', sector: s.sector, bonus: s.lastSectorBonus, timeBonus, hullBonus });
  if (s.sector >= SECTORS_TO_WIN && !s.endless) {
    s.phase = 'win';
    s.events.push({ type: 'win' });
    return;
  }
  s.offers = upgradeOffers(s.sector, s.seed);
  s.phase = 'upgrade';
}

export function chooseUpgrade(s, upgradeId) {
  if (s.phase !== 'upgrade') return s;
  const up = UPGRADES.find((u) => u.id === upgradeId);
  if (up) {
    up.apply(s);
    s.events.push({ type: 'upgrade', id: up.id, name: up.name });
  }
  // small refuel between sectors so a dry tank cannot soft-lock the run
  s.ship.fuel = clamp(s.ship.fuel + 35, 0, s.ship.maxFuel);
  s.ship.energy = s.ship.maxEnergy;
  loadSector(s, s.sector + 1);
  s.phase = 'play';
  s.events.push({ type: 'sector', sector: s.sector });
  return s;
}

export function continueEndless(s) {
  if (s.phase !== 'win') return s;
  s.endless = true;
  s.offers = upgradeOffers(s.sector, s.seed);
  s.phase = 'upgrade';
  return s;
}

// ---------- autopilot (screenshots + winnability tests) ----------

// Steers toward the nearest useful objective: a core when fuel is low, the
// nearest uncharted revealed body, an unrevealed anomaly (with scan pulses
// on the way), or the open gate. Avoids rocks crudely. Deterministic.
export function autopilotInput(s) {
  const ship = s.ship;
  const w = s.world;
  const input = { mx: 0, my: 0, boost: false, scan: false };
  if (s.phase !== 'play') return input;

  let target = null;
  if (ship.fuel < 34) {
    let best = Infinity;
    for (const c of w.cores) {
      if (c.taken) continue;
      const d = dist2(ship.x, ship.y, c.x, c.y);
      if (d < best) { best = d; target = c; }
    }
  }
  if (!target && w.gate.open && s.pinnedId !== 'gate' && !s.pinnedId) target = w.gate;
  if (!target && w.gate.open && s.pinnedId === 'gate') target = w.gate;
  if (!target) {
    // stay with the world under the beam until its chart completes
    for (const c of chartables(s)) {
      if (!c.charted && c.revealed && c.progress > 0.05 &&
          dist2(ship.x, ship.y, c.x, c.y) < (c.r + 90) * (c.r + 90)) { target = c; break; }
    }
  }
  if (!target) {
    // fly the route board: the pinned leg when one is pinned, else the
    // best-value priced leg (payout against fuel and corridor risk)
    const board = routeBoard(s, 5);
    const pinned = s.pinnedId ? board.find((e) => e.id === s.pinnedId) : null;
    const entry = pinned || board.find((e) => e.kind === 'world') || board[0];
    if (entry) target = entry.target;
  }
  if (!target) {
    let best = Infinity;
    for (const c of chartables(s)) {
      if (c.charted) continue;
      const d = dist2(ship.x, ship.y, c.x, c.y);
      if (d < best) { best = d; target = c; }
    }
  }
  if (!target) target = w.gate;

  // desired velocity toward target, slowing on approach for charting
  const dx = target.x - ship.x;
  const dy = target.y - ship.y;
  const d = Math.max(1, Math.hypot(dx, dy));
  const charting = target.kind === 'planet' || target.kind === 'anomaly';
  const wantSpeed = charting ? clamp((d - target.r - 30) * 0.9, 0, 200) : 210;
  let dvx = (dx / d) * wantSpeed - ship.vx;
  let dvy = (dy / d) * wantSpeed - ship.vy;

  // asteroid avoidance: push away from rocks ahead
  for (const a of w.asteroids) {
    const ad = Math.hypot(a.x - ship.x, a.y - ship.y);
    const safe = a.r + 90;
    if (ad < safe && ad > 1) {
      const push = ((safe - ad) / safe) * 260;
      dvx += ((ship.x - a.x) / ad) * push;
      dvy += ((ship.y - a.y) / ad) * push;
    }
  }
  for (const well of w.wells) {
    const ad = Math.hypot(well.x - ship.x, well.y - ship.y);
    if (ad < well.pullR * 0.7 && ad > 1) {
      dvx += ((ship.x - well.x) / ad) * 160;
      dvy += ((ship.y - well.y) / ad) * 160;
    }
  }

  const dm = Math.hypot(dvx, dvy);
  if (dm > 4) {
    input.mx = dvx / dm;
    input.my = dvy / dm;
  }
  input.boost = d > 620 && ship.energy > 45 && ship.fuel > 25;
  // scan when an unrevealed anomaly might be in range or periodically en route
  const hidden = w.anomalies.some((a) => !a.revealed && !a.charted);
  if (hidden && ship.scanCd === 0 && ship.energy >= SCAN_COST * s.mods.scanCost) {
    const nearHidden = w.anomalies.some(
      (a) => !a.revealed && dist2(ship.x, ship.y, a.x, a.y) < s.mods.revealR * s.mods.revealR
    );
    if (nearHidden || (s.tick % 420 === 0 && !charting)) input.scan = true;
  }
  return input;
}

// Run the autopilot for up to maxTicks, picking the first upgrade offer at
// each sector break. Returns the state; used by tests and screenshot staging.
export function autopilotRun(seed, maxTicks) {
  const s = createGame(seed);
  startRun(s);
  for (let t = 0; t < maxTicks; t++) {
    if (s.phase === 'upgrade') {
      chooseUpgrade(s, s.offers[0]);
      continue;
    }
    if (s.phase !== 'play') break;
    step(s, autopilotInput(s));
  }
  return s;
}

export function stateDigest(s) {
  // Compact deterministic fingerprint for determinism checks.
  const ship = s.ship;
  const parts = [
    s.phase,
    s.sector,
    s.tick,
    s.score,
    s.chartedTotal,
    s.coresTotal,
    Math.round(ship.x * 100),
    Math.round(ship.y * 100),
    Math.round(ship.hull * 10),
    Math.round(ship.fuel * 10),
    s.pinnedId || '-',
    s.world.planets.map((p) => (p.charted ? '1' : '0')).join(''),
    s.world.anomalies.map((a) => (a.charted ? '1' : a.revealed ? 'r' : '0')).join(''),
    s.world.cores.map((c) => (c.taken ? '1' : '0')).join(''),
  ];
  return parts.join('|');
}
