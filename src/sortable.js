const GRIP_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="6" r="1.5"/><circle cx="15" cy="6" r="1.5"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="18" r="1.5"/><circle cx="15" cy="18" r="1.5"/></svg>';
const MOVE_MS = 200;
const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';

/**
 * Build the numbered drag handle shown at the start of a sortable row.
 * @param {number} index
 * @param {string} label
 * @returns {HTMLButtonElement}
 */
export function buildDragHandle (index, label) {
  const handle = document.createElement('button');
  handle.type = 'button';
  handle.className = 'drag-handle';
  handle.dataset.dragHandle = '';
  handle.setAttribute('aria-label', label);
  handle.title = label;
  handle.innerHTML = `${GRIP_ICON}<span class="drag-index"></span>`;
  handle.querySelector('.drag-index').textContent = String(index + 1);

  return handle;
}

/**
 * Tell whether the user asked the system to reduce motion.
 * @returns {boolean}
 */
function reducedMotion () {
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Let rows be reordered by dragging their handle or pressing the arrow keys on it, animating every move.
 * @param {HTMLElement} list
 * @param {{ itemSelector: string, onMove: (from: number, to: number) => void }} options
 */
export function makeSortable (list, { itemSelector, onMove }) {
  list.dataset.sortable = '';
  const items = () => [...list.querySelectorAll(`:scope > ${itemSelector}`)];
  const tops = () => new Map(items().map((item) => [item.dataset.id, item.getBoundingClientRect().top]));

  const slideFrom = (before, { skip } = {}) => {
    if (reducedMotion()) {
      return;
    }
    for (const item of items()) {
      const delta = (before.get(item.dataset.id) ?? 0) - item.getBoundingClientRect().top;
      if (delta && item !== skip) {
        item.animate([{ transform: `translateY(${delta}px)` }, { transform: 'none' }], { duration: MOVE_MS, easing: EASE_OUT });
      }
    }
  };

  const renumber = () => {
    for (const [position, item] of items().entries()) {
      const index = item.querySelector('.drag-index');
      if (index) {
        index.textContent = String(position + 1);
      }
    }
  };

  const flash = (id) => {
    const row = list.querySelector(`${itemSelector}[data-id="${id}"]`);
    row?.classList.add('just-moved');
    row?.addEventListener('animationend', () => row.classList.remove('just-moved'), { once: true });

    return row;
  };

  list.addEventListener('keydown', (event) => {
    const handle = event.target.closest('[data-drag-handle]');
    if (!handle || handle.closest('[data-sortable]') !== list || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) {
      return;
    }
    event.preventDefault();
    const rows = items();
    const from = rows.indexOf(handle.closest(itemSelector));
    const to = from + (event.key === 'ArrowUp' ? -1 : 1);
    if (to < 0 || to >= rows.length) {
      return;
    }
    const id = rows[from].dataset.id;
    const before = tops();
    onMove(from, to);
    slideFrom(before);
    flash(id)?.querySelector('[data-drag-handle]')?.focus();
  });

  list.addEventListener('pointerdown', (event) => {
    const handle = event.target.closest('[data-drag-handle]');
    if (!handle || handle.closest('[data-sortable]') !== list || event.button !== 0) {
      return;
    }
    event.preventDefault();
    const row = handle.closest(itemSelector);
    const from = items().indexOf(row);
    const startY = event.clientY;
    const startTop = row.getBoundingClientRect().top;
    row.classList.add('is-dragging');
    list.classList.add('is-sorting');

    const place = (pointerY) => {
      row.style.transform = 'none';
      const layoutTop = row.getBoundingClientRect().top;
      row.style.transform = `translateY(${pointerY - startY - (layoutTop - startTop)}px) scale(1.02)`;
    };

    const follow = (moveEvent) => {
      const siblings = items().filter((item) => item !== row);
      const next = siblings.find((item) => {
        const rect = item.getBoundingClientRect();

        return moveEvent.clientY < rect.top + rect.height / 2;
      });
      const needsMove = next ? next.previousElementSibling !== row : list.lastElementChild !== row;
      if (needsMove) {
        row.style.transform = 'none';
        const before = tops();
        if (next) {
          list.insertBefore(row, next);
        } else {
          list.append(row);
        }
        slideFrom(before, { skip: row });
        renumber();
      }
      place(moveEvent.clientY);
    };

    const finish = () => {
      document.removeEventListener('pointermove', follow);
      document.removeEventListener('pointerup', finish);
      document.removeEventListener('pointercancel', finish);
      list.classList.remove('is-sorting');
      const id = row.dataset.id;
      const to = items().indexOf(row);
      const before = tops();
      row.style.transform = '';
      row.classList.remove('is-dragging');
      if (to !== from) {
        onMove(from, to);
      }
      slideFrom(before);
      flash(id)?.querySelector('[data-drag-handle]')?.focus({ preventScroll: true });
    };

    // Moving the row in the DOM drops pointer capture, so track the pointer on the document instead.
    document.addEventListener('pointermove', follow);
    document.addEventListener('pointerup', finish);
    document.addEventListener('pointercancel', finish);
  });
}
