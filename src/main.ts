import './style.css';
import { HexShotGame } from './game/HexShotGame.ts';
import type { GameSnapshot } from './game/types.ts';

function getRequiredElement<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required DOM element: #${id}`);
  }
  return el as T;
}

const canvasContainer = getRequiredElement<HTMLDivElement>('canvas-container');
const hudWave = getRequiredElement<HTMLSpanElement>('hud-wave');
const hudScore = getRequiredElement<HTMLElement>('hud-score');
const hudCombo = getRequiredElement<HTMLElement>('hud-combo');
const hudAmmo = getRequiredElement<HTMLElement>('hud-ammo');
const hudFeedback = getRequiredElement<HTMLDivElement>('hud-feedback');
const hudHint = getRequiredElement<HTMLDivElement>('hud-hint');
const powerBarWrap = getRequiredElement<HTMLDivElement>('power-bar-wrap');
const powerFill = getRequiredElement<HTMLDivElement>('power-fill');
const powerPercent = getRequiredElement<HTMLSpanElement>('power-percent');
const gameoverOverlay = getRequiredElement<HTMLDivElement>('gameover-overlay');
const finalScore = getRequiredElement<HTMLElement>('final-score');
const finalHits = getRequiredElement<HTMLElement>('final-hits');
const finalMaxCombo = getRequiredElement<HTMLElement>('final-max-combo');
const finalWave = getRequiredElement<HTMLElement>('final-wave');
const btnRestartTop = getRequiredElement<HTMLButtonElement>('btn-restart-top');
const btnRestartModal = getRequiredElement<HTMLButtonElement>('btn-restart-modal');

let feedbackTimer: number | null = null;
let lastFeedbackText = '';

function renderHud(state: GameSnapshot): void {
  hudWave.textContent = `WAVE ${state.wave}`;
  hudScore.textContent = String(state.score);
  hudCombo.textContent = `x${state.combo}`;
  hudAmmo.textContent = String(state.ammo);
  hudAmmo.classList.toggle('is-low', state.ammo <= 3);

  if (state.isAiming && state.aimPower > 0) {
    const pct = Math.round(state.aimPower * 100);
    powerBarWrap.hidden = false;
    powerFill.style.width = `${pct}%`;
    powerPercent.textContent = `${pct}%`;
    hudHint.textContent = state.isLockedOnTarget
      ? '已锁定靶标！松开发射命中'
      : '继续调整方向与力度，松开发射';
    hudHint.classList.toggle('is-locked', state.isLockedOnTarget);
  } else {
    powerBarWrap.hidden = true;
    hudHint.textContent = '在画面任意位置按住向下拖拽蓄力，松开发射（右键 / Esc 取消）';
    hudHint.classList.remove('is-locked');
  }

  if (state.lastEventText && state.lastEventText !== lastFeedbackText) {
    lastFeedbackText = state.lastEventText;
    hudFeedback.textContent = state.lastEventText;
    hudFeedback.classList.add('is-visible');
    if (feedbackTimer !== null) {
      window.clearTimeout(feedbackTimer);
    }
    feedbackTimer = window.setTimeout(() => {
      hudFeedback.classList.remove('is-visible');
    }, 1600);
  } else if (!state.lastEventText) {
    lastFeedbackText = '';
  }

  gameoverOverlay.hidden = !state.isGameOver;
  if (state.isGameOver) {
    finalScore.textContent = String(state.score);
    finalHits.textContent = String(state.hits);
    finalMaxCombo.textContent = `x${state.maxCombo}`;
    finalWave.textContent = String(state.wave);
  }
}

const game = new HexShotGame(canvasContainer, renderHud);

btnRestartTop.addEventListener('click', () => game.restart());
btnRestartModal.addEventListener('click', () => game.restart());

window.addEventListener('beforeunload', () => {
  if (feedbackTimer !== null) {
    window.clearTimeout(feedbackTimer);
  }
  game.dispose();
});
