import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { mode, saved, tabs, tick } from './fake-chrome.mjs';

const TAB = { id: 7, windowId: 1, url: 'https://example.com/article' };
const injections = [];
let settle = async () => [{ result: true }];

chrome.scripting.executeScript = async (injection) => {
  injections.push(injection);

  return settle();
};
let reads = 0;
chrome.storage.session.get = async (key) => {
  reads += key === 'overlayTabs' ? 1 : 0;

  return saved;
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
const tokens = () => Object.keys(saved).filter((key) => key.startsWith('panelToken:'));

beforeEach(async () => {
  await flush();
  for (const key of Object.keys(saved)) {
    delete saved[key];
  }
  saved.overlayTabs = [TAB.id];
  injections.length = 0;
  tabs.set(TAB.id, { ...TAB, status: 'complete' });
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

test('a page that starts loading gets its open panel back without waiting for the load', async () => {
  await update({ status: 'loading', url: TAB.url });
  assert.deepEqual(injections.map(({ args, injectImmediately }) => [args[0], injectImmediately]), [['restore', true]]);
});

test('a refused restore on a loading page keeps the panel marked open for the retry', async () => {
  settle = refuse;
  await update({ status: 'loading', url: TAB.url });
  assert.deepEqual(saved.overlayTabs, [TAB.id]);
  settle = async () => [{ result: true }];
  await update({ status: 'complete' });
  assert.equal(injections.length, 2);
  assert.deepEqual(saved.overlayTabs, [TAB.id]);
});

test('a refused restore cleans up after itself', async () => {
  settle = refuse;
  await update({ status: 'loading', url: TAB.url });
  await update({ status: 'complete' });
  assert.deepEqual(tokens(), []);
});

test('a restore that finds the panel in place cleans up after itself, one that frames it does not', async () => {
  await update({ status: 'loading', url: TAB.url });
  assert.equal(tokens().length, 1);
  settle = async () => [{ result: 'kept' }];
  await update({ status: 'complete' });
  assert.equal(tokens().length, 1);
});

test('a click on the toolbar button closes an open panel while the page still loads', async () => {
  chrome.action.onClicked.dispatch(TAB);
  await flush();
  assert.deepEqual(injections.map(({ args, injectImmediately }) => [args[0], injectImmediately]), [['toggle', true]]);
});

test('a refusal from a page the tab has left does not mark the next page closed', async () => {
  const { promise, reject } = Promise.withResolvers();
  settle = () => promise;
  await update({ status: 'complete' });
  settle = async () => [{ result: true }];
  await update({ status: 'loading', url: `${TAB.url}?next` });
  await update({ status: 'complete' });
  reject(new Error('Frame with ID 0 was removed.'));
  await flush();
  assert.deepEqual(saved.overlayTabs, [TAB.id]);
});

test('a refusal that beats the next page to the worker does not mark the tab closed', async () => {
  const { promise, reject } = Promise.withResolvers();
  settle = () => promise;
  await update({ status: 'complete' });
  tabs.set(TAB.id, { ...TAB, status: 'loading' });
  reject(new Error('Frame with ID 0 was removed.'));
  await flush();
  assert.deepEqual(saved.overlayTabs, [TAB.id]);
});

test('a script error reported in the result counts as a refusal', async () => {
  settle = async () => [{ error: new Error('no document') }];
  await update({ status: 'complete' });
  assert.deepEqual(saved.overlayTabs, []);
  assert.deepEqual(tokens(), []);
});

test('a restore reads the open tabs once', async () => {
  reads = 0;
  await update({ status: 'loading', url: TAB.url });
  assert.equal(reads, 1);
});

test('a next page that arrives while the tab list is read keeps the tab marked open', async () => {
  settle = refuse;
  const { get } = chrome.storage.session;
  let calls = 0;
  chrome.storage.session.get = async (key) => {
    calls += key === 'overlayTabs' ? 1 : 0;
    if (key === 'overlayTabs' && calls === 2) {
      chrome.tabs.onUpdated.dispatch(TAB.id, { status: 'loading', url: `${TAB.url}?next` }, TAB);
    }

    return get(key);
  };
  await update({ status: 'complete' });
  chrome.storage.session.get = get;
  assert.deepEqual(saved.overlayTabs, [TAB.id]);
});
