import { onHostMessage } from './panel-dom.js';

const SETTLE_MS = 300;

/**
 * Give the focus back to the control that had it when the in-page sidebar moves this frame.
 * Now and then Chrome blurs that control during the move, while the frame itself stays focused. A click elsewhere is left alone.
 */
export function keepFocusOverMove () {
  let last = null;
  let movedAt = -Infinity;
  let pressing = false;
  const giveBack = () => {
    if (last?.isConnected && document.hasFocus() && document.activeElement === document.body) {
      last.focus({ preventScroll: true });
    }
  };
  document.addEventListener('focusin', ({ target }) => {
    last = target;
  });
  for (const type of ['pointerdown', 'pointerup', 'pointercancel']) {
    document.addEventListener(type, () => {
      pressing = type === 'pointerdown';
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
