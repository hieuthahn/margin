const PANE_ALIASES = Object.freeze({ microphone: 'general', shortcut: 'general' });

/**
 * Show the settings pane a hash names, falling back to the first pane.
 * @param {string} hash
 */
function showPane (hash) {
  const panes = [...document.querySelectorAll('.settings-pane')];
  const wanted = PANE_ALIASES[hash] ?? hash;
  const key = panes.some((pane) => pane.dataset.pane === wanted) ? wanted : panes[0].dataset.pane;
  for (const pane of panes) {
    pane.hidden = pane.dataset.pane !== key;
  }
  for (const link of document.querySelectorAll('[data-pane-link]')) {
    if (link.dataset.paneLink === key) {
      link.setAttribute('aria-current', 'page');
      link.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } else {
      link.removeAttribute('aria-current');
    }
  }
}

/**
 * Bring the pane holding an element into view, so a field that failed validation can take focus.
 * @param {Element} element
 */
export function showPaneOf (element) {
  const pane = element.closest('.settings-pane');
  if (pane?.hidden) {
    history.replaceState(null, '', `#${pane.dataset.pane}`);
    showPane(pane.dataset.pane);
  }
}

/**
 * Tell whether this page runs as a tab or inside Margin itself, never framed by a website.
 * @returns {boolean}
 */
export function isTrustedFrame () {
  if (window === window.parent) {
    return true;
  }
  try {
    return window.parent.location.origin === location.origin;
  } catch {
    return false;
  }
}

/**
 * Show one settings pane at a time, following the address hash so links and reloads keep the place.
 */
export function mountSectionNav () {
  const embedded = new URLSearchParams(location.search).has('embedded');
  document.documentElement.classList.toggle('embedded', embedded);
  if (embedded) {
    window.addEventListener('blur', () => window.parent.postMessage({ type: 'margin:blur' }, location.origin));
    window.addEventListener('keydown', (event) => {
      const ownsEscape = event.target.closest?.('textarea, [contenteditable="true"]') || document.querySelector('dialog[open]');
      if (event.key === 'Escape' && !event.defaultPrevented && !ownsEscape) {
        window.parent.postMessage({ type: 'margin:close-settings' }, location.origin);
      }
    });
  }
  showPane(location.hash.slice(1));
  window.addEventListener('hashchange', () => {
    showPane(location.hash.slice(1));
    window.scrollTo({ top: 0 });
  });
}
