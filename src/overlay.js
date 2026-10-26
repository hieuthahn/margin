/**
 * Open, close or hide the in-page sidebar; injected into the tab, so it must stay self-contained.
 * @param {'toggle' | 'open' | 'restore' | 'close' | 'heal' | 'capture-hide' | 'capture-show'} action
 * @param {number} [tabId]
 * @param {string} [token] one-time token the framed panel must present
 * @returns {Promise<boolean>} whether the sidebar is open afterwards
 */
export async function controlOverlay (action, tabId, token) {
  const HOST_TAG = 'margin-sidebar';
  const STALE_TAGS = 'margin-sidebar, crest-ai-sidebar';
  const OPEN_MS = 160;
  const CLOSE_MS = 110;
  const SETTLE_BLUR_MS = 220;
  const DOUBLE_CLICK_MS = 260;
  const SETTLE_MS = 600;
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
        transform: scale(0.97) !important;
        transform-origin: top center !important;
        visibility: hidden !important;
        transition: opacity ${CLOSE_MS}ms ease, transform ${CLOSE_MS}ms ease, visibility 0s linear ${CLOSE_MS}ms !important;
      }
      :host([data-side="left"]) { inset-inline: var(--gap) auto !important; }
      :host([data-moved]) { inset: var(--fy) auto auto var(--fx) !important; }
      :host([data-mode="push"]) {
        --gap: 0px !important;
        --round: 0px !important;
        inset: 0 0 0 auto !important;
        height: auto !important;
        transform: none !important;
      }
      :host([data-mode="push"][data-side="left"]) { inset: 0 auto 0 0 !important; }
      :host([data-open]) {
        opacity: 1 !important;
        transform: none !important;
        visibility: visible !important;
        transition: opacity ${OPEN_MS}ms ease-out, transform ${OPEN_MS}ms cubic-bezier(0.23, 1, 0.32, 1), visibility 0s !important;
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
      :host([data-mode="push"][data-open]:not([data-instant])) .frame { animation: settle ${SETTLE_BLUR_MS}ms ease-out; }
      @keyframes settle { from { opacity: 0; filter: blur(10px); } to { opacity: 1; filter: blur(0); } }
      @media (prefers-reduced-motion: reduce) {
        :host, :host([data-open]) { transform: none !important; transition: none !important; }
        .frame { animation: none !important; }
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
      :host([data-mode="push"]) .frame { box-shadow: -1px 0 0 oklch(0% 0 none / 0.12); }
      :host([data-mode="push"][data-side="left"]) .frame { box-shadow: 1px 0 0 oklch(0% 0 none / 0.12); }
    `;
    const frame = document.createElement('iframe');
    frame.className = 'frame';
    frame.allow = 'clipboard-write; microphone; language-model; web-share';
    frame.title = 'Margin';
    frame.src = chrome.runtime.getURL(`panel.html?embedded=1&tab=${tabId}&token=${token}`);
    const grip = document.createElement('div');
    grip.className = 'grip';
    const gripTitles = { vi: 'Kéo để đổi độ rộng, nhấp đúp để về mặc định', en: 'Drag to resize, double-click to reset' };
    const vietnamClock = ['Asia/Ho_Chi_Minh', 'Asia/Saigon'].includes(Intl.DateTimeFormat().resolvedOptions().timeZone);
    const browserLocale = vietnamClock || navigator.language.toLowerCase().startsWith('vi') ? 'vi' : 'en';
    grip.title = gripTitles[browserLocale];
    shadow.append(style, grip, frame);

    let width = DEFAULT_WIDTH;
    const edgeGap = () => (host.getAttribute('data-mode') === 'push' ? 0 : FLOAT_GAP);
    let moved = null;
    const floating = () => host.getAttribute('data-mode') !== 'push';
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
      if (moved && floating()) {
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
      if (dragStart) {
        place(dragStart.x + dx, dragStart.y + dy);
      }
    };
    const endDrag = () => {
      if (dragStart) {
        dragStart = null;
        shield.remove();
        host.removeAttribute('data-dragging');
        saveFloat();
      }
    };
    shield.addEventListener('pointermove', (event) => dragBy(event.screenX - dragStart.sx, event.screenY - dragStart.sy));
    shield.addEventListener('pointerup', endDrag);
    shield.addEventListener('pointercancel', endDrag);
    const setWidth = (next) => {
      width = Math.round(Math.min(Math.max(next, MIN_WIDTH), window.innerWidth * 0.9));
      host.style.setProperty('--margin-width', `${width}px`);
      syncPush({ instant: true });
    };
    let pushStyle = null;
    let pushTimer = 0;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const syncPush = ({ instant = false } = {}) => {
      clearTimeout(pushTimer);
      const pushing = host.getAttribute('data-mode') === 'push' && host.hasAttribute('data-open');
      if (!pushing && !pushStyle) {
        return;
      }
      const edge = host.getAttribute('data-side') === 'left' ? 'left' : 'right';
      const still = instant || reducedMotion.matches;
      const write = (px) => {
        const timing = pushing ? `${OPEN_MS}ms cubic-bezier(0.32, 0.72, 0, 1)` : `${CLOSE_MS}ms cubic-bezier(0.23, 1, 0.32, 1)`;
        pushStyle.textContent = `html { margin-${edge}: ${px}px !important; transition: ${still ? 'none' : `margin-${edge} ${timing}`} !important; }`;
      };
      if (!pushStyle) {
        pushStyle = document.createElement('style');
        pushStyle.id = PUSH_STYLE_ID;
        write(0);
      }
      if (!pushStyle.isConnected) {
        document.documentElement.append(pushStyle);
        void document.documentElement.offsetWidth;
      }
      if (pushing) {
        write(Math.min(width, Math.round(window.innerWidth * 0.9)));
      } else {
        write(0);
        const drop = () => {
          pushStyle.remove();
          pushStyle = null;
        };
        if (still) {
          drop();
        } else {
          pushTimer = setTimeout(drop, CLOSE_MS + 50);
        }
      }
    };
    window.addEventListener('resize', () => {
      syncPush({ instant: true });
      keepInside();
    });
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
    const nativePush = Boolean(chrome.runtime.getManifest().side_panel);
    const setMode = (mode) => {
      if (mode === 'push' && !nativePush) {
        host.setAttribute('data-mode', 'push');
      } else {
        host.removeAttribute('data-mode');
      }
      syncPush({ instant: true });
      keepInside();
    };
    const settled = chrome.storage.local.get(['overlayWidth', 'uiLanguage', 'sidebarSide', 'sidebarMode', 'floatPosition']).then(({ overlayWidth, uiLanguage, sidebarSide, sidebarMode, floatPosition }) => {
      setSide(sidebarSide);
      setMode(sidebarMode);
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
        setWidth((onLeft ? moveEvent.clientX : window.innerWidth - moveEvent.clientX) - edgeGap());
        if (moved && floating()) {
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

    const setOpen = async (open, { instant = false } = {}) => {
      if (!host.isConnected) {
        document.documentElement.append(host);
      }
      host.toggleAttribute('data-instant', instant);
      if (open) {
        await Promise.all([loaded, settled]);
        keepInside();
        await nextFrame();
        host.setAttribute('data-open', '');
        syncPush({ instant });
        openedAt = performance.now();
        frame.focus();
        frame.contentWindow?.postMessage({ type: 'margin:opened' }, new URL(frame.src).origin);
      } else {
        host.removeAttribute('data-open');
        syncPush({ instant });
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
    chrome.storage.onChanged.addListener((changes) => {
      if (changes.closeOnOutsideClick) {
        closeOnOutside = Boolean(changes.closeOnOutsideClick.newValue);
      }
      if (changes.sidebarSide) {
        host.setAttribute('data-instant', '');
        setSide(changes.sidebarSide.newValue);
        syncPush({ instant: true });
      }
      if (changes.sidebarMode) {
        setMode(changes.sidebarMode.newValue);
      }
    });
    const closeFromOutside = () => {
      if (alive() && closeOnOutside && host.getAttribute('data-mode') !== 'push' && host.hasAttribute('data-open')) {
        setOpen(false);
      }
    };
    let closeTimer = 0;
    window.addEventListener('pointerdown', (event) => {
      clearTimeout(closeTimer);
      pressed = event.button === 0 && !event.composedPath().includes(host) ? { x: event.clientX, y: event.clientY } : null;
    }, true);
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
    }, true);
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
      lastSelection = text;
      frame.contentWindow?.postMessage({ type: 'margin:selection', text: text.slice(0, 50000), url: location.href }, new URL(frame.src).origin);
    };
    document.addEventListener('selectionchange', () => {
      if (!alive()) {
        return;
      }
      clearTimeout(selectionTimer);
      selectionTimer = setTimeout(shareSelection, 350);
    });

    // The panel answers over a private channel, since anything it posted to this window would also reach the page's own scripts.
    const HANDSHAKE_MS = 250;
    const HANDSHAKE_TRIES = 20;
    let channels = [];
    let handshake = 0;
    const listen = (channel) => (event) => {
      if (!alive()) {
        return;
      }
      if (event.data?.type === 'margin:port-ack') {
        clearInterval(handshake);
        channels.filter((other) => other !== channel).forEach((other) => other.port1.close());
        channels = [channel];
      } else if (event.data?.type === 'margin:close') {
        setOpen(false);
      } else if (event.data?.type === 'margin:drag' && floating()) {
        const { phase, sx, sy, dx, dy } = event.data;
        if (phase === 'start' && [sx, sy].every(Number.isFinite)) {
          const { left, top } = host.getBoundingClientRect();
          dragStart = { x: left, y: top, sx, sy };
          host.setAttribute('data-dragging', '');
          shadow.append(shield);
        } else if (phase === 'move' && [dx, dy].every(Number.isFinite)) {
          dragBy(dx, dy);
        } else if (phase === 'end') {
          endDrag();
        }
      } else if (event.data?.type === 'margin:drag-reset' && floating()) {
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
      frame.contentWindow?.postMessage({ type: 'margin:port' }, new URL(frame.src).origin, [channel.port2]);
    };
    // The panel may still be starting when the frame loads, so the port is offered again until the panel confirms it.
    frame.addEventListener('load', () => {
      clearInterval(handshake);
      channels.forEach((channel) => channel.port1.close());
      channels = [];
      offerPort();
      let tries = 1;
      handshake = setInterval(() => {
        tries += 1;
        if (tries > HANDSHAKE_TRIES) {
          clearInterval(handshake);
        } else {
          offerPort();
        }
      }, HANDSHAKE_MS);
    });

    return {
      isOpen: () => host.hasAttribute('data-open'),
      setOpen,
      setCaptureHidden: async (hidden) => {
        host.toggleAttribute('data-capture', hidden);
        await nextFrame();
        await nextFrame();
      },
    };
  };

  if (!globalThis.__marginOverlay) {
    // After an extension update this script runs in a fresh isolated world, so the old sidebar element is orphaned.
    const stale = [...document.querySelectorAll(STALE_TAGS)];
    const wasOpen = stale.some((host) => host.hasAttribute('data-open'));
    for (const host of stale) {
      host.remove();
    }
    document.getElementById(PUSH_STYLE_ID)?.remove();
    if (action.startsWith('capture') || (['heal', 'close'].includes(action) && !wasOpen)) {
      return false;
    }
    if (wasOpen && (action === 'toggle' || action === 'close')) {
      tellBackground({ type: 'overlay-state', open: false });

      return false;
    }
    globalThis.__marginOverlay = build();
    if (wasOpen) {
      return globalThis.__marginOverlay.setOpen(true, { instant: true });
    }
  }
  const overlay = globalThis.__marginOverlay;

  switch (action) {
    case 'toggle':
      return overlay.setOpen(!overlay.isOpen());
    case 'open':
      return overlay.setOpen(true);
    case 'heal':
      return overlay.isOpen();
    case 'restore':
      return overlay.isOpen() || overlay.setOpen(true, { instant: true });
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
  return /^https?:\/\//.test(url ?? '') && !/^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)/.test(url);
}
