import { postToHost } from './panel-dom.js';

const NO_DRAG = 'button, a, input, textarea, select, .dd';

/**
 * Let the toolbar drag the floating card by reporting pointer deltas to the host.
 * @returns {Promise<void>}
 */
export async function mountToolbarDrag () {
  const toolbar = document.querySelector('.toolbar');
  const root = document.documentElement;
  const flag = (mode) => root.toggleAttribute('data-float', mode !== 'push');
  flag((await chrome.storage.local.get('sidebarMode')).sidebarMode);
  chrome.storage.onChanged.addListener((changes) => {
    if (changes.sidebarMode) {
      flag(changes.sidebarMode.newValue);
    }
  });
  toolbar.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !root.hasAttribute('data-float') || event.target.closest(NO_DRAG)) {
      return;
    }
    event.preventDefault();
    const { screenX, screenY, pointerId } = event;
    const send = (phase, moveEvent) => postToHost({ type: 'margin:drag', phase, sx: screenX, sy: screenY, dx: moveEvent ? moveEvent.screenX - screenX : 0, dy: moveEvent ? moveEvent.screenY - screenY : 0 });
    const stop = () => {
      toolbar.removeEventListener('pointermove', follow);
      toolbar.removeEventListener('pointerup', finish);
      toolbar.removeEventListener('pointercancel', finish);
      root.removeAttribute('data-dragging');
      send('end');
    };
    const follow = (moveEvent) => (moveEvent.buttons === 0 ? stop() : send('move', moveEvent));
    const finish = (endEvent) => {
      send('move', endEvent);
      stop();
    };
    toolbar.setPointerCapture(pointerId);
    root.setAttribute('data-dragging', '');
    send('start');
    toolbar.addEventListener('pointermove', follow);
    toolbar.addEventListener('pointerup', finish, { once: true });
    toolbar.addEventListener('pointercancel', finish, { once: true });
  });
  toolbar.addEventListener('dblclick', (event) => {
    if (root.hasAttribute('data-float') && !event.target.closest(NO_DRAG)) {
      postToHost({ type: 'margin:drag-reset' });
    }
  });
}
