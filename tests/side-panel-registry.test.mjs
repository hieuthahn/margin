import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flipPending, panelKey, trackOpen } from '../src/side-panel-registry.js';

const refuse = () => {
  let reject;
  const opening = new Promise((_resolve, rejectOpen) => {
    reject = rejectOpen;
  });

  return { opening, reject: () => reject(new Error('No active side panel')) };
};

test('a refused open that a second click cancelled settles quietly, so no overlay opens in its place', async () => {
  const tab = { windowId: 1, id: 11 };
  const { opening, reject } = refuse();
  const tracked = trackOpen(tab, opening);
  assert.equal(flipPending(panelKey(tab.windowId, tab.id)), true);
  reject();
  await assert.doesNotReject(tracked);
  assert.equal(flipPending(panelKey(tab.windowId, tab.id)), false);
});

test('a refused open after a triple click still fails, so the caller falls back to the overlay', async () => {
  const tab = { windowId: 1, id: 12 };
  const { opening, reject } = refuse();
  const tracked = trackOpen(tab, opening);
  flipPending(panelKey(tab.windowId, tab.id));
  flipPending(panelKey(tab.windowId, tab.id));
  reject();
  await assert.rejects(tracked, /No active side panel/);
  assert.equal(flipPending(panelKey(tab.windowId, tab.id)), false);
});

test('a refused open with no second click fails, so the caller falls back to the overlay', async () => {
  const tab = { windowId: 1, id: 13 };
  const { opening, reject } = refuse();
  const tracked = trackOpen(tab, opening);
  reject();
  await assert.rejects(tracked, /No active side panel/);
});
