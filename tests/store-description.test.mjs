import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { extractDescription, minLength, refusals } from './e2e/store-listing/description.mjs';

const listing = readFileSync(new URL('../docs/store-listing.md', import.meta.url), 'utf8');
const sample = '**Description, English.**\n\n> First line.\n>\n> - A bullet.\n\n**Description, Vietnamese.**\n\n> Dòng đầu.\n\n**Screenshots** rest';

test('each description comes out without its blockquote markers and stops at the next section', () => {
  assert.equal(extractDescription(sample, 'en'), 'First line.\n\n- A bullet.');
  assert.equal(extractDescription(sample, 'vi'), 'Dòng đầu.');
});

test('an unknown language or a missing section throws instead of returning empty text', () => {
  assert.throws(() => extractDescription(sample, 'fr'), /Unknown language/);
  assert.throws(() => extractDescription('no headings here', 'en'), /no \*\*Description, English/);
});

test('an empty or short description is refused, so a broken extraction never blanks the store field', () => {
  assert.match(refusals('').join(), /0 characters/);
  assert.match(refusals('x'.repeat(minLength - 1)).join(), /fewer than/);
});

test('a description that names a provider the store flagged is refused', () => {
  assert.match(refusals(`${'x'.repeat(minLength)} Use Groq or OpenAI.`).join(), /names OpenAI, Groq/);
});

test('both descriptions in the listing pass, so the fill script accepts what ships today', () => {
  assert.deepEqual(refusals(extractDescription(listing, 'en')), []);
  assert.deepEqual(refusals(extractDescription(listing, 'vi')), []);
});
