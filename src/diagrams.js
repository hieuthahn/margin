import DOMPurify from 'dompurify';
import { t } from './i18n.js';

// A separate instance, since the reply sanitizer's hooks strip the classes and styles a diagram draws with.
const svgPurifier = DOMPurify(window);

let loading = null;
let nextId = 0;

/**
 * Load Pele once; its SVG takes colors from the --pele-* tokens set in the panel CSS.
 * @returns {Promise<typeof import('pele/lazy')>}
 */
function loadPele () {
  loading ??= import('pele/lazy');

  return loading;
}

const SHIMMER_MS = 1400;
const CANVAS_PADDING_PX = 12;
const SETTLE_EASING = 'cubic-bezier(0.23, 1, 0.32, 1)';

const LABEL_PATTERN = /\[[^\]]*\]|\([^)]*\)|\{[^}]*\}|"[^"]*"|\|[^|]*\|/g;
const LINK_PATTERN = /\s*(?:<?-+\.?-*>|<?=+>|-{3,}|-\.+-)\s*/;

/**
 * Count the ranks of the longest chain in a top-down flowchart.
 * @param {Array<string>} lines
 * @returns {number}
 */
function flowchartRanks (lines) {
  const next = new Map();
  for (const line of lines) {
    const ids = line.replace(LABEL_PATTERN, '').split(LINK_PATTERN).map((part) => part.trim()).filter((part) => /^[\w-]+$/.test(part));
    for (const [index, id] of ids.entries()) {
      next.set(id, next.get(id) ?? new Set());
      if (index > 0) {
        next.get(ids[index - 1]).add(id);
      }
    }
  }
  const depth = new Map();
  const walk = (id, seen) => {
    if (depth.has(id)) {
      return depth.get(id);
    }
    if (seen.has(id)) {
      return 0;
    }
    seen.add(id);
    const below = Math.max(0, ...[...next.get(id)].map((child) => walk(child, seen)));
    seen.delete(id);
    depth.set(id, below + 1);

    return below + 1;
  };

  return Math.max(1, ...[...next.keys()].map((id) => walk(id, new Set())));
}

/**
 * Guess the drawn height of a diagram from its Mermaid source, fitted to Pele renders in the panel.
 * @param {string} code
 * @returns {number}
 */
export function estimateDiagramHeight (code) {
  const lines = code.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('%%'));
  const head = lines.shift() ?? '';
  let height = 260;
  if (/^sequenceDiagram/.test(head)) {
    height = 180 + 33 * lines.filter((line) => /^[\w-]+\s*[-.]*[-=]>>?|^[\w-]+\s*-[-x)]/.test(line)).length;
  } else if (/^(flowchart|graph)\s+(LR|RL)/.test(head)) {
    height = 118;
  } else if (/^(flowchart|graph)/.test(head)) {
    height = 26 + 92 * flowchartRanks(lines);
  }

  return Math.min(720, Math.max(120, height));
}

/**
 * Hide each mermaid code block behind a fixed-height placeholder so the reply does not jump while the diagram is pending.
 * @param {DocumentFragment | HTMLElement} root
 */
export function holdDiagramSpace (root) {
  for (const block of root.querySelectorAll('.code-block[data-language="mermaid"]:not([data-diagram])')) {
    if (block.previousElementSibling?.classList.contains('diagram-skeleton')) {
      continue;
    }
    const skeleton = document.createElement('div');
    skeleton.className = 'diagram-skeleton';
    skeleton.setAttribute('role', 'status');
    skeleton.dataset.label = t('diagram.pending');
    skeleton.style.animationDelay = `${-Math.round(performance.now() % SHIMMER_MS)}ms`;
    skeleton.style.minBlockSize = `${estimateDiagramHeight(block.querySelector('pre code')?.textContent ?? '')}px`;
    block.before(skeleton);
    block.hidden = true;
  }
}

/**
 * Swap a placeholder for the drawn figure, easing the height change when the two differ.
 * @param {HTMLElement | null} skeleton
 * @param {HTMLElement} figure
 * @param {HTMLElement} block
 */
function settleFigure (skeleton, figure, block) {
  const from = skeleton?.offsetHeight ?? 0;
  block.before(figure);
  skeleton?.remove();
  const to = figure.offsetHeight;
  if (!from || Math.abs(to - from) < 4 || matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return;
  }
  figure.animate([{ blockSize: `${from}px`, opacity: 0.4 }, { blockSize: `${to}px`, opacity: 1 }], { duration: 220, easing: SETTLE_EASING });
}

/**
 * Draw every finished mermaid code block under root as a diagram, keeping the code one click away; a block that fails to parse stays as code with a short note.
 * @param {HTMLElement} root
 * @returns {Promise<void>}
 */
export async function renderDiagrams (root) {
  holdDiagramSpace(root);
  const blocks = [...root.querySelectorAll('.code-block[data-language="mermaid"]:not([data-diagram])')];
  if (!blocks.length) {
    return;
  }
  for (const block of blocks) {
    block.dataset.diagram = 'pending';
  }
  const { renderAsync } = await loadPele();
  const fontFamily = getComputedStyle(document.body).fontFamily;
  for (const block of blocks) {
    const skeleton = block.previousElementSibling?.classList.contains('diagram-skeleton') ? block.previousElementSibling : null;
    try {
      const maxWidth = Math.max(160, block.parentElement.clientWidth - CANVAS_PADDING_PX * 2);
      const { svg, width } = await renderAsync(block.querySelector('pre code').textContent, { idPrefix: `margin-diagram-${nextId++}-`, fontFamily, fontSize: 13, maxWidth, links: false, images: false });
      const figure = document.createElement('figure');
      figure.className = 'diagram';
      const canvas = document.createElement('div');
      canvas.className = 'diagram-canvas';
      canvas.replaceChildren(svgPurifier.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true }, RETURN_DOM_FRAGMENT: true }));
      canvas.querySelector('svg').style.width = `${Math.ceil(width)}px`;
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'diagram-toggle';
      toggle.textContent = t('diagram.showCode');
      figure.append(canvas, toggle);
      settleFigure(skeleton, figure, block);
      block.dataset.diagram = 'done';
    } catch {
      skeleton?.remove();
      block.hidden = false;
      const note = document.createElement('p');
      note.className = 'diagram-failed';
      note.textContent = t('diagram.failed');
      block.after(note);
      block.dataset.diagram = 'failed';
    }
  }
}

/**
 * Switch a diagram between the drawing and its Mermaid code.
 * @param {HTMLButtonElement} button
 */
export function toggleDiagramCode (button) {
  const block = button.closest('.diagram').nextElementSibling;
  block.hidden = !block.hidden;
  button.textContent = t(block.hidden ? 'diagram.showCode' : 'diagram.hideCode');
}
