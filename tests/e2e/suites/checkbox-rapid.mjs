import { setup, ok } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-rapid',
  title: 'Rapid ticks',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: {},
  createdAt: now - 1000,
  updatedAt: now,
  messages: [
    { id: 'rp-u0', role: 'user', text: 'First question', sentAt: now - 500 },
    { id: 'rp-a0', role: 'assistant', text: 'Plan:\n\n- [ ] alpha\n- [ ] beta\n- [ ] gamma\n' },
  ],
}]);

await panel.click('#toggle-history');
await panel.click('.history-row[data-id="conv-rapid"] .history-item');
await panel.waitForSelector('.task-check');
await panel.evaluate(() => {
  const rawSet = chrome.storage.local.set.bind(chrome.storage.local);
  chrome.storage.local.set = async (items) => {
    if (items && Object.hasOwn(items, 'conversations')) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    return rawSet(items);
  };
});

await panel.evaluate(() => document.querySelectorAll('.task-check')[0].click());
await panel.waitForTimeout(80);
await panel.evaluate(() => document.querySelectorAll('.task-check')[1].click());
await panel.waitForTimeout(1200);

const message = (await stored()).find((entry) => entry.id === 'conv-rapid').messages.find((entry) => entry.id === 'rp-a0');
ok('two quick ticks in one panel are both saved', message.text.includes('- [x] alpha') && message.text.includes('- [x] beta') && message.text.includes('- [ ] gamma'), message.text);
const after = await panel.evaluate(() => ({ inert: document.getElementById('composer').inert, bar: !document.getElementById('readonly-bar').hidden }));
ok('the panel stays writable after two quick ticks', !after.inert && !after.bar, JSON.stringify(after));

await panel.evaluate(() => document.querySelectorAll('.task-check')[2].click());
await panel.waitForTimeout(900);
const third = (await stored()).find((entry) => entry.id === 'conv-rapid').messages.find((entry) => entry.id === 'rp-a0');
ok('a later tick still saves', third.text.includes('- [x] gamma'), third.text);

await page.close();
await context.close();
server.close();
