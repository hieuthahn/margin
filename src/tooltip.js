const SHOW_DELAY_MS = 180;
const WARM_MS = 600;
const GAP_PX = 6;
const EDGE_PX = 4;

/**
 * Tell whether an element gets the quick tooltip: icon-only controls, or anything marked with data-tip-text.
 * @param {Element} element
 * @returns {boolean}
 */
function wantsTip (element) {
  return element.hasAttribute('data-tip-text') || !element.textContent.trim();
}

/**
 * Show a quick tooltip for icon-only buttons in place of the slow native title.
 * @param {Document} [doc]
 */
export function installTooltips (doc = document) {
  const tip = doc.createElement('div');
  tip.className = 'tip';
  tip.setAttribute('role', 'tooltip');
  tip.popover = 'manual';
  doc.body.append(tip);
  let target = null;
  let timer = 0;
  let hiddenAt = 0;

  const adopt = (element) => {
    const title = element.getAttribute('title');
    if (title === null) {
      return;
    }
    element.removeAttribute('title');
    element.dataset.tip = title;
    if (title && !element.hasAttribute('data-tip-text')) {
      element.setAttribute('aria-label', title);
    }
  };

  const place = () => {
    const label = target?.dataset.tip || target?.getAttribute('aria-label') || '';
    if (!target?.isConnected || !label) {
      hide();

      return;
    }
    tip.textContent = label;
    // Measure from the corner: at the old spot the box can shrink against the viewport edge and report a stale width.
    tip.style.top = '0px';
    tip.style.left = '0px';
    if (!tip.matches(':popover-open')) {
      tip.showPopover();
    }
    const rect = target.getBoundingClientRect();
    const above = rect.top - tip.offsetHeight - GAP_PX;
    const top = above >= EDGE_PX ? above : rect.bottom + GAP_PX;
    const left = Math.min(Math.max(EDGE_PX, rect.left + (rect.width - tip.offsetWidth) / 2), innerWidth - tip.offsetWidth - EDGE_PX);
    tip.style.top = `${top}px`;
    tip.style.left = `${left}px`;
    tip.dataset.side = above >= EDGE_PX ? 'above' : 'below';
  };

  const show = (element, instant) => {
    clearTimeout(timer);
    adopt(element);
    target = element;
    const warm = instant || performance.now() - hiddenAt < WARM_MS || tip.matches(':popover-open');
    tip.classList.toggle('instant', warm);
    timer = setTimeout(place, warm ? 0 : SHOW_DELAY_MS);
  };

  function hide () {
    clearTimeout(timer);
    if (tip.matches(':popover-open')) {
      tip.hidePopover();
      hiddenAt = performance.now();
    }
    target = null;
  }

  const controlAt = (node) => {
    const element = node instanceof Element ? node.closest('[data-tip-text], button, a[href], [role="button"]') : null;

    return element && element !== tip && wantsTip(element) && (element.hasAttribute('title') || element.dataset.tip || element.hasAttribute('aria-label')) ? element : null;
  };

  doc.addEventListener('pointerover', (event) => {
    if (event.pointerType === 'touch' || event.buttons) {
      return;
    }
    const element = controlAt(event.target);
    if (element && element !== target) {
      show(element, false);
    } else if (!element && target) {
      hide();
    }
  });
  doc.addEventListener('pointerleave', hide);
  doc.addEventListener('pointerdown', hide, true);
  doc.addEventListener('scroll', (event) => {
    if (target && (event.target === doc || event.target.contains?.(target))) {
      hide();
    }
  }, true);
  doc.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      hide();
    }
  });
  doc.addEventListener('focusin', (event) => {
    const element = controlAt(event.target);
    if (element?.matches(':focus-visible')) {
      show(element, true);
    }
  });
  doc.addEventListener('focusout', (event) => {
    if (controlAt(event.target) === target) {
      hide();
    }
  });
  doc.defaultView.addEventListener('blur', hide);

  new MutationObserver((mutations) => {
    for (const { target: element } of mutations) {
      if (element.hasAttribute('title') && ('tip' in element.dataset || element === target)) {
        adopt(element);
        if (element === target) {
          place();
        }
      }
    }
  }).observe(doc.body, { subtree: true, attributes: true, attributeFilter: ['title'] });
}
