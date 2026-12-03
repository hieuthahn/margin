import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server } = await setup({ model: 'm-a' });
const held = () => sw.evaluate(async () => (await navigator.locks.query()).held.map((lock) => lock.name).filter((name) => name.startsWith('margin:claim:')));

await panel.evaluate(() => {
  const rawGet = chrome.storage.local.get.bind(chrome.storage.local);
  window.releaseConfigRead = null;
  chrome.storage.local.get = async (keys) => {
    if (keys === 'feedbackLessons' && !window.releaseConfigRead) {
      await new Promise((resolve) => { window.releaseConfigRead = resolve; });
    }

    return rawGet(keys);
  };
});

await panel.fill('#prompt', 'Question held at config');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => typeof window.releaseConfigRead === 'function');
await panel.waitForFunction(() => document.body.classList.contains('busy'));
ok('the panel holds the lock of the conversation while the turn loads its config', (await held()).length === 1, JSON.stringify(await held()));

await sw.evaluate(() => chrome.storage.local.set({ conversations: [] }));
await panel.click('#send');
await panel.evaluate(() => window.releaseConfigRead());
await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 10000 });
await panel.waitForTimeout(400);
ok('Stop while the turn loads its config releases the lock of a deleted conversation', (await held()).length === 0, JSON.stringify(await held()));
const stored = await sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
ok('Stop while the turn loads its config does not bring the deleted conversation back', stored.length === 0, JSON.stringify(stored.map((entry) => entry.id)));

await page.close();
await context.close();
server.close();
