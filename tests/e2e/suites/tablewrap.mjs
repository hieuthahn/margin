import { setup, ok } from '../harness.mjs';
const { context, panel, server } = await setup({ model: 'widetable' });
await panel.fill('#prompt', 'List the requirements');
await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.message.assistant .reply-actions', { timeout: 15000 });
const textLines = (cell) => {
  const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
  const tops = new Set();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      tops.add(Math.round(rect.top / 4));
    }
  }
  return tops.size;
};
await panel.evaluate(`window.textLines = ${textLines}`);
const cells = await panel.$$eval('.message.assistant :is(th, td)', (all) => all.filter((c) => !/\s/.test(c.textContent.trim())).map((c) => ({ text: c.textContent.trim(), lines: window.textLines(c) })));
const broken = cells.filter((c) => c.lines > 1);
ok('single-word cells found', cells.length >= 8, JSON.stringify(cells.map((c) => c.text)));
ok('single-word cells stay on one line', broken.length === 0, JSON.stringify(broken));
const sentence = await panel.$eval('.message.assistant td:nth-child(3)', (c) => window.textLines(c));
ok('long cells still wrap between words', sentence > 1, String(sentence));
await context.close(); server.close();
