import { jumpButton, STICKY_THRESHOLD_PX, thread } from './panel-dom.js';
import { followBottom } from './panel-session.js';
import { state } from './panel-state.js';

/**
 * Keep the thread pinned to its newest message until the user scrolls up, and show the jump button meanwhile.
 */
export function wireThreadScroll () {
  let heightWhenReleased = 0;
  let lastScrollTop = thread.scrollTop;
  const overflows = () => thread.scrollHeight > thread.clientHeight;
  const releaseBottom = () => {
    if (!overflows()) {
      return;
    }
    state.stickToBottom = false;
    jumpButton.classList.add('visible');
    heightWhenReleased = thread.scrollHeight;
    // A pull to the bottom may still owe its scroll event; it must not pass for the user scrolling down.
    lastScrollTop = thread.scrollTop;
  };
  let fitCheckQueued = false;
  const hideJumpWhenAllFits = () => {
    if (fitCheckQueued || !jumpButton.classList.contains('visible')) {
      return;
    }
    fitCheckQueued = true;
    requestAnimationFrame(() => {
      fitCheckQueued = false;
      const isStreaming = Boolean(state.activeRequest);
      const shrankToBottom = !isStreaming && thread.scrollHeight < heightWhenReleased && thread.scrollHeight - thread.scrollTop - thread.clientHeight < 1;
      if (!isStreaming) {
        heightWhenReleased = thread.scrollHeight;
      }
      if (thread.clientHeight > 0 && (!overflows() || shrankToBottom)) {
        state.stickToBottom = true;
        jumpButton.classList.remove('visible');
      }
    });
  };
  new MutationObserver(hideJumpWhenAllFits).observe(thread, { childList: true, subtree: true, characterData: true });
  new ResizeObserver(hideJumpWhenAllFits).observe(thread);
  let touchY = 0;
  thread.addEventListener('scroll', () => {
    const distance = thread.scrollHeight - thread.scrollTop - thread.clientHeight;
    if (distance >= STICKY_THRESHOLD_PX) {
      releaseBottom();
    } else if (thread.scrollTop > lastScrollTop) {
      state.stickToBottom = true;
      jumpButton.classList.remove('visible');
    }
    lastScrollTop = thread.scrollTop;
  }, { passive: true });
  // Scroll events land a frame late, after streamed tokens already pulled the view back down.
  thread.addEventListener('wheel', (event) => {
    if (event.deltaY < 0) {
      releaseBottom();
    }
  }, { passive: true });
  thread.addEventListener('touchstart', (event) => {
    touchY = event.touches[0].clientY;
  }, { passive: true });
  thread.addEventListener('touchmove', (event) => {
    if (event.touches[0].clientY > touchY) {
      releaseBottom();
    }
    touchY = event.touches[0].clientY;
  }, { passive: true });
  thread.addEventListener('pointerdown', (event) => {
    if (event.target === thread && event.offsetX >= thread.clientWidth) {
      releaseBottom();
    }
  });
  thread.addEventListener('keydown', (event) => {
    if (['ArrowUp', 'PageUp', 'Home'].includes(event.key) || (event.key === ' ' && event.shiftKey)) {
      releaseBottom();
    }
  });
  new ResizeObserver(followBottom).observe(thread);
  new MutationObserver(followBottom).observe(thread, { childList: true, subtree: true, characterData: true });
}
