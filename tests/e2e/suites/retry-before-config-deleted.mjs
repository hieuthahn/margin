import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server } = await setup({ model: 'm-a' });
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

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
await sw.evaluate(() => chrome.storage.local.set({ conversations: [] }));
await panel.hover('.message.user');
await panel.click('.message.user .user-retry');
await panel.evaluate(() => window.releaseConfigRead());
await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 10000 });
await panel.waitForTimeout(1200);

ok('Retry on a chat deleted during config load ends without an error', errors.length === 0, errors.join(' | '));
const stored = await sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
ok('Retry on a chat deleted during config load writes nothing', stored.length === 0, JSON.stringify(stored.map((entry) => entry.id)));

await page.close();
await context.close();
server.close();
