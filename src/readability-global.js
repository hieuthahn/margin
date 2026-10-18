import { Readability } from '@mozilla/readability';

window.__marginReadability = (documentClone) => new Readability(documentClone).parse();
