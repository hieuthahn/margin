import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, panel, server, port } = await setup({ model: 'm-a' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);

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

// Test 1: Fallback when navigator.locks is unavailable across two panels
const disableLocksAndSlowGet = (frame) => frame.evaluate(() => {
  Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true });
  const rawGet = chrome.storage.local.get.bind(chrome.storage.local);
  chrome.storage.local.get = async (keys) => {
    const result = await rawGet(keys);
    if (keys === 'conversations') {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return result;
  };
});

await sw.evaluate(() => chrome.storage.local.set({ conversations: [] }));
await disableLocksAndSlowGet(panel);
await disableLocksAndSlowGet(panel2);

await panel.fill('#prompt', 'Fallback panel one');
await panel2.fill('#prompt', 'Fallback panel two');
await Promise.all([
  panel.press('#prompt', 'Enter'),
  panel2.press('#prompt', 'Enter'),
]);
await Promise.all([
  panel.waitForFunction(() => document.querySelector('.message.assistant .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 20000 }),
  panel2.waitForFunction(() => document.querySelector('.message.assistant .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 20000 }),
]);

const fallbackSaved = await stored();
const fallbackTexts = fallbackSaved.flatMap((c) => c.messages.filter((m) => m.role === 'user').map((m) => m.text));
ok('two panels still serialize conversations when navigator.locks is unavailable', fallbackSaved.length === 2 && fallbackTexts.includes('Fallback panel one') && fallbackTexts.includes('Fallback panel two'), JSON.stringify({ count: fallbackSaved.length, fallbackTexts }));

// Test 2: Partitioned navigator.locks (each frame has an isolated per-partition lock manager)
const installPartitionedLocks = (frame) => frame.evaluate(() => {
  const localLocks = { request: (_name, cb) => Promise.resolve().then(cb) };
  Object.defineProperty(navigator, 'locks', { value: localLocks, configurable: true });
});

await sw.evaluate(() => chrome.storage.local.set({ conversations: [] }));
await installPartitionedLocks(panel);
await installPartitionedLocks(panel2);
await panel.click('#new-chat');
await panel2.click('#new-chat');

await panel.fill('#prompt', 'Partitioned panel one');
await panel2.fill('#prompt', 'Partitioned panel two');
await Promise.all([
  panel.press('#prompt', 'Enter'),
  panel2.press('#prompt', 'Enter'),
]);
await Promise.all([
  panel.waitForFunction(() => document.querySelector('.message.assistant .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 20000 }),
  panel2.waitForFunction(() => document.querySelector('.message.assistant .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 20000 }),
]);

const partitionedSaved = await stored();
const partitionedTexts = partitionedSaved.flatMap((c) => c.messages.filter((m) => m.role === 'user').map((m) => m.text));
ok('two panels still serialize conversations when navigator.locks is partitioned per frame', partitionedSaved.length === 2 && partitionedTexts.includes('Partitioned panel one') && partitionedTexts.includes('Partitioned panel two'), JSON.stringify({ count: partitionedSaved.length, partitionedTexts }));

await page2.close();
await page.close();
await context.close();
server.close();
