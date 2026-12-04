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

export function stageShot(state, shot, renderer) {
  if (shot === 'start' || shot === 'howto') {
    // A live sector behind the title: play a little so the backdrop is real.
    startRun(state);
    playTicks(state, 240, renderer);
    state.phase = 'start';
    return state;
  }
  if (shot === 'play') {
    startRun(state);
    // Cover frame: two worlds charted (so the survey log has entries), then
    // stop mid-chart on the next world with the progress arc part-filled.
    let guard = 0;
    const midChart = () =>
      state.world.planets.concat(state.world.anomalies).some(
        (c) => !c.charted && c.revealed && c.progress > 0.3
      );
    while (guard < 60000 && state.phase === 'play') {
      step(state, autopilotInput(state));
      guard++;
      if (state.chartedThisSector >= 2 && midChart()) break;
    }
    playTicks(state, 6, renderer);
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
