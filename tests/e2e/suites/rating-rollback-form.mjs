import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-rating-form',
  title: 'Rating rollback form',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { id: 'rf2-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'rf2-a0', role: 'assistant', text: 'A reply to rate.' },
  ],
}]);

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-rating-form"] .history-item');
await panel.waitForSelector('.reply-like');
await panel.evaluate(() => {
  const rawSet = chrome.storage.local.set.bind(chrome.storage.local);
  let failed = false;
  chrome.storage.local.set = async (items) => {
    if (!failed && items && Object.hasOwn(items, 'conversations')) {
      failed = true;
      await new Promise((resolve) => setTimeout(resolve, 800));
      throw new Error('transient storage failure');
    }

    return rawSet(items);
  };
});

await panel.evaluate(() => document.querySelector('.reply-like').click());
await panel.waitForTimeout(100);
await panel.evaluate(() => document.querySelector('.reply-dislike').click());
await panel.fill('.feedback-note', 'too long');
await panel.waitForTimeout(1800);

const pressed = await panel.evaluate(() => [...document.querySelectorAll('.reply-rate')].map((button) => button.getAttribute('aria-pressed')));
ok('the Dislike that saved stays pressed after the Like rolled back', pressed.join() === 'false,true', pressed.join());
const draft = await panel.evaluate(() => document.querySelector('.feedback-form .feedback-note')?.value ?? null);
ok('the rollback of the Like keeps the Dislike form and its draft', draft === 'too long', String(draft));
const reply = (await stored())[0].messages[1];
ok('the stored reply holds the Dislike', reply.feedback === 'down', JSON.stringify(reply));

await page.close();
await context.close();
server.close();
