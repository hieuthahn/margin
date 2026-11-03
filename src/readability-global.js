import { Readability } from '@mozilla/readability';
import { htmlToMarkdown, pageMarkdown } from './html-markdown.js';
import { composedDocument } from './shadow-clone.js';

window.__marginReadability = (doc) => new Readability(composedDocument(doc), { keepClasses: true }).parse();
window.__marginMarkdown = htmlToMarkdown;
window.__marginPageMarkdown = pageMarkdown;
