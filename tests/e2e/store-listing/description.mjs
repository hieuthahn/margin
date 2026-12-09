export const minLength = 500;
export const bannedNames = ['Claude', 'OpenAI', 'DeepSeek', 'Groq', 'OpenRouter', 'ChatGPT', 'Codex', 'Review PR'];
const headings = { en: '**Description, English.**', vi: '**Description, Vietnamese.**' };

/**
 * Pull one language's store description out of `docs/store-listing.md`, without its blockquote markers.
 * @param {string} listing - The text of `docs/store-listing.md`.
 * @param {'en' | 'vi'} lang
 * @returns {string}
 */
export function extractDescription (listing, lang) {
  const heading = headings[lang];
  if (!heading) {
    throw new Error(`Unknown language "${lang}", expected en or vi`);
  }
  const [, after] = listing.split(heading);
  if (after === undefined) {
    throw new Error(`The listing has no ${heading} section`);
  }
  const block = after.split('\n\n**')[0].replace(/^\n+|\n+$/g, '');

  return block.split('\n').map((line) => line.replace(/^> ?/, '')).join('\n');
}

/**
 * List why a description must not reach the store, so an empty fill or a name the store flagged as keyword stuffing never ships.
 * @param {string} text
 * @returns {Array<string>} the reasons, empty when the text may be filled
 */
export function refusals (text) {
  const reasons = [];
  if (text.trim().length < minLength) {
    reasons.push(`it has ${text.trim().length} characters, fewer than ${minLength}`);
  }
  const named = bannedNames.filter((name) => text.includes(name));
  if (named.length) {
    reasons.push(`it names ${named.join(', ')}, which the store rejected as keyword stuffing on 2026-12-09`);
  }

  return reasons;
}
