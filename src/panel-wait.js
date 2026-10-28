import { t } from './i18n.js';

const DEFAULT_WAIT_MS = Object.freeze({ notice: 10000, offer: 25000 });

/**
 * Read the wait thresholds, which tests shorten through the devWaitMs storage key.
 * @returns {Promise<{ notice: number, offer: number }>}
 */
async function waitThresholds () {
  const { devWaitMs } = await chrome.storage.local.get('devWaitMs');

  return devWaitMs ?? DEFAULT_WAIT_MS;
}

/**
 * Count the seconds a reply waits for its first token, and offer a faster model once the wait runs long.
 * @param {ReturnType<typeof import('./panel-thinking.js').createThinking>} thinking
 * @param {(model: string) => void} onSwitch
 * @returns {{ restart: (fasterModel?: string) => void, stop: () => void }}
 */
export function watchWait (thinking, onSwitch) {
  const typing = thinking.element;
  const thresholds = waitThresholds();
  let timer = null;
  let generation = 0;

  const stop = () => {
    generation += 1;
    clearInterval(timer);
    timer = null;
    typing.querySelector('.wait-switch')?.remove();
    thinking.setElapsed(null);
  };

  const restart = async (fasterModel = '') => {
    stop();
    const current = generation;
    const startedAt = Date.now();
    const { notice, offer } = await thresholds;
    if (current !== generation) {
      return;
    }
    timer = setInterval(() => {
      const waited = Date.now() - startedAt;
      if (waited >= notice) {
        thinking.setElapsed(Math.floor(waited / 1000));
      }
      if (waited >= offer && fasterModel && !typing.querySelector('.wait-switch')) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'wait-switch';
        button.textContent = t('wait.switch', { model: fasterModel.replace(/^models\//, '') });
        button.addEventListener('click', () => onSwitch(fasterModel), { once: true });
        typing.append(button);
      }
    }, 1000);
  };

  return { restart, stop };
}
