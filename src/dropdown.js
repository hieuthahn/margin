import { t } from './i18n.js';

const CHEVRON_ICON = '<svg class="dd-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const CHECK_ICON = '<svg class="dd-check" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
const TYPEAHEAD_MS = 600;
const GAP = 4;

let nextId = 0;

/**
 * @typedef {{ value: string, label?: string, hint?: string, icon?: string, action?: boolean, divided?: boolean }} DropdownOption an `action` option fires an `action` event instead of becoming the value, `divided` draws a rule above it, `icon` is trusted SVG markup
 */

/**
 * Normalize plain strings into option records.
 * @param {ReadonlyArray<string | DropdownOption>} options
 * @returns {Array<DropdownOption>}
 */
function normalize (options) {
  return options.map((option) => (typeof option === 'string' ? { value: option, label: option } : { label: option.value, ...option }));
}

/**
 * Build a dropdown that looks like the rest of the UI and behaves like a select or, when searchable, a combobox.
 * The root element exposes `value`, `placeholder` and `setOptions`, fires bubbling `input` and `change` events, and `pick` whenever a value is chosen, even the current one.
 * @param {{
 *   options: ReadonlyArray<string | DropdownOption>,
 *   value?: string,
 *   placeholder?: string,
 *   searchable?: boolean,
 *   allowCustom?: boolean,
 *   label?: string,
 *   emptyText?: string,
 *   dataset?: Record<string, string>,
 *   id?: string,
 *   icon?: string,
 * }} config
 * @returns {HTMLDivElement & { value: string, placeholder: string, setOptions: (options: ReadonlyArray<string | DropdownOption>) => void }}
 */
export function createDropdown ({ options, value = '', placeholder = '', searchable = false, allowCustom = false, label = '', emptyText = t('dropdown.empty'), dataset = {}, id, icon = '' }) {
  const uid = `dd-${nextId++}`;
  const root = document.createElement('div');
  root.className = icon ? 'dd dd-menu' : 'dd';
  if (id) {
    root.id = id;
  }
  Object.assign(root.dataset, dataset);

  const trigger = document.createElement(searchable ? 'div' : 'button');
  trigger.className = 'dd-trigger';
  let focusTarget;
  let textElement;
  if (searchable) {
    trigger.innerHTML = `<input class="dd-input" type="text" autocomplete="off" spellcheck="false">${CHEVRON_ICON}`;
    focusTarget = trigger.querySelector('input');
  } else {
    trigger.type = 'button';
    trigger.innerHTML = `${icon}<span class="dd-text"></span>${CHEVRON_ICON}`;
    focusTarget = trigger;
    textElement = trigger.querySelector('.dd-text');
  }
  focusTarget.setAttribute('role', 'combobox');
  focusTarget.setAttribute('aria-haspopup', 'listbox');
  focusTarget.setAttribute('aria-expanded', 'false');
  focusTarget.setAttribute('aria-controls', `${uid}-list`);
  if (label) {
    focusTarget.setAttribute('aria-label', label);
  }
  if (searchable) {
    focusTarget.setAttribute('aria-autocomplete', 'list');
  }

  const pop = document.createElement('div');
  pop.className = 'dd-pop';
  pop.id = `${uid}-list`;
  pop.setAttribute('role', 'listbox');
  pop.popover = 'manual';
  root.append(trigger, pop);

  let items = normalize(options);
  let current = value;
  let hint = placeholder;
  let visible = [];
  let active = -1;
  let typed = '';
  let typedAt = 0;

  const isOpen = () => pop.matches(':popover-open');
  const labelOf = (optionValue) => items.find((item) => item.value === optionValue)?.label ?? optionValue;

  const paintTrigger = () => {
    const known = items.some((item) => item.value === current);
    const text = known || current ? labelOf(current) : '';
    if (searchable) {
      if (document.activeElement !== focusTarget || !isOpen()) {
        focusTarget.value = text;
      }
      focusTarget.placeholder = hint;
    } else {
      textElement.textContent = text || hint;
      textElement.classList.toggle('is-placeholder', !text);
    }
  };

  const emit = () => {
    root.dispatchEvent(new Event('input', { bubbles: true }));
    root.dispatchEvent(new Event('change', { bubbles: true }));
  };

  const moveGlide = (element, glide) => {
    const shown = Boolean(element?.offsetHeight);
    const jump = shown && (!glide || !pop.hasAttribute('data-glide'));
    pop.toggleAttribute('data-glide', shown);
    if (!shown) {
      return;
    }
    pop.classList.toggle('is-glide-instant', jump);
    pop.style.setProperty('--glide-x', `${element.offsetLeft}px`);
    pop.style.setProperty('--glide-y', `${element.offsetTop}px`);
    pop.style.setProperty('--glide-w', `${element.offsetWidth}px`);
    pop.style.setProperty('--glide-h', `${element.offsetHeight}px`);
    if (jump) {
      void pop.offsetWidth;
      pop.classList.remove('is-glide-instant');
    }
  };

  const setActive = (index, { scroll = true, glide = false } = {}) => {
    active = visible.length ? Math.max(0, Math.min(index, visible.length - 1)) : -1;
    let activeElement = null;
    for (const [position, element] of [...pop.querySelectorAll('.dd-opt')].entries()) {
      element.classList.toggle('is-active', position === active);
      if (position === active) {
        activeElement = element;
        if (scroll) {
          element.scrollIntoView({ block: 'nearest' });
        }
      }
    }
    moveGlide(activeElement, glide);
    if (active >= 0) {
      focusTarget.setAttribute('aria-activedescendant', `${uid}-opt-${active}`);
    } else {
      focusTarget.removeAttribute('aria-activedescendant');
    }
  };

  const renderList = (query = '') => {
    const needle = query.trim().toLowerCase();
    visible = needle ? items.filter((item) => `${item.label} ${item.value} ${item.hint ?? ''}`.toLowerCase().includes(needle)) : [...items];
    if (allowCustom && needle && !items.some((item) => item.value.toLowerCase() === needle)) {
      visible.unshift({ value: query.trim(), label: t('dropdown.useCustom', { value: query.trim() }), custom: true });
    }
    const elements = visible.map((item, index) => {
      const element = document.createElement('div');
      element.className = 'dd-opt';
      element.id = `${uid}-opt-${index}`;
      element.setAttribute('role', 'option');
      element.setAttribute('aria-selected', String(item.value === current));
      element.dataset.index = String(index);
      element.classList.toggle('is-divided', Boolean(item.divided));
      element.innerHTML = `${item.icon ?? ''}<span class="dd-opt-text"><span class="dd-opt-label"></span></span>${CHECK_ICON}`;
      element.querySelector('.dd-opt-label').textContent = item.label;
      if (item.hint) {
        const hintElement = document.createElement('span');
        hintElement.className = 'dd-opt-hint';
        hintElement.textContent = item.hint;
        element.querySelector('.dd-opt-text').append(hintElement);
      }
      if (item.custom) {
        element.classList.add('is-custom');
      }

      return element;
    });
    if (elements.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'dd-empty';
      empty.textContent = emptyText;
      elements.push(empty);
    }
    pop.replaceChildren(...elements);
    const selected = visible.findIndex((item) => item.value === current);
    setActive(needle ? 0 : Math.max(selected, 0));
  };

  const place = () => {
    const rect = trigger.getBoundingClientRect();
    if (!icon) {
      pop.style.minWidth = `${rect.width}px`;
    }
    pop.style.maxHeight = '280px';
    const below = window.innerHeight - rect.bottom - GAP;
    const flip = below < Math.min(pop.offsetHeight, 200) && rect.top > below;
    pop.dataset.side = flip ? 'top' : 'bottom';
    pop.style.maxHeight = `${Math.max(120, Math.min(280, flip ? rect.top - GAP * 2 : below - GAP))}px`;
    const height = pop.offsetHeight;
    pop.style.top = `${flip ? Math.max(GAP, rect.top - GAP - height) : rect.bottom + GAP}px`;
    const width = pop.offsetWidth;
    pop.style.left = `${Math.max(GAP, Math.min(icon ? rect.right - width : rect.left, window.innerWidth - width - GAP))}px`;
  };

  const onOutside = (event) => {
    if (!root.contains(event.target)) {
      close();
    }
  };
  const onViewport = (event) => {
    if (!pop.contains(event.target)) {
      place();
    }
  };

  const open = () => {
    if (isOpen()) {
      return;
    }
    renderList();
    pop.showPopover();
    place();
    setActive(active);
    root.classList.add('is-open');
    focusTarget.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onOutside, true);
    window.addEventListener('scroll', onViewport, true);
    window.addEventListener('resize', place);
  };

  function close () {
    if (!isOpen()) {
      return;
    }
    pop.hidePopover();
    root.classList.remove('is-open');
    focusTarget.setAttribute('aria-expanded', 'false');
    focusTarget.removeAttribute('aria-activedescendant');
    document.removeEventListener('pointerdown', onOutside, true);
    window.removeEventListener('scroll', onViewport, true);
    window.removeEventListener('resize', place);
    paintTrigger();
  }

  const choose = (index) => {
    const item = visible[index];
    if (!item) {
      return;
    }
    if (item.action) {
      close();
      root.dispatchEvent(new CustomEvent('action', { bubbles: true, detail: item.value }));

      return;
    }
    const changed = item.value !== current;
    current = item.value;
    close();
    paintTrigger();
    if (changed) {
      emit();
    }
    root.dispatchEvent(new CustomEvent('pick', { bubbles: true, detail: item.value }));
  };

  const typeahead = (key) => {
    const now = performance.now();
    typed = now - typedAt > TYPEAHEAD_MS ? key : typed + key;
    typedAt = now;
    const match = visible.findIndex((item) => item.label.toLowerCase().startsWith(typed.toLowerCase()));
    if (match >= 0) {
      setActive(match);
    }
  };

  focusTarget.addEventListener('keydown', (event) => {
    const { key } = event;
    if (!isOpen()) {
      if (key === 'ArrowDown' || key === 'ArrowUp' || (!searchable && (key === 'Enter' || key === ' '))) {
        event.preventDefault();
        open();
      } else if (!searchable && (key === 'Home' || key === 'End')) {
        event.preventDefault();
        open();
        setActive(key === 'Home' ? 0 : visible.length - 1);
      }

      return;
    }
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      event.preventDefault();
      setActive(active + (key === 'ArrowDown' ? 1 : -1));
    } else if (key === 'Home' || key === 'End') {
      if (!searchable) {
        event.preventDefault();
        setActive(key === 'Home' ? 0 : visible.length - 1);
      }
    } else if (key === 'Enter' || (!searchable && key === ' ')) {
      event.preventDefault();
      choose(active);
    } else if (key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (key === 'Tab') {
      close();
    } else if (!searchable && key.length === 1 && !event.metaKey && !event.ctrlKey) {
      typeahead(key);
    }
  });

  if (searchable) {
    focusTarget.addEventListener('input', (event) => {
      event.stopPropagation();
      open();
      renderList(focusTarget.value);
      place();
      if (allowCustom && focusTarget.value.trim() !== current) {
        current = focusTarget.value.trim();
        emit();
      }
    });
    focusTarget.addEventListener('focus', () => focusTarget.select());
    focusTarget.addEventListener('pointerdown', () => {
      if (!isOpen()) {
        requestAnimationFrame(open);
      }
    });
    focusTarget.addEventListener('blur', () => {
      requestAnimationFrame(() => {
        if (!root.contains(document.activeElement)) {
          close();
        }
      });
    });
    trigger.querySelector('.dd-chevron').addEventListener('pointerdown', (event) => {
      event.preventDefault();
      if (isOpen()) {
        close();
      } else {
        focusTarget.focus();
        open();
      }
    });
  } else {
    trigger.addEventListener('click', () => (isOpen() ? close() : open()));
  }

  pop.addEventListener('pointerdown', (event) => event.preventDefault());
  pop.addEventListener('pointermove', (event) => {
    const option = event.target.closest('.dd-opt');
    if (option && Number(option.dataset.index) !== active) {
      setActive(Number(option.dataset.index), { scroll: false, glide: true });
    }
  });
  pop.addEventListener('click', (event) => {
    const option = event.target.closest('.dd-opt');
    if (option) {
      choose(Number(option.dataset.index));
      focusTarget.focus({ preventScroll: true });
    }
  });

  Object.defineProperties(root, {
    value: {
      get: () => current,
      set: (next) => {
        current = String(next ?? '');
        paintTrigger();
      },
    },
    placeholder: {
      get: () => hint,
      set: (next) => {
        hint = next;
        paintTrigger();
      },
    },
  });
  root.setOptions = (next) => {
    items = normalize(next);
    paintTrigger();
    if (isOpen()) {
      renderList(searchable ? focusTarget.value : '');
      place();
    }
  };
  root.focus = (focusOptions) => focusTarget.focus(focusOptions);

  paintTrigger();

  return root;
}
