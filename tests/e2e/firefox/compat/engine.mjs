/**
 * Build the in-page helpers that resolve Playwright selectors and act on the elements they find.
 * @returns {object}
 */
function engine () {
  const normalize = (text) => (text ?? '').replace(/\s+/g, ' ').trim();
  const textOf = (element) => normalize(element.textContent);
  const matchesText = (element, matcher) => (matcher.re !== undefined
    ? new RegExp(matcher.re, matcher.flags).test(textOf(element))
    : textOf(element).toLowerCase().includes(matcher.s.toLowerCase()));
  const visible = (element) => {
    if (!element?.isConnected) {
      return false;
    }
    if (element.nodeType !== 1) {
      return false;
    }
    const style = getComputedStyle(element);
    if (style.display === 'contents') {
      return [...element.children].some(visible);
    }
    if (element.checkVisibility && !element.checkVisibility({ visibilityProperty: true })) {
      return false;
    }
    const rect = element.getBoundingClientRect();

    return rect.width > 0 && rect.height > 0;
  };
  const ordered = (elements) => [...new Set(elements)].sort((a, b) => {
    if (a === b) {
      return 0;
    }

    return a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
  });
  const PSEUDO = /:(has-text|text-is)\((["'])((?:\\.|(?!\2).)*)\2\)/g;
  const queryCss = (root, selector) => {
    const doc = root.ownerDocument ?? root;
    const marks = [];
    const css = selector.replace(PSEUDO, (whole, kind, quote, raw) => {
      const text = raw.replace(/\\(.)/g, '$1');
      const name = `data-pw-mark-${marks.length}`;
      for (const element of doc.querySelectorAll('*')) {
        const own = textOf(element);
        const hit = kind === 'text-is' ? own === normalize(text) : own.toLowerCase().includes(normalize(text).toLowerCase());
        if (hit) {
          element.setAttribute(name, '');
          marks.push([element, name]);
        }
      }
      if (!marks.some(([, mark]) => mark === name)) {
        marks.push([null, name]);
      }

      return `[${name}]`;
    });
    try {
      return [...root.querySelectorAll(css)];
    } finally {
      marks.forEach(([element, name]) => element?.removeAttribute(name));
    }
  };
  const queryText = (root, raw) => {
    const quoted = /^(["'])(.*)\1$/.exec(raw);
    const wanted = normalize(quoted ? quoted[2] : raw);
    const hit = (element) => (quoted ? textOf(element) === wanted : textOf(element).toLowerCase().includes(wanted.toLowerCase()));
    return [...root.querySelectorAll('*')].filter((element) => hit(element) && ![...element.children].some(hit));
  };
  const queryChain = (root, selector) => {
    let current = [root];
    for (const part of selector.split(/\s+>>\s+/)) {
      const nth = /^nth=(-?\d+)$/.exec(part.trim());
      if (nth) {
        const index = Number(nth[1]);
        current = [current.at(index)].filter(Boolean);
      } else if (part.trim().startsWith('text=')) {
        current = ordered(current.flatMap((scope) => queryText(scope, part.trim().slice(5))));
      } else {
        current = ordered(current.flatMap((scope) => queryCss(scope, part.trim())));
      }
    }

    return current;
  };
  const resolve = (spec, base) => {
    let list = [base ?? document];
    for (const step of spec) {
      if (step.css !== undefined) {
        list = ordered(list.flatMap((scope) => queryChain(scope, step.css)));
      } else if (step.hasText) {
        list = list.filter((element) => matchesText(element, step.hasText));
      } else if (step.hasNotText) {
        list = list.filter((element) => !matchesText(element, step.hasNotText));
      } else if (step.has) {
        list = list.filter((element) => resolve(step.has, element).length > 0);
      } else if (step.visible !== undefined) {
        list = list.filter((element) => visible(element) === step.visible);
      } else if (step.nth !== undefined) {
        list = [list.at(step.nth)].filter(Boolean);
      }
    }

    return list;
  };
  const composedContains = (element, target) => {
    for (let node = target; node; node = node.parentNode ?? node.host) {
      if (node === element) {
        return true;
      }
    }

    return false;
  };
  const ancestorsOf = function * (element) {
    for (let node = element.parentElement; node; node = node.parentElement) {
      const { overflowX, overflowY } = getComputedStyle(node);
      if (/(auto|scroll|hidden)/.test(overflowX + overflowY) && (node.scrollHeight > node.clientHeight || node.scrollWidth > node.clientWidth)) {
        yield node;
      }
    }
  };
  const frames = () => new Promise((done) => setTimeout(done, 34));
  const EVENT_TYPES = {
    MouseEvent: ['auxclick', 'click', 'contextmenu', 'dblclick', 'mousedown', 'mouseenter', 'mouseleave', 'mousemove', 'mouseout', 'mouseover', 'mouseup'],
    PointerEvent: ['gotpointercapture', 'lostpointercapture', 'pointercancel', 'pointerdown', 'pointerenter', 'pointerleave', 'pointermove', 'pointerout', 'pointerover', 'pointerup'],
    KeyboardEvent: ['keydown', 'keyup', 'keypress'],
    FocusEvent: ['blur', 'focus', 'focusin', 'focusout'],
    DragEvent: ['drag', 'dragend', 'dragenter', 'dragexit', 'dragleave', 'dragover', 'dragstart', 'drop'],
    WheelEvent: ['wheel'],
    InputEvent: ['beforeinput', 'input'],
  };
  const eventClass = (type) => Object.entries(EVENT_TYPES).find(([, types]) => types.includes(type))?.[0] ?? 'Event';
  const fill = (element, value) => {
    element.focus();
    if (element.isContentEditable) {
      const range = document.createRange();
      range.selectNodeContents(element);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    } else if (typeof element.select === 'function') {
      element.select();
    }
    const done = value ? document.execCommand('insertText', false, value) : document.execCommand('delete', false);
    const now = element.isContentEditable ? element.textContent : element.value;
    if (!done || now !== value) {
      if (element.isContentEditable) {
        element.textContent = value;
      } else {
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')?.set;
        setter ? setter.call(element, value) : (element.value = value);
      }
      element.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: value }));
    }
    element.dispatchEvent(new Event('change', { bubbles: true }));
  };

  return {
    resolve,
    async run (request, base, user) {
      const list = () => resolve(request.spec ?? [], base);
      const element = base;
      switch (request.action) {
        case 'pick': {
          const found = list();
          if (request.state === 'visible') {
            return found.find(visible) ?? null;
          }
          if (request.state === 'attached') {
            return found[0] ?? null;
          }
          if (request.state === 'hidden') {
            return !found.some(visible);
          }

          return found.length === 0;
        }
        case 'all':
          return list();
        case 'count':
          return list().length;
        case 'evalFirst': {
          const [first] = list();
          if (!first) {
            throw new Error(`failed to find element matching selector "${request.selector}"`);
          }

          return user(first, request.arg);
        }
        case 'evalAll':
          return user(list(), request.arg);
        case 'eval':
          return user(element, request.arg);
        case 'evalPage':
          return user(request.arg);
        case 'anyVisible':
          return list().some(visible);
        case 'text':
          return element.textContent;
        case 'innerText':
          return element.innerText;
        case 'innerHTML':
          return element.innerHTML;
        case 'attr':
          return element.getAttribute(request.arg);
        case 'value':
          return element.value;
        case 'checked':
          return Boolean(element.checked ?? element.getAttribute('aria-checked') === 'true');
        case 'disabled':
          return element.matches(':disabled') || element.getAttribute('aria-disabled') === 'true';
        case 'visible':
          return visible(element);
        case 'rect': {
          const rect = element.getBoundingClientRect();

          return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
        }
        case 'scroll':
          element.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });

          return true;
        case 'prepare': {
          if (!visible(element)) {
            return { ready: false, reason: 'not visible' };
          }
          if (request.arg?.enabled && (element.matches(':disabled') || element.getAttribute('aria-disabled') === 'true')) {
            return { ready: false, reason: 'not enabled' };
          }
          const align = request.arg?.align;
          const box = element.getBoundingClientRect();
          const clipped = [...ancestorsOf(element)].some((scroller) => {
            const area = scroller.getBoundingClientRect();

            return box.top < area.top || box.bottom > area.bottom || box.left < area.left || box.right > area.right;
          });
          const shown = box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight && box.right <= innerWidth && !clipped;
          if (align || !shown) {
            element.scrollIntoView({ block: align ?? 'center', inline: align ?? 'center', behavior: 'instant' });
          }
          const before = element.getBoundingClientRect();
          await frames();
          const after = element.getBoundingClientRect();
          if (before.x !== after.x || before.y !== after.y || before.width !== after.width || before.height !== after.height) {
            return { ready: false, reason: `not stable: ${JSON.stringify([before, after].map((rect) => [rect.x, rect.y, rect.width, rect.height]))}` };
          }
          const x = after.left + after.width / 2;
          const y = after.top + after.height / 2;
          const hit = element.getRootNode().elementFromPoint?.(x, y) ?? document.elementFromPoint(x, y);
          if (request.arg?.hit && hit && !composedContains(element, hit)) {
            return { ready: false, reason: `intercepted by <${hit.tagName.toLowerCase()} class="${hit.className}">` };
          }

          return { ready: true };
        }
        case 'focus':
          element.focus();

          return true;
        case 'blur':
          element.blur();

          return true;
        case 'fill':
          fill(element, request.arg);

          return true;
        case 'selectText':
          element.select?.();

          return true;
        case 'select': {
          const wanted = [request.arg].flat().map((value) => (typeof value === 'object' ? value : { value, label: value }));
          const options = [...element.options];
          const chosen = options.filter((option) => wanted.some((want) => option.value === want.value || option.label === want.label));
          options.forEach((option) => {
            option.selected = chosen.includes(option);
          });
          element.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
          element.dispatchEvent(new Event('change', { bubbles: true }));

          return chosen.map((option) => option.value);
        }
        case 'dispatch': {
          const Kind = window[eventClass(request.arg.type)] ?? Event;
          element.dispatchEvent(new Kind(request.arg.type, { bubbles: true, cancelable: true, composed: true, ...request.arg.init }));

          return true;
        }
        case 'window':
          return element.contentWindow;
        default:
          throw new Error(`unknown action ${request.action}`);
      }
    },
  };
}

export const ENGINE = engine.toString();
