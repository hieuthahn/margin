import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extractDescription, refusals } from './description.mjs';

const listingPath = fileURLToPath(new URL('../../../docs/store-listing.md', import.meta.url));
const optionLabels = { en: 'Tiếng Anh – en', vi: 'Tiếng Việt – vi' };

/**
 * Run `ardia browse` in this session's tab, and stop with Ardia's own message when it fails.
 * @param {Array<string>} args
 */
function browse (args) {
  try {
    return execFileSync('ardia', ['browse', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    console.error(`ardia browse ${args[0]} failed, nothing was saved.\n${error.stderr}`);
    process.exit(1);
  }
}

/**
 * Evaluate an expression in the Ardia session tab and return its JSON value, dropping Ardia's page-content markers.
 * @param {string} expression
 */
function evaluate (expression) {
  const output = browse(['eval', expression]);

  return JSON.parse(output.split('\n').filter((line) => !line.includes('UNTRUSTED_PAGE_CONTENT')).join('\n'));
}

if (!process.env.AGENT_BROWSER_SESSION) {
  console.error('Run it as AGENT_BROWSER_SESSION="$(ardia browse session)" npm run store:description -- <en|vi>, so it works in the tab your shell opened.');
  process.exit(1);
}
const lang = process.argv[2];
const text = extractDescription(readFileSync(listingPath, 'utf8'), lang);
const reasons = refusals(text);
if (reasons.length) {
  console.error(`Refusing to fill the ${lang} description, because ${reasons.join(' and ')}.`);
  process.exit(1);
}
const shownLanguage = evaluate('document.querySelector("[role=combobox]")?.textContent ?? ""');
if (!shownLanguage.includes(optionLabels[lang])) {
  console.error(`Refusing to fill, because the dashboard shows "${shownLanguage.slice(-30)}" instead of ${optionLabels[lang]}. Switch the Ngôn ngữ menu first.`);
  process.exit(1);
}
browse(['fill', 'textarea', text]);
const filled = evaluate('document.querySelector("textarea").value');
if (filled !== text) {
  console.error(`The ${lang} description reads back as ${filled.length} characters instead of ${text.length}. Do not save the draft.`);
  process.exit(1);
}
console.log(`${lang}: filled ${text.length} characters and read them back. Press Lưu bản nháp to keep them.`);
