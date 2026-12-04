import { reloadPanel, setup } from './harness.mjs';
import { conv, openHistory, seed } from './history-seed.mjs';
import { buildExtension, prepareAllSites } from './prepare.mjs';

const label = process.argv[2] ?? 'run';
const widths = [320, 420];

/**
 * Start recording layout shifts inside the panel, with the elements that moved.
 * @param {import('playwright').Frame} panel
 */
const watch = (panel) => panel.evaluate(() => {
  window.shifts = [];
  new PerformanceObserver((list) => list.getEntries().forEach((entry) => window.shifts.push({
    at: Math.round(entry.startTime), value: Number(entry.value.toFixed(4)), input: entry.hadRecentInput,
    moved: entry.sources.map((source) => {
      const node = source.node;
      const name = node?.nodeType === 1 ? `${node.tagName.toLowerCase()}${node.id ? `#${node.id}` : ''}.${[...node.classList].join('.')}` : node?.parentElement?.className ?? '?';

      return `${name} ${Math.round(source.previousRect.y)}→${Math.round(source.currentRect.y)} h${Math.round(source.previousRect.height)}→${Math.round(source.currentRect.height)}`;
    }),
  }))).observe({ type: 'layout-shift', buffered: true });
});
const take = async (panel, step) => {
  const found = await panel.evaluate(() => window.shifts.splice(0));
  found.filter((entry) => !entry.input).forEach((entry) => console.log(`[${label}] ${step}`, entry.at, entry.value, entry.moved.join(' | ')));
};

const flows = {
  load: async () => {},
  send: async ({ panel }) => { await panel.fill('#prompt', 'Xin chào'); await panel.press('#prompt', 'Enter'); await panel.waitForSelector('.message.assistant .reply-actions', { timeout: 15000 }); await panel.waitForTimeout(800); },
  stream: async ({ panel, sw }) => {
    await sw.evaluate(() => chrome.storage.local.get('providers').then(({ providers }) => chrome.storage.local.set({ providers: providers.map((p) => ({ ...p, defaultModel: 'suggest' })) })));
    await panel.fill('#prompt', 'Dài'); await panel.press('#prompt', 'Enter'); await panel.waitForSelector('.message.assistant .reply-actions', { timeout: 15000 }); await panel.waitForTimeout(1200);
  },
  copy: async ({ panel }) => { await panel.fill('#prompt', 'Xin chào'); await panel.press('#prompt', 'Enter'); await panel.waitForSelector('.message.assistant .reply-actions'); await panel.waitForTimeout(500); await take(panel, 'copy-pre'); await panel.click('.message.assistant .reply-actions button:nth-child(3)'); await panel.waitForTimeout(2500); },
  history: async ({ panel, sw }) => { await seed(sw, Array.from({ length: 20 }, (_, i) => conv({ title: `Chat ${i}`, at: Date.now() - i * 3600e3 }))); await openHistory(panel); await panel.waitForTimeout(800); },
  open: async ({ panel, sw }) => { const list = Array.from({ length: 3 }, (_, i) => conv({ title: `Chat ${i}`, at: Date.now() - i * 3600e3 })); await seed(sw, list); await openHistory(panel); await panel.click(`.history-row[data-id="${list[0].id}"] .history-item`); await panel.waitForTimeout(1200); },
};

buildExtension();
await prepareAllSites();
for (const [name, run] of Object.entries(flows).filter(([key]) => process.argv.length < 4 || process.argv.slice(3).includes(key))) {
  for (const width of widths) {
    const env = await setup();
    const cdp = await env.page.context().newCDPSession(env.page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await env.page.evaluate((w) => { document.querySelector('#crest').style.width = `${w}px`; }, width);
    await reloadPanel(env.sw, env.panel);
    await env.panel.waitForSelector('.preset');
    await watch(env.panel);
    await env.panel.waitForTimeout(1500);
    await take(env.panel, `${name}@${width} settle`);
    await run(env);
    await take(env.panel, `${name}@${width}`);
    await env.context.close();
    env.server.close();
  }
}
