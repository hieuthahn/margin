import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium, chromePath, distDir } from './paths.mjs';
import { ext } from './harness.mjs';
import { openHistory } from './history-seed.mjs';

const dirs = process.argv.slice(2).map((dir) => resolve(dir));
if (!dirs.length) dirs.push(distDir);
const samples = new Map(dirs.map((dir) => [dir, []]));

async function measure (dir, stalled) {
  const context = await chromium.launchPersistentContext('', {
    executablePath: chromePath, headless: true, viewport: { width: 420, height: 860 },
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const page = await context.newPage();
    await page.addInitScript((hang) => {
      globalThis.LanguageModel = {
        availability () {
          performance.mark('probe');
          return hang ? new Promise(() => {}) : Promise.resolve('unavailable');
        },
      };
      const observer = new MutationObserver(() => {
        if (!document.querySelector('#onboard:not([hidden]) .onboard-key')?.offsetHeight) return;
        performance.mark('form');
        observer.disconnect();
      });
      observer.observe(document, { childList: true, subtree: true, attributes: true });
    }, stalled);
    await page.goto(`chrome-extension://${ext}/panel.html`);
    await page.waitForSelector('.onboard-key', { timeout: 7000 });
    const form = await page.evaluate(() => {
      const at = (name) => performance.getEntriesByName(name)[0].startTime;
      return { load: at('form'), probeToForm: at('form') - at('probe') };
    });
    await page.fill('.onboard-key', 'sample');
    await worker.evaluate(async () => {
      const make = (i) => ({
        id: String(i), title: 'Review ' + i, url: '', sessions: {}, preset: 'chat',
        updatedAt: Date.now() - i * 3600000,
        messages: Array.from({ length: 20 }, (_, j) => ({
          role: j % 2 ? 'assistant' : 'user',
          text: (j % 2 ? 'The report  covers changes to the browser,\nversion ' + i + '. ' : 'Summarize this page. ').repeat(j % 2 ? 24 : 1)
            + (i % 75 === 0 && j === 7 ? 'keyboard shortcuts' : ''),
        })),
      });
      await chrome.storage.local.set({ conversations: Array.from({ length: 300 }, (_, i) => make(i)) });
    });
    await openHistory(page);
    const results = await page.evaluate(async () => {
      const input = document.querySelector('#history-search');
      const list = document.querySelector('#history-list');
      const results = [];
      for (const query of ['k', 'ke', 'key', 'keyb', 'keybo', 'keyboa', 'keyboar', 'keyboard', 'keyboar', 'report', 'report covers']) {
        input.value = query;
        const rendered = new Promise((resolve) => {
          const observer = new MutationObserver(() => { observer.disconnect(); resolve(); });
          observer.observe(list, { childList: true, subtree: true });
        });
        const many = query.startsWith('report');
        const snippet = many ? 'report covers' : 'keyboard shortcuts';
        const start = performance.now();
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await rendered;
        const rows = [...list.querySelectorAll('.history-row')];
        if (!rows.every((row) => row.offsetHeight && row.textContent.includes(snippet) && row.querySelector('mark')?.textContent === query)) throw Error('bad row');
        results.push({ many, ms: performance.now() - start, ids: rows.map((row) => row.dataset.id) });
      }
      return results;
    });
    for (const result of results) {
      const expected = result.many ? Array.from({ length: 300 }, (_, index) => String(index)) : ['0', '75', '150', '225'];
      assert.deepEqual(result.ids, expected);
    }
    return {
      ...form,
      first: results[0].ms,
      typing: median(results.slice(1, 8).map((row) => row.ms)),
      backspace: results[8].ms,
      broad: results[9].ms,
      phrase: results[10].ms,
    };
  } finally {
    await context.close();
  }
}

function median (values) {
  return values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
}

for (const stalled of [false, true]) {
  for (const runs of samples.values()) runs.length = 0;
  for (let i = 0; i < 5; i++) {
    for (const dir of dirs) samples.get(dir).push(await measure(dir, stalled));
  }
  for (const [dir, runs] of samples) {
    console.log(dir, { stalled, runs: runs.length });
    for (const key of Object.keys(runs[0])) {
      const values = runs.map((run) => run[key]);
      console.log(key, [median(values), Math.min(...values), Math.max(...values)].map((ms) => +ms.toFixed(2)));
    }
  }
}
