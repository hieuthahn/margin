import { emptyHint, errorFixes, errorRetries, thread } from './panel-dom.js';
import { followBottom, syncOnboardingLock } from './panel-session.js';
import { t } from './i18n.js';
import { hostOf, requestNative, requestOrigin, setAllSites } from './permissions.js';
import { state } from './panel-state.js';

/**
 * Show an error with a retry button and, when there is more to say, a details toggle.
 * The same error again, right after itself or after its retry, bumps a counter and shakes the card instead of stacking.
 * Fallback notes between the two errors are dropped, so a chain that fails again reads as one card.
 * @param {string} text
 * @param {{ retry: (card: HTMLElement) => unknown, detail?: string, action?: { label: string, run: () => unknown } }} options action adds a button for the fix, such as granting a permission
 * @returns {HTMLElement}
 */
export function showError (text, { retry, detail = '', action }) {
  const { repeatOf, fallbackNotes } = findRepeat(text);
  const card = repeatOf ?? buildErrorCard(text);
  const carried = repeatOf ? Number(card.dataset.count) : state.pendingRetry?.text === text ? state.pendingRetry.count : 0;
  errorRetries.set(card, retry);
  setErrorDetail(card, detail);
  setErrorAction(card, action);
  if (repeatOf) {
    fallbackNotes.forEach((note) => note.remove());
  } else {
    thread.append(card);
  }
  if (carried && !card.classList.contains('is-permission')) {
    card.dataset.count = String(carried + 1);
    const badge = card.querySelector('.error-count');
    badge.textContent = `×${carried + 1}`;
    badge.hidden = false;
    card.classList.remove('is-repeat');
    void card.offsetWidth;
    card.classList.add('is-repeat');
  }
  state.pendingRetry = null;
  emptyHint.hidden = true;
  syncOnboardingLock();
  followBottom();

  return card;
}

/**
 * Find the error card the new error repeats: the last thread item, or the last one before only fallback notes.
 * @param {string} text
 * @returns {{ repeatOf: HTMLElement | null, fallbackNotes: Array<Element> }}
 */
function findRepeat (text) {
  const fallbackNotes = [];
  let item = thread.lastElementChild;
  while (item?.classList.contains('is-fallback')) {
    fallbackNotes.push(item);
    item = item.previousElementSibling;
  }
  const repeatOf = item?.classList.contains('error') && item.dataset.text === text ? item : null;

  return { repeatOf, fallbackNotes };
}

/**
 * Build an empty error card with its retry and details buttons wired.
 * @param {string} text
 * @returns {HTMLElement}
 */
export function buildErrorCard (text) {
  const card = document.createElement('div');
  card.className = 'message error enter';
  card.setAttribute('role', 'alert');
  Object.assign(card.dataset, { text, count: '1' });
  card.innerHTML = '<p class="error-line"><span class="error-text"></span><span class="error-count" hidden></span></p><p class="error-detail" hidden></p><div class="error-actions"><button type="button" class="error-action error-retry"></button><button type="button" class="error-action error-more" aria-expanded="false" hidden></button></div>';
  card.querySelector('.error-text').textContent = text;
  const retryButton = card.querySelector('.error-retry');
  retryButton.textContent = t('error.retry');
  retryButton.addEventListener('click', async () => {
    const run = errorRetries.get(card);
    if (!run || card.classList.contains('is-retrying')) {
      return;
    }
    card.classList.add('is-retrying');
    retryButton.disabled = true;
    retryButton.textContent = t('error.retrying');
    state.pendingRetry = { text, count: Number(card.dataset.count) };
    try {
      await run(card);
    } finally {
      if (state.pendingRetry?.text === text) {
        state.pendingRetry = null;
      }
      card.classList.remove('is-retrying');
      retryButton.disabled = false;
      retryButton.textContent = t('error.retry');
    }
  });
  const moreButton = card.querySelector('.error-more');
  moreButton.addEventListener('click', () => {
    const open = moreButton.getAttribute('aria-expanded') !== 'true';
    moreButton.setAttribute('aria-expanded', String(open));
    moreButton.textContent = t(open ? 'error.hideDetails' : 'error.details');
    card.querySelector('.error-detail').hidden = !open;
  });

  return card;
}

/**
 * Put the extra explanation on an error card and show its toggle only when there is one.
 * @param {HTMLElement} card
 * @param {string} detail
 */
export function setErrorDetail (card, detail) {
  const trimmed = detail.trim();
  const text = trimmed.replace(/^\w*Error: /, '') === card.dataset.text ? '' : trimmed;
  const moreButton = card.querySelector('.error-more');
  card.querySelector('.error-detail').textContent = text;
  moreButton.hidden = !text;
  if (moreButton.getAttribute('aria-expanded') !== 'true') {
    moreButton.textContent = t('error.details');
  }
  if (!text) {
    card.querySelector('.error-detail').hidden = true;
    moreButton.setAttribute('aria-expanded', 'false');
  }
}

/**
 * Show the card's fix button for this error, or hide it when there is none.
 * @param {HTMLElement} card
 * @param {{ label: string, run: () => unknown, permission?: boolean } | undefined} action permission styles the card as a request for access instead of a failure
 */
export function setErrorAction (card, action) {
  let button = card.querySelector('.error-fix');
  if (!button) {
    button = document.createElement('button');
    button.type = 'button';
    button.className = 'error-action error-fix';
    button.addEventListener('click', () => errorFixes.get(card)?.(card));
    card.querySelector('.error-actions').prepend(button);
  }
  button.hidden = !action;
  button.textContent = action?.label ?? '';
  card.classList.toggle('is-permission', Boolean(action?.permission));
  card.setAttribute('role', action?.permission ? 'status' : 'alert');
  errorFixes.set(card, action?.run);
}

/**
 * Offer to let Margin reach the site an error was blocked on, then retry the card.
 * @param {unknown} error
 * @returns {{ permission: true, label: string, run: (card: HTMLElement) => Promise<void> } | undefined}
 */
export function siteAccessAction (error) {
  if (!error?.siteAccess) {
    return undefined;
  }

  return {
    permission: true,
    label: t('permission.allowSite', { host: hostOf(error.siteAccess) }),
    run: async (card) => {
      if (await requestOrigin(error.siteAccess).catch(() => false)) {
        card.querySelector('.error-retry')?.click();
      }
    },
  };
}

/**
 * Offer the permission an error needs: a blocked site, or native messaging for Codex and Claude.
 * @param {unknown} error
 * @returns {{ permission: true, label: string, run: (card: HTMLElement) => Promise<void> } | undefined}
 */
export function permissionAction (error) {
  if (error?.allSites) {
    return {
      permission: true,
      label: t('permission.allowAllSites'),
      run: async (card) => {
        if (await setAllSites(true).catch(() => false)) {
          card.querySelector('.error-retry')?.click();
        }
      },
    };
  }
  if (!error?.nativeAccess) {
    return siteAccessAction(error);
  }

  return {
    permission: true,
    label: t('permission.allowNative'),
    run: async (card) => {
      if (await requestNative().catch(() => false)) {
        card.querySelector('.error-retry')?.click();
      }
    },
  };
}

/**
 * Describe an error for the details toggle: the detail it carries, or its type and raw message.
 * @param {unknown} error
 * @returns {string}
 */
export function errorDetail (error) {
  if (typeof error?.detail === 'string') {
    return error.detail;
  }

  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}
