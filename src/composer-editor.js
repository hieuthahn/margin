import { Editor, Extension } from '@tiptap/core';
import { Code } from '@tiptap/extension-code';
import { Plugin } from '@tiptap/pm/state';
import { Placeholder } from '@tiptap/extensions';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { Markdown } from '@tiptap/markdown';
import StarterKit from '@tiptap/starter-kit';

const MARKDOWN_PASTE = /^\s{0,3}(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|>|```|~~~|\|.*\|)|\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\)/m;
const LIST_ITEMS = Object.freeze(['listItem', 'taskItem']);

/**
 * Keep formatting from outliving the text that carried it.
 */
const MarkHygiene = Extension.create({
  name: 'markHygiene',
  addProseMirrorPlugins () {
    return [new Plugin({
      appendTransaction (transactions, oldState, newState) {
        const { selection, storedMarks } = newState;
        if (!storedMarks?.length || !selection.empty || !transactions.some((tr) => tr.docChanged) || newState.doc.content.size >= oldState.doc.content.size) {
          return null;
        }
        const { nodeBefore, nodeAfter } = selection.$from;
        const kept = storedMarks.filter((mark) => mark.isInSet(nodeBefore?.marks ?? []) || mark.isInSet(nodeAfter?.marks ?? []));

        return kept.length === storedMarks.length ? null : newState.tr.setStoredMarks(kept);
      },
    })];
  },
});

/**
 * Undo the escapes and link forms the serializer adds where plain Markdown reads the same: intraword underscores and bare URLs.
 * @param {string} markdown
 * @returns {string}
 */
function tidyMarkdown (markdown) {
  return markdown
    .replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (link, text, href) => (text.replace(/\\(.)/g, '$1') === href ? href : link))
    .replace(/(?<=[\p{L}\p{N}])\\_(?=[\p{L}\p{N}])/gu, '_')
    .replace(/\s+$/, '');
}

/**
 * Turn Word's list paragraphs, which carry the bullet as text and the level in an mso-list style, into real nested lists.
 * @param {string} html
 * @returns {string}
 */
export function wordListsToHtml (html) {
  if (!/mso-list/i.test(html)) {
    return html;
  }
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const isItem = (node) => node?.nodeType === Node.ELEMENT_NODE && node.tagName === 'P' && /mso-list:\s*l\d+\s+level\d+/i.test(node.getAttribute('style') ?? '');
  for (const first of [...doc.body.querySelectorAll('p')].filter(isItem)) {
    if (!first.isConnected || isItem(first.previousElementSibling)) {
      continue;
    }
    const run = [first];
    while (isItem(run.at(-1).nextElementSibling)) {
      run.push(run.at(-1).nextElementSibling);
    }
    const stack = [];
    let root = null;
    for (const paragraph of run) {
      const level = Number(/level(\d+)/i.exec(paragraph.getAttribute('style'))[1]);
      const marker = paragraph.querySelector('span');
      const markerText = marker?.textContent.replace(/\s|\u00a0/g, '') ?? '';
      const ordered = /^(\d+|[a-z]|[ivx]+)[.)]$/i.test(markerText);
      if (marker && markerText.length <= 4) {
        marker.remove();
      }
      while (stack.length > level) {
        stack.pop();
      }
      while (stack.length < level) {
        const list = doc.createElement(ordered ? 'ol' : 'ul');
        if (stack.length) {
          (stack.at(-1).lastElementChild ?? stack.at(-1).appendChild(doc.createElement('li'))).append(list);
        } else {
          root = list;
        }
        stack.push(list);
      }
      const item = doc.createElement('li');
      item.innerHTML = paragraph.innerHTML.replace(/^(?:\s|&nbsp;)+/, '');
      stack.at(-1).append(item);
    }
    first.before(root);
    for (const paragraph of run) {
      paragraph.remove();
    }
  }

  return doc.body.innerHTML;
}

/**
 * @typedef {object} ComposerOptions
 * @property {string} placeholder
 * @property {Record<string, string>} [attributes] attributes for the editable element, such as id and role
 * @property {() => void} onSubmit
 * @property {(event: KeyboardEvent) => boolean} [onKeyDown] return true when the key was handled
 * @property {(event: ClipboardEvent) => boolean} [onPaste] return true when the paste was handled
 * @property {() => void} [onInput]
 * @property {() => void} [onFocus]
 * @property {() => void} [onBlur]
 */

/**
 * Mount a Markdown-aware rich text composer, where typed Markdown turns into formatting and the value reads back as Markdown.
 * @param {HTMLElement} host
 * @param {ComposerOptions} options
 */
export function createComposer (host, { placeholder, attributes = {}, onSubmit, onKeyDown = () => false, onPaste = () => false, onInput = () => {}, onFocus = () => {}, onBlur = () => {} }) {
  /**
   * Handle Enter: send, except inside a code block where Enter adds a line and Mod+Enter sends.
   * @param {import('@tiptap/pm/view').EditorView} view
   * @param {KeyboardEvent} event
   * @returns {boolean}
   */
  const handleEnter = (view, event) => {
    const { $from } = view.state.selection;
    const inCode = $from.parent.type.name === 'codeBlock';
    if (event.metaKey || event.ctrlKey) {
      onSubmit();

      return true;
    }
    const fence = !inCode && /^(`{3,}|~{3,})([\w+#-]*)$/.exec($from.parent.textContent);
    if (fence && $from.parentOffset === $from.parent.content.size) {
      return editor.chain().deleteRange({ from: $from.start(), to: $from.end() }).setNode('codeBlock', fence[2] ? { language: fence[2] } : {}).run();
    }
    if (!event.shiftKey) {
      if (inCode) {
        return false;
      }
      onSubmit();

      return true;
    }
    if (inCode) {
      return editor.commands.insertContent('\n');
    }
    const listItem = LIST_ITEMS.find((name) => editor.isActive(name));

    return listItem ? editor.commands.splitListItem(listItem) : editor.commands.splitBlock();
  };

  const editor = new Editor({
    element: host,
    extensions: [
      StarterKit.configure({ link: { openOnClick: false, autolink: false, linkOnPaste: false }, dropcursor: false, code: false }),
      Code.extend({ inclusive: false }),
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit,
      Markdown.configure({ markedOptions: { gfm: true } }),
      Placeholder.configure({ placeholder }),
      MarkHygiene,
    ],
    editorProps: {
      attributes: { spellcheck: 'true', 'aria-multiline': 'true', ...attributes },
      handleKeyDown: (view, event) => {
        if (onKeyDown(event)) {
          return true;
        }
        if (event.key === 'Enter' && !event.isComposing && !view.composing) {
          return handleEnter(view, event);
        }

        return false;
      },
      handleDrop: (view, event) => Boolean(event.dataTransfer?.files.length),
      transformPastedHTML: wordListsToHtml,
      handlePaste: (view, event) => {
        if (onPaste(event)) {
          return true;
        }
        const data = event.clipboardData;
        const text = data?.getData('text/plain') ?? '';
        if (!data?.getData('text/html') && MARKDOWN_PASTE.test(text) && view.state.selection.$from.parent.type.name !== 'codeBlock') {
          editor.commands.insertContent(text, { contentType: 'markdown' });

          return true;
        }

        return false;
      },
    },
    onUpdate: () => onInput(),
    onFocus: () => onFocus(),
    onBlur: () => onBlur(),
  });

  return {
    editor,
    element: editor.view.dom,
    get value () {
      return editor.isEmpty ? '' : tidyMarkdown(editor.getMarkdown());
    },
    set value (markdown) {
      editor.commands.setContent(markdown, { contentType: 'markdown', emitUpdate: true });
      editor.commands.setTextSelection(editor.state.doc.content.size);
    },
    get text () {
      return editor.getText({ blockSeparator: '\n' });
    },
    get isEmpty () {
      return editor.isEmpty;
    },
    focus () {
      editor.commands.focus();
    },
    /**
     * Return the text of the current block from its start to the caret.
     * @returns {string}
     */
    textBeforeCaret () {
      const { $from } = editor.state.selection;

      return $from.parent.textBetween(0, $from.parentOffset, '\n', '￼');
    },
    /**
     * Delete characters right before the caret.
     * @param {number} count
     */
    deleteBeforeCaret (count) {
      const { from } = editor.state.selection;
      editor.commands.deleteRange({ from: Math.max(0, from - count), to: from });
    },
    /**
     * Replace the whole content with plain text, keeping it literal.
     * @param {string} text
     */
    setText (text) {
      editor.commands.setContent(text ? { type: 'doc', content: text.split('\n').map((line) => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] })) } : '', { emitUpdate: true });
      editor.commands.setTextSelection(editor.state.doc.content.size);
    },
    destroy () {
      editor.destroy();
    },
  };
}
