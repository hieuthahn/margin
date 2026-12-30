import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hideSentSecrets, rememberSentSecrets } from '../src/sent-secrets.js';

test('a version header stays readable, since its value also appears in ordinary answers', () => {
  rememberSentSecrets({ 'X-GitHub-Api-Version': '2022-11-28', 'Notion-Version': '2022-06-28', 'Accept-Language': 'en-US,en;q=0.9' });
  assert.equal(hideSentSecrets('created 2022-11-28T07:00:00Z, edited 2022-06-28, en-US,en;q=0.9'), 'created 2022-11-28T07:00:00Z, edited 2022-06-28, en-US,en;q=0.9');
});

test('a key header and a sign-in token are hidden, the longer value first', () => {
  rememberSentSecrets({ 'X-Api-Key': 'fixture-key', 'Accept-Token': 'fixture-accept', Authorization: 'Bearer fixture-key-longer' });
  assert.equal(hideSentSecrets('fixture-key and fixture-key-longer and fixture-accept'), '••• and ••• and •••');
});
