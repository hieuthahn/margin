import { Readability } from '@mozilla/readability';
import { htmlToMarkdown, pageMarkdown } from './html-markdown.js';

window.__marginReadability = (documentClone) => new Readability(documentClone, { keepClasses: true }).parse();
window.__marginMarkdown = htmlToMarkdown;
window.__marginPageMarkdown = pageMarkdown;
