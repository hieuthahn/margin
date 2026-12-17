import { Readability, isProbablyReaderable } from '@mozilla/readability';
import { htmlToMarkdown, pageMarkdown } from './html-markdown.js';
import { composedDocument } from './shadow-clone.js';

window.__marginReadability = (doc) => new Readability(composedDocument(doc), { keepClasses: true }).parse();
window.__marginReaderable = (doc) => isProbablyReaderable(composedDocument(doc));
window.__marginMarkdown = htmlToMarkdown;
window.__marginPageMarkdown = pageMarkdown;
