// NEBULA DRIFT — input, screen flow, audio, and the animation loop.
// Logic lives in logic.js; this file only feeds it inputs and shows screens.

import {
  createGame, startRun, step, chooseUpgrade, continueEndless,
  autopilotInput, UPGRADES, SECTORS_TO_WIN, sectorName, contractProgress,
  cyclePin, pinTarget, routeBoard, routeForecast,
} from './logic.js';
import { Renderer } from './render.js';
import { stageShot } from './shots.js';

const BEST_KEY = 'nebula-drift-best';

export function boot() {
  const params = new URLSearchParams(location.search);
  const shot = params.get('shot');
  const seed = Number(params.get('seed')) || 20261204;
  const canvas = document.getElementById('game');
  const renderer = new Renderer(canvas);
  const state = createGame(seed);

  const ui = {
    start: document.getElementById('screen-start'),
    howto: document.getElementById('screen-howto'),
    upgrade: document.getElementById('screen-upgrade'),
    over: document.getElementById('screen-over'),
    win: document.getElementById('screen-win'),
    banner: document.getElementById('banner'),
    touch: document.getElementById('touch-controls'),
  };

  let best = 0;
  try {
    best = Number(localStorage.getItem(BEST_KEY)) || 0;
  } catch {
    best = 0;
  }
  document.getElementById('best-score').textContent =
    best > 0 ? 'Best survey: ' + best.toLocaleString('en-US') : '';

  // ---------- audio (tiny WebAudio blips, no assets) ----------
  let audio = null;
  function beep(freq, dur, type, gain) {
    try {
      if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === 'suspended') audio.resume();
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.type = type || 'sine';
      o.frequency.value = freq;
      g.gain.setValueAtTime(gain || 0.06, audio.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + dur);
      o.connect(g).connect(audio.destination);
      o.start();
      o.stop(audio.currentTime + dur);
    } catch {
      // audio is optional decoration
    }
  }
  function sounds(events) {
    for (const e of events) {
      if (e.type === 'chart') beep(880, 0.18, 'sine', 0.07);
      else if (e.type === 'core') beep(1320, 0.1, 'triangle', 0.05);
      else if (e.type === 'hit') beep(140, 0.22, 'sawtooth', 0.08);
      else if (e.type === 'scan') beep(520, 0.16, 'sine', 0.045);
      else if (e.type === 'gateOpen') beep(660, 0.3, 'triangle', 0.07);
      else if (e.type === 'sectorClear') beep(990, 0.35, 'triangle', 0.07);
      else if (e.type === 'over') beep(110, 0.5, 'sawtooth', 0.07);
      else if (e.type === 'win') beep(1175, 0.45, 'triangle', 0.07);
    }
  }

  // ---------- input ----------
  const keys = {};
  const touchVec = { x: 0, y: 0, active: false };
  let touchBoost = false;
  let touchScan = false;
  let pointerSteer = null;
  let paused = false;
  let scanQueued = false;

  window.addEventListener('keydown', (e) => {
    keys[e.code] = true;
    if (e.code === 'Space') {
      scanQueued = true;
      e.preventDefault();
    }
    if (e.code === 'KeyP' || e.code === 'Escape') togglePause();
    if (state.phase === 'play' && (e.code === 'KeyR' || e.code === 'Tab')) {
      e.preventDefault();
      const entry = cyclePin(state);
      if (entry) banner('Route pinned: ' + entry.name + ' · ≈' + entry.fuelEst + ' fuel · risk ' + entry.risk, 1600);
    }
    if (state.phase === 'play' && ['Digit1', 'Digit2', 'Digit3', 'Digit4'].includes(e.code)) {
      const board = routeBoard(state, 4);
      const entry = board[Number(e.code.slice(-1)) - 1];
      if (entry && pinTarget(state, entry.id)) {
        banner('Route pinned: ' + entry.name + ' · ≈' + entry.fuelEst + ' fuel · risk ' + entry.risk, 1600);
      }
    }
    if (state.phase === 'start' && (e.code === 'Enter' || e.code === 'Space')) begin();
    if (state.phase === 'upgrade') {
      const n = Number(e.key);
      if (n >= 1 && n <= state.offers.length) pickUpgrade(state.offers[n - 1]);
    }
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  });
  window.addEventListener('keyup', (e) => {
    keys[e.code] = false;
  });

  canvas.addEventListener('pointerdown', (e) => {
    pointerSteer = { x: e.clientX, y: e.clientY };
  });
  window.addEventListener('pointermove', (e) => {
    if (pointerSteer) pointerSteer = { x: e.clientX, y: e.clientY };
  });
  window.addEventListener('pointerup', () => {
    pointerSteer = null;
  });

  function readInput() {
    let mx = 0;
    let my = 0;
    if (keys.KeyA || keys.ArrowLeft) mx -= 1;
    if (keys.KeyD || keys.ArrowRight) mx += 1;
    if (keys.KeyW || keys.ArrowUp) my -= 1;
    if (keys.KeyS || keys.ArrowDown) my += 1;
    if (touchVec.active) {
      mx = touchVec.x;
      my = touchVec.y;
    } else if (pointerSteer && mx === 0 && my === 0) {
      const rect = canvas.getBoundingClientRect();
      const sx = rect.left + rect.width / 2;
      const sy = rect.top + rect.height / 2;
      const dx = pointerSteer.x - sx;
      const dy = pointerSteer.y - sy;
      const d = Math.hypot(dx, dy);
      if (d > 18) {
        mx = dx / d;
        my = dy / d;
      }
    }
    const input = {
      mx,
      my,
      boost: !!(keys.ShiftLeft || keys.ShiftRight || touchBoost),
      scan: scanQueued || touchScan,
    };
    scanQueued = false;
    touchScan = false;
    return input;
  }

  // ---------- touch controls ----------
  const stick = document.getElementById('stick');
  const knob = document.getElementById('stick-knob');
  if (stick) {
    let stickId = null;
    stick.addEventListener('pointerdown', (e) => {
      stickId = e.pointerId;
      stick.setPointerCapture(e.pointerId);
      moveStick(e);
    });
    stick.addEventListener('pointermove', (e) => {
      if (e.pointerId === stickId) moveStick(e);
    });
    const end = (e) => {
      if (e.pointerId === stickId) {
        stickId = null;
        touchVec.active = false;
        touchVec.x = 0;
        touchVec.y = 0;
        knob.style.transform = 'translate(-50%,-50%)';
      }
    };
    stick.addEventListener('pointerup', end);
    stick.addEventListener('pointercancel', end);
    function moveStick(e) {
      const r = stick.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      let dx = (e.clientX - cx) / (r.width / 2);
      let dy = (e.clientY - cy) / (r.height / 2);
      const d = Math.hypot(dx, dy);
      if (d > 1) {
        dx /= d;
        dy /= d;
      }
      touchVec.x = dx;
      touchVec.y = dy;
      touchVec.active = d > 0.12;
      knob.style.transform =
        'translate(calc(-50% + ' + dx * 30 + 'px), calc(-50% + ' + dy * 30 + 'px))';
    }
  }
  const boostBtn = document.getElementById('btn-boost');
  const scanBtn = document.getElementById('btn-scan');
  if (boostBtn) {
    boostBtn.addEventListener('pointerdown', () => { touchBoost = true; });
    boostBtn.addEventListener('pointerup', () => { touchBoost = false; });
    boostBtn.addEventListener('pointerleave', () => { touchBoost = false; });
  }
  if (scanBtn) {
    scanBtn.addEventListener('pointerdown', () => { touchScan = true; });
  }
  if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) {
    ui.touch.classList.add('show');
  }

  // ---------- screens ----------
  function show(el) {
    for (const k of ['start', 'howto', 'upgrade', 'over', 'win']) {
      ui[k].classList.toggle('show', ui[k] === el);
    }
  }
  function banner(text, ms) {
    ui.banner.textContent = text;
    ui.banner.classList.add('show');
    setTimeout(() => ui.banner.classList.remove('show'), ms || 2200);
  }
  function begin() {
    startRun(state);
    paused = false;
    show(null);
    banner('Sector 1 — ' + sectorName(1) + ': chart ' + state.world.cfg.quota + ' worlds · ' + contractProgress(state).text);
  }
  function pickUpgrade(id) {
    chooseUpgrade(state, id);
    show(null);
    banner('Sector ' + state.sector + ' — ' + sectorName(state.sector) + ': chart ' + state.world.cfg.quota + ' worlds · ' + contractProgress(state).text);
  }
  function togglePause() {
    if (state.phase !== 'play') return;
    paused = !paused;
    document.getElementById('paused').classList.toggle('show', paused);
  }

  document.getElementById('btn-start').addEventListener('click', begin);
  document.getElementById('btn-howto').addEventListener('click', () => show(ui.howto));
  document.getElementById('btn-back').addEventListener('click', () => show(ui.start));
  document.getElementById('btn-again').addEventListener('click', begin);
  document.getElementById('btn-again2').addEventListener('click', begin);
  document.getElementById('btn-endless').addEventListener('click', () => {
    continueEndless(state);
    renderOffers();
    show(ui.upgrade);
  });
  document.getElementById('btn-pause').addEventListener('click', togglePause);

  function renderOffers() {
    const box = document.getElementById('offers');
    box.innerHTML = '';
    document.getElementById('upgrade-title').textContent =
      'Sector ' + (state.sector) + ' clear! Bonus +' + state.lastSectorBonus;
    document.getElementById('upgrade-sub').textContent =
      'Choose one refit before Sector ' + (state.sector + 1) + ' (keys 1–3 work too). Fuel +35 on departure.';
    state.offers.forEach((id, i) => {
      const up = UPGRADES.find((u) => u.id === id);
      const btn = document.createElement('button');
      btn.className = 'offer';
      btn.innerHTML =
        '<span class="offer-key">' + (i + 1) + '</span>' +
        '<span class="offer-name">' + up.name + '</span>' +
        '<span class="offer-blurb">' + up.blurb + '</span>';
      btn.addEventListener('click', () => pickUpgrade(id));
      box.appendChild(btn);
    });
  }

  function endScreens() {
    if (state.phase === 'over') {
      if (state.score > best) {
        best = state.score;
        try { localStorage.setItem(BEST_KEY, String(best)); } catch { /* ignore */ }
      }
      document.getElementById('over-title').textContent =
        state.overReason === 'stranded' ? 'Stranded in the dark' : 'Probe lost';
      document.getElementById('over-text').textContent =
        (state.overReason === 'stranded'
          ? 'Out of fuel with no star core in reach. The chart you made still counts.'
          : 'Hull breached in Sector ' + state.sector + '. The chart you made still counts.') +
        ' Score ' + state.score.toLocaleString('en-US') +
        ' · ' + state.chartedTotal + ' worlds charted · ' + state.coresTotal +
        ' cores · best streak ×' + state.bestCombo.toFixed(2).replace(/0$/, '') +
        ' · best survey ' + best.toLocaleString('en-US') + '.';
      show(ui.over);
    } else if (state.phase === 'win') {
      if (state.score > best) {
        best = state.score;
        try { localStorage.setItem(BEST_KEY, String(best)); } catch { /* ignore */ }
      }
      document.getElementById('win-text').textContent =
        'You charted a safe route home across ' + SECTORS_TO_WIN + ' sectors. Score ' +
        state.score.toLocaleString('en-US') + ' · ' + state.chartedTotal +
        ' worlds charted · ' + state.coresTotal + ' cores · best streak ×' +
        state.bestCombo.toFixed(2).replace(/0$/, '') + '. Keep exploring to chase a bigger chart.';
      show(ui.win);
    } else if (state.phase === 'upgrade') {
      renderOffers();
      show(ui.upgrade);
    }
  }

  // ---------- sizing ----------
  function fit() {
    const wrap = document.getElementById('stage');
    const w = Math.min(wrap.clientWidth || 1280, 1280);
    const h = Math.max(320, Math.min(560, Math.round(w * 0.375)));
    renderer.resize(w, h);
  }
  window.addEventListener('resize', fit);
  fit();

  // ---------- screenshot staging ----------
  if (shot) {
    stageShot(state, shot, renderer);
    // Snap the camera onto the ship and draw a short burst of frames so the
    // still shows a settled, lived-in scene rather than the first frame.
    // Kept short so scan pulses, trails and popups staged by shots.js are
    // still alive in the captured frame.
    renderer.camX = Math.max(0, Math.min(2400 - renderer.w, state.ship.x - renderer.w / 2));
    renderer.camY = Math.max(0, Math.min(1600 - renderer.h, state.ship.y - renderer.h / 2));
    for (let i = 0; i < 10; i++) renderer.draw(state);
    document.body.classList.add('shot-mode');
    show(null);
    if (shot === 'start') show(ui.start);
    if (shot === 'howto') show(ui.howto);
    if (shot === 'upgrade') {
      renderOffers();
      show(ui.upgrade);
    }
    if (shot === 'win' || shot === 'over') endScreens();
    window.__nebulaShotReady = true;
    return;
  }

  // ---------- main loop (fixed-step logic, render each frame) ----------
  let last = performance.now();
  let acc = 0;
  let wasPhase = state.phase;
  function frame(now) {
    requestAnimationFrame(frame);
    let dt = (now - last) / 1000;
    last = now;
    if (dt > 0.25) dt = 0.25;
    if (!paused && state.phase === 'play') {
      acc += dt;
      let guard = 0;
      while (acc >= 1 / 60 && guard < 8) {
        step(state, readInput());
        renderer.applyEvents(state.events);
        sounds(state.events);
        acc -= 1 / 60;
        guard++;
        if (state.phase !== 'play') break;
      }
    }
    if (state.phase !== wasPhase) {
      wasPhase = state.phase;
      if (state.phase !== 'play') endScreens();
    }
    renderer.draw(state);
  }
  show(ui.start);
  requestAnimationFrame(frame);

  // expose for headless checks
  window.__nebula = { state, renderer, autopilotInput, step, startRun, chooseUpgrade, routeBoard, routeForecast, cyclePin, pinTarget };
}
