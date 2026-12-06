// Screenshot staging: reaches each scene by playing the real rules forward
// with the autopilot, so every frame is a genuine game state and the same
// seed always produces the same frame. Used via ?shot=play|start|howto|
// upgrade|win|over&seed=N.

import { startRun, step, autopilotInput, chooseUpgrade } from './logic.js';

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
    // Cover frame, Sector 2: two worlds charted (so the survey log has
    // trait entries), the probe mid-chart on the next world with its
    // survey beam up, a gravity well and a revealed anomaly in reach,
    // and a fresh scan pulse still expanding. Everything is reached by
    // flying the autopilot through Sector 1 and into Sector 2.
    startRun(state);
    let guard = 0;
    while (guard < 200000) {
      if (state.phase === 'upgrade') {
        chooseUpgrade(state, state.offers[0]);
        continue;
      }
      if (state.phase !== 'play') break;
      step(state, autopilotInput(state));
      guard++;
      if (state.sector < 2) continue;
      const midChart = state.world.planets.concat(state.world.anomalies).some(
        (c) => !c.charted && c.revealed && c.progress > 0.22
      );
      if (!midChart || state.chartedThisSector < 2) continue;
      const ship = state.ship;
      // a gravity well inside the 1280×480 frame (ship rides near centre)
      const wellInFrame = state.world.wells.some(
        (w) => Math.abs(w.x - ship.x) < 580 && Math.abs(w.y - ship.y) < 215
      );
      if (wellInFrame) break;
      if (guard > 60000) break; // fall back to any mid-chart frame
    }
    // Final approach on camera: trail builds, then a scan pulse fires a
    // few ticks before the still so the ring is mid-expansion.
    if (renderer) {
      renderer.camX = Math.max(0, Math.min(2400 - renderer.w, state.ship.x - renderer.w / 2));
      renderer.camY = Math.max(0, Math.min(1600 - renderer.h, state.ship.y - renderer.h / 2));
    }
    drawTicks(state, 26, renderer, 22);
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
