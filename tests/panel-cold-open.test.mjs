import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mode, tab, tick } from './fake-chrome.mjs';

await import('../src/background.js');

test('a cold Floating click whose side panel open is refused after the mode loads leaves the tab disabled', async () => {
  const page = tab(1, 1, 'https://example.com/');
  page.url = 'https://example.com/';
  const stored = new Map();
  chrome.sidePanel.getOptions = async ({ tabId }) => stored.get(tabId) ?? {};
  chrome.sidePanel.setOptions = async (options) => {
    stored.set(options.tabId, options.enabled ? { enabled: true, path: options.path } : { enabled: false });
  };
  chrome.tabs.query = async ({ active, windowId }) => [page].filter((candidate) => (active === undefined || candidate.active === active) && (windowId === undefined || candidate.windowId === windowId)).map((candidate) => ({ ...candidate }));
  const opening = Promise.withResolvers();
  chrome.sidePanel.open = () => opening.promise;
  chrome.action.onClicked.dispatch({ ...page });
  mode.resolve({ sidebarMode: 'overlay' });
  for (let i = 0; i < 8; i += 1) {
    await tick();
  }
  opening.reject(new Error('No active side panel for tabId: 1'));
  for (let i = 0; i < 12; i += 1) {
    await tick();
  }
  assert.equal(stored.get(1)?.enabled ?? false, false, JSON.stringify(stored.get(1)));
});
