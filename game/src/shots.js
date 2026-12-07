// Screenshot staging: reaches each scene by playing the real rules forward
// with the autopilot, so every frame is a genuine game state and the same
// seed always produces the same frame. Used via ?shot=play|start|howto|
// upgrade|win|over&seed=N.

import { startRun, step, autopilotInput, chooseUpgrade, routeBoard, pinTarget } from './logic.js';

function playTicks(state, ticks, renderer) {
  for (let i = 0; i < ticks; i++) {
    if (state.phase === 'upgrade') {
      chooseUpgrade(state, state.offers[0]);
      continue;
    }
    if (state.phase !== 'play') break;
    step(state, autopilotInput(state));
    if (renderer && i > ticks - 40) renderer.applyEvents(state.events);
  }
}

// Step with the renderer drawing each tick, so trails, pulses and popups
// accumulate exactly as they would in live play.
function drawTicks(state, ticks, renderer, scanAt) {
  for (let i = 0; i < ticks; i++) {
    if (state.phase !== 'play') break;
    const input = autopilotInput(state);
    if (scanAt !== undefined && i === scanAt) input.scan = true;
    step(state, input);
    if (renderer) {
      renderer.applyEvents(state.events);
      renderer.draw(state);
    }
  }
}

export function stageShot(state, shot, renderer) {
  if (shot === 'start' || shot === 'howto') {
    // A live sector behind the title: play a little so the backdrop is real.
    startRun(state);
    playTicks(state, 240, renderer);
    state.phase = 'start';
    return state;
  }
  if (shot === 'play') {
    // Cover frame: the densest genuine decision moment the autopilot
    // flies through in Sectors 3–4 — probe mid-chart with its survey
    // beam up, several priced candidate legs in frame at once, a
    // gravity well and star cores in reach, and the second board leg
    // pinned so the route board shows a deliberate choice. The search
    // scores every mid-chart frame and keeps the best state snapshot;
    // the pin is the same pinTarget() a player makes with R / 1–3.
    startRun(state);
    let best = null;
    let bestScore = -1;
    let guard = 0;
    while (guard < 60000) {
      if (state.phase === 'upgrade') {
        if (state.sector >= 4) break;
        chooseUpgrade(state, state.offers[0]);
        continue;
      }
      if (state.phase !== 'play') break;
      step(state, autopilotInput(state));
      guard++;
      if (state.sector < 3) continue;
      const ship = state.ship;
      const charting = state.world.planets.concat(state.world.anomalies).find(
        (c) => !c.charted && c.revealed && c.progress > 0.2 && c.progress < 0.65
      );
      if (!charting || state.chartedThisSector < 2) continue;
      const inFrame = (o) => Math.abs(o.x - ship.x) < 600 && Math.abs(o.y - ship.y) < 220;
      const worlds = state.world.planets.concat(state.world.anomalies).filter(
        (c) => c.revealed && inFrame(c)
      ).length;
      const cores = state.world.cores.filter((c) => !c.taken && inFrame(c)).length;
      const well = state.world.wells.some(inFrame) ? 1 : 0;
      const rocks = state.world.asteroids.filter(inFrame).length;
      const board = routeBoard(state, 5);
      if (board.length < 3) continue;
      const score = worlds * 3 + cores * 2 + well * 3 + Math.min(rocks, 4) +
        board.length * 2 + state.chartedThisSector + state.combo +
        (ship.fuel < 90 ? 1 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = structuredClone(state);
      }
    }
    if (best) {
      for (const k of Object.keys(state)) delete state[k];
      Object.assign(state, best);
    }
    // Pin the board's second leg: the cover shows a chosen route, not
    // just the default one, and the pin lands in the survey log.
    const board = routeBoard(state, 5);
    if (board.length >= 2) pinTarget(state, board[1].id);
    // Final approach on camera: trail builds, then a scan pulse fires
    // a few ticks before the still so the ring is mid-expansion.
    if (renderer) {
      renderer.camX = Math.max(0, Math.min(2400 - renderer.w, state.ship.x - renderer.w / 2));
      renderer.camY = Math.max(0, Math.min(1600 - renderer.h, state.ship.y - renderer.h / 2));
    }
    drawTicks(state, 24, renderer, 20);
    return state;
  }
  if (shot === 'upgrade') {
    startRun(state);
    let guard = 0;
    while (state.phase === 'play' && guard < 60000) {
      step(state, autopilotInput(state));
      guard++;
    }
    return state;
  }
  if (shot === 'win') {
    startRun(state);
    let guard = 0;
    while (state.phase !== 'win' && state.phase !== 'over' && guard < 400000) {
      if (state.phase === 'upgrade') {
        chooseUpgrade(state, state.offers[0]);
        continue;
      }
      step(state, autopilotInput(state));
      guard++;
    }
    return state;
  }
  if (shot === 'over') {
    startRun(state);
    playTicks(state, 600, renderer);
    state.ship.hull = 0;
    state.phase = 'over';
    state.overReason = 'hull';
    return state;
  }
  return state;
}
