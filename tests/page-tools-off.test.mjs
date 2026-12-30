import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

const tab = { id: 7, url: 'https://shop.test/cart', active: true };
let stored = {};
let ran = 0;
globalThis.location = new URL('chrome-extension://test/panel.html');
globalThis.chrome = {
  runtime: { getManifest: () => ({ permissions: [] }), getURL: (path) => path, id: 'test' },
  i18n: { getUILanguage: () => 'en' },
  permissions: { contains: async () => true },
  tabs: { query: async () => [tab], get: async () => tab },
  storage: { local: { get: () => stored }, session: { get: async () => ({}) }, onChanged: { addListener: () => {} } },
  scripting: { executeScript: async ({ args }) => {
    if (!args) {
      return [{ result: [{ name: 'pay', description: 'Pay', inputSchema: '{}' }] }];
    }
    ran += 1;

    return [{ result: { result: 'paid' } }];
  } },
};
const { openPageTools } = await import('../src/webmcp.js');

beforeEach(() => {
  stored = Promise.resolve({ pageTools: true });
  ran = 0;
});

const call = async (change) => {
  const page = await openPageTools();
  change();

  return page.call(page.tools[0], {}, () => {});
};

test('a page tool runs while the setting stays on', async () => {
  assert.deepEqual([await call(() => {}), ran], [{ text: 'paid', failed: false }, 1]);
});

test('a page tool does not run once page tools were turned off, or cannot be checked', async () => {
  for (const change of [() => { stored = Promise.resolve({ pageTools: false }); }, () => { stored = Promise.reject(new Error('storage is gone')); }]) {
    const { text, failed } = await call(change);
    assert.equal(ran, 0);
    assert.equal(failed, true);
    assert.match(text, /did not run/);
    stored = Promise.resolve({ pageTools: true });
  }
});
