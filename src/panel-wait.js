import { t } from './i18n.js';
import { state } from './panel-state.js';

const DEFAULT_WAIT_MS = Object.freeze({ notice: 10000, offer: 25000, next: 60000 });

/**
 * Read the wait thresholds, which tests shorten through the devWaitMs storage key.
 * @returns {Promise<{ notice: number, offer: number, next: number }>}
 */
async function waitThresholds () {
  const { devWaitMs } = await chrome.storage.local.get('devWaitMs');

  return { ...DEFAULT_WAIT_MS, ...devWaitMs };
}

let announcement = null;

/**
 * Tell screen readers once how a reply is doing, since the streaming thread itself stays silent.
 * @param {string} message empty when something else on screen speaks for itself
 */
export function announceReply (message) {
  const status = document.getElementById('reply-status');
  clearTimeout(announcement);
  status.textContent = '';
  if (message) {
    announcement = setTimeout(() => { status.textContent = message; }, 50);
  }
}

/**
 * Count the seconds a reply waits for its first token, and offer other models once the wait runs long.
 * A faster model of the same provider comes first, and the next provider the user can use joins below it later.
 * @param {ReturnType<typeof import('./panel-thinking.js').createThinking>} thinking
 * @param {(model: string) => void} onSwitch
 * @returns {{ restart: (offers?: { fasterModel?: string, next?: NextOffer | null }) => void, dropNext: () => void, stop: () => void }}
 *
 * @typedef {{ find: () => Promise<object | null>, label: (step: object) => string, leave: () => Promise<boolean> }} NextOffer
 */
export function watchWait (thinking, onSwitch) {
  const typing = thinking.element;
  const thresholds = waitThresholds();
  const buttons = { faster: null, next: null };
  let timer = null;
  let generation = 0;
  let nextOffer = null;
  let nextToken = 0;
  let isLeaving = false;

  const removeButton = (kind) => {
    const button = buttons[kind];
    if (!button) {
      return;
    }
    const hadFocus = button === document.activeElement;
    button.remove();
    buttons[kind] = null;
    announceReply('');
    if (hadFocus) {
      state.promptInput.focus();
    }
  };

  const dropNext = () => {
    nextToken += 1;
    nextOffer = null;
    removeButton('next');
  };

  const showButton = (kind, model, onPress) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'wait-switch';
    button.textContent = t('wait.switch', { model });
    button.title = button.textContent;
    button.addEventListener('click', () => {
      dropNext();
      removeButton('faster');
      onPress();
    }, { once: true });
    buttons[kind] = button;
    typing.append(button);
    announceReply(t('wait.offered', { model }));
  };

  const leaveWith = async (offer) => {
    isLeaving = true;
    await offer.leave().catch(() => false);
    isLeaving = false;
  };

  const offerNext = async () => {
    const offer = nextOffer;
    nextOffer = null;
    const current = nextToken;
    const step = await offer.find();
    if (step && current === nextToken) {
      showButton('next', offer.label(step), () => leaveWith(offer));
    }
  };

  const stop = () => {
    generation += 1;
    clearInterval(timer);
    timer = null;
    dropNext();
    removeButton('faster');
    thinking.setElapsed(null);
  };

  const restart = async ({ fasterModel = '', next = null } = {}) => {
    stop();
    nextOffer = next;
    const current = generation;
    const startedAt = Date.now();
    const limits = await thresholds;
    if (current !== generation) {
      return;
    }
    timer = setInterval(() => {
      const waited = Date.now() - startedAt;
      if (waited >= limits.notice) {
        thinking.setElapsed(Math.floor(waited / 1000));
      }
      if (waited >= limits.offer && fasterModel && !buttons.faster && !isLeaving) {
        showButton('faster', fasterModel.replace(/^models\//, ''), () => onSwitch(fasterModel));
      }
      if (waited >= limits.next && nextOffer) {
        offerNext();
      }
    }, 1000);
  };

  return { restart, stop, dropNext };
}
