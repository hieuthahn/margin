import { labelExpandButton } from './code-blocks.js';

const FENCE_LINE = /^[^\S\n]*(?:```|~~~).*$/gm;

/**
 * Read the code of an unclosed fence that ends the text, or null when only a full render can tell what it holds.
 * @param {string} text
 * @returns {string | null}
 */
function openFenceCode (text) {
  const fences = [...text.matchAll(FENCE_LINE)];
  if (fences.length !== 1 || !/^[`~]/.test(fences[0][0]) || /[\r\0]/.test(text)) {
    return null;
  }
  const start = fences[0].index + fences[0][0].length;

  return text[start] === '\n' ? text.slice(start + 1).replace(/\n{1,2}$/, '') : null;
}

/**
 * Grow the collapsed code block at the end of a streamed reply by text nodes alone, since its new lines are clipped from view.
 * @param {HTMLElement} tail
 * @returns {{ adopt: (text: string) => void, grow: (text: string) => number | null, release: () => void }}
 */
export function createOpenCode (tail) {
  let live = null;

  return {
    /** Take over the block a full render of the same text just drew, if it is a collapsed one. */
    adopt (text) {
      live = null;
      const block = [...tail.children].findLast((child) => !child.classList.contains('stream-fade'));
      if (!block?.matches('.code-block.is-collapsed')) {
        return;
      }
      const code = block.querySelector('pre code');
      const source = openFenceCode(text);
      if (source === null || code.textContent !== `${source}\n`) {
        return;
      }
      const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
      let last = walker.nextNode();
      while (walker.nextNode()) {
        last = walker.currentNode;
      }
      const end = last.splitText(last.length - 1);
      // Text added inside a fading span would join its compositing layer, which then repaints with every word.
      code.append(end);
      live = { block, source, end, expand: block.querySelector('.code-expand') };
    },
    /** Append what the text gained and return its length, or null when the caller must render it whole. */
    grow (text) {
      const source = live?.block.classList.contains('is-collapsed') ? openFenceCode(text) : null;
      if (source === null || !source.startsWith(live.source)) {
        live = null;

        return null;
      }
      const added = source.slice(live.source.length);
      if (added) {
        live.end.before(added);
        live.source = source;
        labelExpandButton(live.expand, source);
      }

      return added.length;
    },
    release () {
      live = null;
    },
  };
}
