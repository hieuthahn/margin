import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, server, port } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);

const now = Date.now() - 5000;
await sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), [{
  id: 'conv-occ',
  title: 'OCC chat',
  url: `http://127.0.0.1:${port}/page`,
  preset: 'Chat',
  sessions: { claude: 'old-session' },
  createdAt: now - 2000,
  updatedAt: now,
  messages: [
    { id: 'm-u0', role: 'user', text: 'First question', sentAt: now - 1500 },
    { id: 'm-a0', role: 'assistant', text: 'First reply' },
    { id: 'm-u1', role: 'user', text: 'Rewound away question', sentAt: now - 1000 },
    { id: 'm-a1', role: 'assistant', text: 'Rewound away reply' },
  ],
}]);

const page2 = await context.newPage();
await page2.goto(`http://localhost:${port}/page`);
await page2.evaluate((src) => {
  const frame = document.createElement('iframe');
  frame.src = src;
  frame.id = 'crest';
  frame.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0';
  document.body.append(frame);
}, await panelUrl(sw, 2));
const panel2 = await (await page2.waitForSelector('#crest')).contentFrame();
await panel2.waitForSelector('.preset');

await panel2.click('#toggle-history');
await panel2.click('.history-row[data-id="conv-occ"] .history-item');
await panel2.waitForFunction(() => document.querySelectorAll('.message.user').length === 2);

// Start streaming in Panel 2 while it holds the pre-rewind snapshot with old-session
await panel2.fill('#prompt', 'Panel two pending turn');
await panel2.press('#prompt', 'Enter');
await panel2.waitForFunction(() => document.body.classList.contains('busy'), null, { timeout: 10000 });

// Meanwhile storage is rewound to [U0, A0] and sessions advances to newer-session
await sw.evaluate(async () => {
  const { conversations = [] } = await chrome.storage.local.get('conversations');
  const next = conversations.map((c) => (c.id === 'conv-occ'
    ? { ...c, messages: c.messages.slice(0, 2), sessions: { claude: 'newer-session' }, updatedAt: Date.now() + 1000 }
    : c));
  await chrome.storage.local.set({ conversations: next });
});

// Wait for Panel 2 to finish its reply and persist
await panel2.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 25000 });
await panel2.waitForTimeout(400);

const occ = (await stored()).find((c) => c.id === 'conv-occ');
const texts = (occ?.messages ?? []).map((m) => m.text);
ok('stale save does not resurrect rewound messages', !texts.includes('Rewound away question') && !texts.includes('Rewound away reply'), JSON.stringify(texts));
ok('a rejected stale save leaves the newer stored version untouched', texts.length === 2 && texts[0] === 'First question' && texts[1] === 'First reply', JSON.stringify(texts));
ok('stale save never reverts sessions to an older value', occ?.sessions?.claude === 'newer-session', JSON.stringify(occ?.sessions));

const domTexts = await panel2.$$eval('.message', (nodes) => nodes.map((n) => n.textContent.trim()));
ok('Panel 2 turns read-only and shows the stored version with a notice instead of the rewound messages', !domTexts.some((t) => t.includes('Rewound away')) && domTexts.some((t) => t.includes('First reply')) && await panel2.evaluate(() => document.getElementById('composer').inert && !document.getElementById('readonly-bar').hidden && Boolean(document.querySelector('.message.error'))), JSON.stringify(domTexts));

await page2.close();
await page.close();
await context.close();
server.close();
