import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { mode, saved, tick } from './fake-chrome.mjs';

const TAB = { id: 7, windowId: 1, url: 'https://example.com/article' };
const injections = [];
let settle = async () => [{ result: true }];

chrome.scripting.executeScript = async (injection) => {
  injections.push(injection);

  return settle();
};
chrome.storage.session.remove = async (keys) => [keys].flat().forEach((key) => delete saved[key]);
mode.resolve({ sidebarMode: 'overlay' });
await import('../src/background.js');

const flush = async () => {
  for (let turn = 0; turn < 10; turn += 1) {
    await tick();
  }
};
const update = async (changeInfo, tab = TAB) => {
  chrome.tabs.onUpdated.dispatch(tab.id, changeInfo, tab);
  await flush();
};
const refuse = async () => {
  throw new Error('Cannot access contents of the page.');
};

beforeEach(async () => {
  await flush();
  for (const key of Object.keys(saved)) {
    delete saved[key];
  }
  saved.overlayTabs = [TAB.id];
  injections.length = 0;
  settle = async () => [{ result: true }];
});

test('a finished page gets its open panel back', async () => {
  await update({ status: 'complete' });
  assert.deepEqual(injections.map(({ args }) => args[0]), ['restore']);
});

test('a tab whose panel is closed gets nothing', async () => {
  saved.overlayTabs = [];
  await update({ status: 'loading', url: TAB.url });
  await update({ status: 'complete' });
  assert.equal(injections.length, 0);
});

test('a page that cannot host the panel gets nothing', async () => {
  await update({ status: 'loading' }, { ...TAB, url: 'chrome://settings' });
  await update({ status: 'complete' }, { ...TAB, url: undefined });
  assert.equal(injections.length, 0);
});

test('a refused restore on a finished page marks the panel closed', async () => {
  settle = refuse;
  await update({ status: 'complete' });
  assert.deepEqual(saved.overlayTabs, []);
});

test('a title change restores nothing', async () => {
  await update({ title: 'New title' });
  assert.equal(injections.length, 0);
});

test('the first click on the toolbar button waits for the page as before', async () => {
  saved.overlayTabs = [];
  chrome.action.onClicked.dispatch(TAB);
  await flush();
  assert.deepEqual(injections.map(({ args, injectImmediately }) => [args[0], Boolean(injectImmediately)]), [['toggle', false]]);
});
