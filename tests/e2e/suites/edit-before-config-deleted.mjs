import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server } = await setup({ model: 'm-a' });
const TYPED = 'Edited text I typed';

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
await panel.click('.message.user .user-edit');
await panel.waitForSelector('.message.user.editing .inline-input');
await panel.fill('.message.user.editing .inline-input', TYPED);
await panel.click('.message.user.editing .inline-send');
await panel.evaluate(() => window.releaseConfigRead());
await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 10000 });
await panel.waitForTimeout(1200);

const composerText = (await panel.textContent('#prompt')).trim();
ok('text typed in an inline edit survives when its chat was deleted, now in the composer', composerText === TYPED, JSON.stringify(composerText));
const stored = await sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
ok('the refused edit writes nothing to storage', stored.length === 0, JSON.stringify(stored.map((entry) => entry.id)));

await page.close();
await context.close();
server.close();
