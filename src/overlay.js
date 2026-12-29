/**
 * Open, close or hide the in-page sidebar; injected into the tab, so it must stay self-contained.
 * Reaching a page that still loads, it waits for DOMContentLoaded and the first paint before it adds anything.
 * @param {'toggle' | 'open' | 'restore' | 'close' | 'heal' | 'capture-hide' | 'capture-show'} action
 * @param {number} [tabId]
 * @param {string} [token] one-time token the framed panel must present
 * @returns {Promise<boolean | 'kept'>} whether the sidebar is open afterwards, or 'kept' when a restore framed no panel
 */
export async function controlOverlay (action, tabId, token) {
  const HOST_TAG = 'margin-sidebar';
  const STALE_TAGS = 'margin-sidebar, crest-ai-sidebar';
  const OPEN_MS = 160;
  const CLOSE_MS = 110;
  const DOUBLE_CLICK_MS = 260;
  const SETTLE_MS = 600;
  const PAINT_LIMIT_MS = 1000;
  const PUSH_STYLE_ID = 'margin-push-style';
  const FLOAT_GAP = 12;
  const FLOAT_ROUND = 16;
  const FLOAT_SLACK = 64;
  const DEFAULT_WIDTH = 400;
  const MIN_WIDTH = 320;
  const alive = () => Boolean(globalThis.chrome?.runtime?.id);
  const tellBackground = (message) => {
    if (alive()) {
      chrome.runtime.sendMessage(message).catch(() => {});
    }
  };
  const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));

  const build = () => {
    const listening = new AbortController();
    const { signal } = listening;
    const host = document.createElement(HOST_TAG);
    const shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      :host {
        all: initial !important;
        --gap: ${FLOAT_GAP}px !important;
        --round: ${FLOAT_ROUND}px !important;
        position: fixed !important;
        inset: var(--gap) var(--gap) auto auto !important;
        z-index: 2147483647 !important;
        display: block !important;
        width: min(var(--margin-width, ${DEFAULT_WIDTH}px), calc(100vw - 2 * var(--gap))) !important;
        height: max(min(360px, 100vh - 2 * var(--gap)), calc(100vh - 2 * var(--gap) - ${FLOAT_SLACK}px)) !important;
        border-radius: var(--round) !important;
        opacity: 0 !important;
        visibility: hidden !important;
        transition: opacity ${CLOSE_MS}ms ease, visibility 0s linear ${CLOSE_MS}ms !important;
      }
      :host([data-side="left"]) { inset-inline: var(--gap) auto !important; }
      :host([data-moved]) { inset: var(--fy) auto auto var(--fx) !important; }
      :host([data-open]) {
        opacity: 1 !important;
        visibility: visible !important;
        transition: opacity ${OPEN_MS}ms ease-out, visibility 0s !important;
      }
      :host([data-instant]), :host([data-capture]) { transition: none !important; }
      :host([data-resizing]) .frame { pointer-events: none; }
      .grip {
        position: absolute;
        inset-block: var(--round);
        inset-inline: -4px auto;
        z-index: 1;
        width: 8px;
        cursor: ew-resize;
      }
      .grip::after {
        content: "";
        position: absolute;
        inset-block: 0;
        inset-inline: 3px;
        background: oklch(51.1% 0.23 277 / 0.6);
        opacity: 0;
        transition: opacity 150ms ease;
      }
      :host([data-resizing]) .grip::after { opacity: 1; }
      @media (hover: hover) and (pointer: fine) { .grip:hover::after { opacity: 1; } }
      :host([data-side="left"]) .grip { inset-inline: auto -4px; }
      :host([data-capture]) { visibility: hidden !important; }
      .shield { position: fixed; inset: 0; cursor: grabbing; }
      @media (prefers-reduced-motion: reduce) {
        :host, :host([data-open]) { transition: none !important; }
      }
      .frame {
        display: block;
        width: 100%;
        height: 100%;
        border: 0;
        border-radius: var(--round);
        box-shadow: 0 0 0 1px oklch(50% 0 none / 0.22), 0 24px 64px -8px oklch(0% 0 none / 0.3), 0 6px 16px oklch(0% 0 none / 0.12);
        color-scheme: normal;
      }
    `;
    const frame = document.createElement('iframe');
    frame.className = 'frame';
    frame.allow = 'clipboard-write; microphone; language-model; web-share';
    frame.title = 'Margin';
    frame.src = chrome.runtime.getURL(`panel.html?embedded=1&tab=${tabId}${action === 'restore' ? '&restored=1' : ''}`);
    const grip = document.createElement('div');
    grip.className = 'grip';
    const gripTitles = { vi: 'Kéo để đổi độ rộng, nhấp đúp để về mặc định', en: 'Drag to resize, double-click to reset' };
    const vietnamClock = ['Asia/Ho_Chi_Minh', 'Asia/Saigon'].includes(Intl.DateTimeFormat().resolvedOptions().timeZone);
    const browserLocale = vietnamClock || navigator.language.toLowerCase().startsWith('vi') ? 'vi' : 'en';
    grip.title = gripTitles[browserLocale];
    shadow.append(style, grip, frame);

    let width = DEFAULT_WIDTH;
    let moved = null;
    const place = (x, y) => {
      moved = {
        x: Math.round(Math.min(Math.max(x, 0), Math.max(0, window.innerWidth - host.offsetWidth))),
        y: Math.round(Math.min(Math.max(y, 0), Math.max(0, window.innerHeight - host.offsetHeight))),
      };
      host.style.setProperty('--fx', `${moved.x}px`);
      host.style.setProperty('--fy', `${moved.y}px`);
      host.setAttribute('data-moved', '');
    };
    const keepInside = () => {
      if (moved) {
        place(moved.x, moved.y);
      }
    };
    const saveFloat = () => {
      if (alive()) {
        chrome.storage.local.set({ floatPosition: moved }).catch(() => {});
      }
    };
    const shield = document.createElement('div');
    shield.className = 'shield';
    let dragStart = null;
    const dragBy = (dx, dy) => {
      if (!dragStart || (dx === 0 && dy === 0 && !shield.isConnected)) {
        return;
      }
      if (!shield.isConnected) {
        host.setAttribute('data-dragging', '');
        shadow.append(shield);
      }
      place(dragStart.x + dx, dragStart.y + dy);
    };
    const endDrag = () => {
      if (dragStart) {
        dragStart = null;
        shield.remove();
        host.removeAttribute('data-dragging');
        saveFloat();
      }
    };
    shield.addEventListener('pointermove', (event) => {
      if (event.buttons === 0) {
        endDrag();
      } else {
        dragBy(event.screenX - dragStart.sx, event.screenY - dragStart.sy);
      }
    });
    shield.addEventListener('pointerup', endDrag);
    shield.addEventListener('pointercancel', endDrag);
    const setWidth = (next) => {
      width = Math.round(Math.min(Math.max(next, MIN_WIDTH), window.innerWidth * 0.9));
      host.style.setProperty('--margin-width', `${width}px`);
    };
    window.addEventListener('resize', keepInside, { signal });
    const saveWidth = () => {
      if (alive()) {
        chrome.storage.local.set({ overlayWidth: width }).catch(() => {});
      }
    };
    const setSide = (side) => {
      if (side === 'left') {
        host.setAttribute('data-side', 'left');
      } else {
        host.removeAttribute('data-side');
      }
    };
    const settled = chrome.storage.local.get(['overlayWidth', 'uiLanguage', 'sidebarSide', 'floatPosition']).then(({ overlayWidth, uiLanguage, sidebarSide, floatPosition }) => {
      setSide(sidebarSide);
      if (overlayWidth) {
        setWidth(overlayWidth);
      }
      if (Number.isFinite(floatPosition?.x) && Number.isFinite(floatPosition?.y)) {
        place(floatPosition.x, floatPosition.y);
      }
      if (gripTitles[uiLanguage]) {
        grip.title = gripTitles[uiLanguage];
      }
    }).catch(() => {});

    grip.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      grip.setPointerCapture(event.pointerId);
      host.setAttribute('data-resizing', '');
      const onLeft = host.getAttribute('data-side') === 'left';
      const anchor = onLeft ? host.offsetLeft : host.offsetLeft + host.offsetWidth;
      const follow = (moveEvent) => {
        setWidth((onLeft ? moveEvent.clientX : window.innerWidth - moveEvent.clientX) - FLOAT_GAP);
        if (moved) {
          place(onLeft ? anchor : anchor - host.offsetWidth, moved.y);
        }
      };
      const finish = () => {
        grip.removeEventListener('pointermove', follow);
        host.removeAttribute('data-resizing');
        saveWidth();
      };
      grip.addEventListener('pointermove', follow);
      grip.addEventListener('pointerup', finish, { once: true });
      grip.addEventListener('pointercancel', finish, { once: true });
    });
    grip.addEventListener('dblclick', () => {
      setWidth(DEFAULT_WIDTH);
      keepInside();
      saveWidth();
    });

    const loaded = new Promise((resolve) => {
      frame.addEventListener('load', resolve, { once: true });
      setTimeout(resolve, 600);
    });

    let wanted = false;
    const focusPanel = () => {
      frame.focus();
      frame.contentWindow?.postMessage({ type: 'margin:opened' }, new URL(frame.src).origin);
    };
    const setOpen = async (open, { instant = false } = {}) => {
      wanted = open;
      host.toggleAttribute('data-instant', instant);
      if (open) {
        await Promise.all([loaded, settled]);
        keepInside();
        await nextFrame();
        if (!wanted) {
          return false;
        }
        host.setAttribute('data-open', '');
        openedAt = performance.now();
        if (!instant || !globalThis.__marginPageTouched) {
          focusPanel();
        }
      } else {
        host.removeAttribute('data-open');
        if (host.contains(document.activeElement) || document.activeElement === host) {
          document.activeElement.blur();
        }
      }
      tellBackground({ type: 'overlay-state', open });

      return open;
    };

    let closeOnOutside = false;
    let openedAt = -Infinity;
    let pressed = null;
    chrome.storage.local.get('closeOnOutsideClick').then(({ closeOnOutsideClick }) => {
      closeOnOutside = Boolean(closeOnOutsideClick);
    }).catch(() => {});
    const followSettings = (changes) => {
      if (changes.closeOnOutsideClick) {
        closeOnOutside = Boolean(changes.closeOnOutsideClick.newValue);
      }
      if (changes.sidebarSide) {
        host.setAttribute('data-instant', '');
        setSide(changes.sidebarSide.newValue);
      }
    };
    chrome.storage.onChanged.addListener(followSettings);
    const closeFromOutside = () => {
      if (alive() && closeOnOutside && host.hasAttribute('data-open')) {
        setOpen(false);
      }
    };
    let closeTimer = 0;
    window.addEventListener('pointerdown', (event) => {
      clearTimeout(closeTimer);
      pressed = event.button === 0 && !event.composedPath().includes(host) ? { x: event.clientX, y: event.clientY } : null;
    }, { capture: true, signal });
    window.addEventListener('pointerup', (event) => {
      const start = pressed;
      pressed = null;
      // A drag, a double-click or a fresh selection feeds the chat context, so only a lone plain click closes.
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 6) {
        closeTimer = setTimeout(() => {
          if (String(getSelection() ?? '').trim() === '') {
            closeFromOutside();
          }
        }, DOUBLE_CLICK_MS);
      }
    }, { capture: true, signal });
    // A click into a page iframe never reaches this document and leaves activeElement on the sidebar; a page script stealing focus moves it elsewhere.
    const closeIfPageFrameFocused = () => {
      setTimeout(() => {
        if (!pressed && document.hasFocus() && document.activeElement === host && performance.now() - openedAt > SETTLE_MS) {
          closeFromOutside();
        }
      }, 0);
    };

    let lastSelection = '';
    let selectionTimer = 0;
    const shareSelection = () => {
      const text = String(getSelection() ?? '').trim();
      if (!host.hasAttribute('data-open') || text.length < 3 || text === lastSelection) {
        return;
      }
      if (!hostChannel) {
        return;
      }
      lastSelection = text;
      hostChannel.port1.postMessage({ type: 'margin:selection', text: text.slice(0, 50000), url: location.href });
    };
    document.addEventListener('selectionchange', () => {
      if (!alive()) {
        return;
      }
      clearTimeout(selectionTimer);
      selectionTimer = setTimeout(shareSelection, 350);
    }, { signal });

    // The panel answers over a private channel, since anything it posted to this window would also reach the page's own scripts.
    const HANDSHAKE_MS = 250;
    const HANDSHAKE_TRIES = 20;
    let channels = [];
    let hostChannel = null;
    let handshake = 0;
    let handshakeFailed = false;
    let frameToken = token;
    const listen = (channel) => (event) => {
      if (!alive()) {
        return;
      }
      if (event.data?.type === 'margin:port-ack') {
        clearInterval(handshake);
        handshakeFailed = false;
        channels.filter((other) => other !== channel).forEach((other) => other.port1.close());
        channels = [channel];
        hostChannel = channel;
      } else if (event.data?.type === 'margin:selection-skipped') {
        lastSelection = '';
      } else if (event.data?.type === 'margin:selection-request') {
        lastSelection = '';
        shareSelection();
      } else if (event.data?.type === 'margin:close') {
        setOpen(false);
      } else if (event.data?.type === 'margin:drag') {
        const { phase, sx, sy, dx, dy } = event.data;
        if (phase === 'start' && [sx, sy].every(Number.isFinite)) {
          const { left, top } = host.getBoundingClientRect();
          dragStart = { x: left, y: top, sx, sy };
        } else if (phase === 'move' && [dx, dy].every(Number.isFinite)) {
          dragBy(dx, dy);
        } else if (phase === 'end') {
          endDrag();
        }
      } else if (event.data?.type === 'margin:drag-reset') {
        moved = null;
        host.removeAttribute('data-moved');
        chrome.storage.local.remove('floatPosition').catch(() => {});
      } else if (event.data?.type === 'margin:blur') {
        closeIfPageFrameFocused();
      }
    };
    const offerPort = () => {
      const channel = new MessageChannel();
      channel.port1.onmessage = listen(channel);
      channels.push(channel);
      frame.contentWindow?.postMessage({ type: 'margin:port', token: frameToken }, new URL(frame.src).origin, [channel.port2]);
    };
    // The panel may still be starting when the frame loads, so the port is offered again until the panel confirms it.
    frame.addEventListener('load', () => {
      handshakeFailed = false;
      clearInterval(handshake);
      channels.forEach((channel) => channel.port1.close());
      channels = [];
      hostChannel = null;
      offerPort();
      let tries = 1;
      handshake = setInterval(() => {
        tries += 1;
        if (tries > HANDSHAKE_TRIES) {
          clearInterval(handshake);
          handshakeFailed = true;
        } else {
          offerPort();
        }
      }, HANDSHAKE_MS);
    });

    // React 18 rebuilds a page with a foreign element beside its body, but accepts one at the body's end, so a restore moves out only at load.
    if (action === 'restore' && document.readyState !== 'complete') {
      document.body.append(host);
      document.addEventListener('readystatechange', () => {
        const wasFocused = document.activeElement === host;
        setTimeout(() => {
          if (host.isConnected) {
            document.documentElement.moveBefore(host, null);
          }
          if (wasFocused && document.activeElement !== host) {
            focusPanel();
          }
        });
      }, { once: true, signal });
    } else {
      document.documentElement.append(host);
    }
    // A page that removes or re-appends the host drops the panel's window for good, while a panel that reloads itself keeps it.
    const panelWindow = frame.contentWindow;

    return {
      isOpen: () => host.hasAttribute('data-open'),
      reviveWith: (freshToken) => {
        if (handshakeFailed) {
          frameToken = freshToken;
          frame.src = frame.getAttribute('src');
        }
      },
      setOpen,
      toggle: () => setOpen(!wanted),
      restore: () => (wanted ? 'kept' : setOpen(true, { instant: true })),
      isDetached: () => frame.contentWindow !== panelWindow,
      discard: () => {
        wanted = false;
        listening.abort();
        chrome.storage.onChanged.removeListener(followSettings);
        clearInterval(handshake);
        host.removeAttribute('data-open');
      },
      setCaptureHidden: async (hidden) => {
        host.toggleAttribute('data-capture', hidden);
        await nextFrame();
        await nextFrame();
      },
    };
  };

  if (globalThis.__marginPageTouched === undefined) {
    globalThis.__marginPageTouched = false;
    for (const type of ['pointerdown', 'keydown']) {
      window.addEventListener(type, ({ target }) => {
        globalThis.__marginPageTouched ||= target.localName !== HOST_TAG;
      }, true);
    }
  }
  if (document.readyState !== 'complete' && !globalThis.__marginOverlay) {
    if (document.readyState === 'loading') {
      await new Promise((resolve) => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
    }
    // The starting panel would delay the page's own first paint on a slow machine; a page that paints nothing gets it after the limit.
    // All calls share one wait, so an older click never runs after a newer one.
    globalThis.__marginPainted ??= new Promise((resolve) => {
      const observer = new PerformanceObserver((list) => list.getEntriesByName('first-contentful-paint').length && finish());
      const finish = () => {
        observer.disconnect();
        resolve();
      };
      observer.observe({ type: 'paint', buffered: true });
      setTimeout(finish, PAINT_LIMIT_MS);
    });
    await globalThis.__marginPainted;
    if (action === 'restore' && globalThis.__marginOverlay) {
      return 'kept';
    }
    // A click on the button of a tab whose panel is not back yet asks for the panel.
    action = action === 'toggle' ? 'open' : action;
  }
  if (action === 'restore' && document.readyState !== 'complete' && document.body?.localName !== 'body') {
    return 'kept';
  }
  // A page that rewrites its document drops the host, and its frame cannot start twice.
  if (globalThis.__marginOverlay?.isDetached()) {
    globalThis.__marginOverlay.discard();
    globalThis.__marginOverlay = undefined;
  }
  if (!globalThis.__marginOverlay) {
    // After an extension update this script runs in a fresh isolated world, so the old sidebar element is orphaned.
    const stale = [...document.querySelectorAll(STALE_TAGS)];
    const wasOpen = stale.some((host) => host.hasAttribute('data-open'));
    for (const host of stale) {
      host.remove();
    }
    document.getElementById(PUSH_STYLE_ID)?.remove();
    if (action.startsWith('capture') || (action === 'heal' && !wasOpen)) {
      return false;
    }
    if (action === 'close' || (wasOpen && action === 'toggle')) {
      tellBackground({ type: 'overlay-state', open: false });

      return false;
    }
    globalThis.__marginOverlay = build();
    if (wasOpen) {
      return globalThis.__marginOverlay.setOpen(true, { instant: true });
    }
  }
  const overlay = globalThis.__marginOverlay;
  if (['toggle', 'open', 'restore'].includes(action) && !overlay.isOpen()) {
    overlay.reviveWith(token);
  }

  switch (action) {
    case 'toggle':
      return overlay.toggle();
    case 'open':
      return overlay.setOpen(true);
    case 'heal':
      return overlay.isOpen();
    case 'restore':
      return overlay.restore();
    case 'close':
      return overlay.setOpen(false);
    case 'capture-hide':
      await overlay.setCaptureHidden(true);

      return overlay.isOpen();
    case 'capture-show':
      await overlay.setCaptureHidden(false);

      return overlay.isOpen();
    default:
      return overlay.isOpen();
  }
}

/**
 * Tell whether the in-page sidebar can be injected into a tab with this URL.
 * @param {string | undefined} url
 * @returns {boolean}
 */
export function canHostOverlay (url) {
  return /^https?:\/\//.test(url ?? '') && !/^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore|addons\.mozilla\.org)(?:[/?#]|$)/.test(url);
}
