import { onHostMessage } from './panel-dom.js';

const SETTLE_MS = 300;
const RETRY_MS = 15;
const TRIES = 20;

/**
 * Give the focus back to the control that had it when the in-page sidebar moves this frame.
 * Now and then Chrome blurs that control during the move, while the frame itself stays focused. A click elsewhere is left alone.
 */
export function keepFocusOverMove () {
  let last = null;
  let movedAt = -Infinity;
  let pressing = false;
  // A control in a frame Chrome is still moving ignores focus() without an error, so it is asked again.
  const giveBack = (tries = TRIES) => {
    if (tries > 0 && last?.isConnected && document.hasFocus() && document.activeElement === document.body) {
      last.focus({ preventScroll: true });
      setTimeout(giveBack, RETRY_MS, tries - 1);
    }
  };
  document.addEventListener('focusin', ({ target }) => {
    last = target;
  });
  for (const type of ['pointerdown', 'pointerup', 'pointercancel']) {
    document.addEventListener(type, () => {
      pressing = type === 'pointerdown';
      if (pressing && document.activeElement === document.body) {
        last = null;
      }
    }, true);
  }
  document.addEventListener('focusout', () => {
    if (pressing) {
      last = null;
    } else if (performance.now() - movedAt < SETTLE_MS) {
      setTimeout(giveBack);
    }
  });
  onHostMessage('margin:moved', () => {
    movedAt = performance.now();
    giveBack();
  });
}
