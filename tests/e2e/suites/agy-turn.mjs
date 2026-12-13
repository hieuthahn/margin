import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { allSitesDir, chromePath, chromium } from '../paths.mjs';
import { nativeHostProfile } from '../native-profile.mjs';
import { panelUrl } from '../harness.mjs';

const home = mkdtempSync(join(tmpdir(), 'margin-antigravity-'));
process.once('exit', () => rmSync(home, { recursive: true, force: true }));
const log = join(home, 'requests');
mkdirSync(join(home, '.local/bin'), { recursive: true });
writeFileSync(join(home, '.local/bin/agy'), `#!${process.execPath}
const fs = require('node:fs');
const input = fs.readFileSync(0, 'utf8');
const usage = process.argv[2] === 'usage';
const out = (data) => console.log(JSON.stringify(data));
fs.appendFileSync(${JSON.stringify(log)}, (usage ? 'usage' : input.trim()) + '\\n');
if (usage) {
  const groups = ['Gemini Models', 'Claude and GPT models'].map((name, index) => ({
    name, buckets: [{window:'weekly',remaining_fraction:index ? 0.4 : 0.8}, {window:'5h',remaining_fraction:1}]
  }));
  out({status:'SUCCESS',command:{name:'usage',data:{groups}}});
} else {
  out({event:'result',result:{status:'SUCCESS',response:'Example plan'}});
}
`, { mode: 0o700 });
const profile = await nativeHostProfile({ home });
const context = await chromium.launchPersistentContext(profile, {
  executablePath: chromePath, headless: true, locale: 'en-US', viewport: { width: 360, height: 660 },
  args: [`--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`],
});
try {
  const sw = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  await sw.evaluate(() => chrome.storage.local.set({ language: 'Tiếng Việt', uiLanguage: 'en', browserTools: [], cliModels: { fetchedAt: Date.now() } }));
  const page = await context.newPage();
  await page.addInitScript(() => { globalThis.LanguageModel = { availability: async () => 'available' }; });
  await page.goto(await panelUrl(sw));
  page.setDefaultTimeout(8000);
  await page.waitForSelector('.plan-installed');
  assert.equal(existsSync(log), false);
  await page.screenshot({ path: 'agy-discovery.png' });
  const trigger = await page.locator('#onboard .agy-open').boundingBox();
  const thread = await page.locator('#thread').boundingBox();
  assert.ok(trigger.y >= thread.y && trigger.y + trigger.height <= thread.y + thread.height, JSON.stringify({ trigger, thread }));
  await page.click('#onboard .agy-open');
  await page.click('.agy-check');
  await page.waitForSelector('.agy-quota');
  assert.equal(await page.locator('.agy-quota').count(), 4);
  assert.equal(readFileSync(log, 'utf8'), 'usage\n');
  console.log('PASS Chromium detects agy without launching it and checks both groups only on request');
  await page.fill('dialog.agy textarea', 'Plan a trip');
  await page.screenshot({ path: 'agy-quotas.png' });
  await page.click('.agy-run');
  await page.waitForSelector('.agy-result:not(:empty)');
  assert.equal(await page.innerText('.agy-result'), 'Example plan');
  assert.equal(readFileSync(log, 'utf8'), 'usage\n{"event":"user","message":{"content":"Plan a trip"}}\n');
  assert.deepEqual(await sw.evaluate(() => chrome.storage.local.get(['providerChain', 'accountSelection', 'conversations'])), {});
  await page.close();
  await sw.evaluate(() => chrome.storage.local.set({ language: 'English' }));
  const fresh = await context.newPage();
  await fresh.addInitScript(() => {
    globalThis.LanguageModel = { availability: async () => 'available' };
    chrome.storage.onChanged.addListener((changes) => {
      if (changes.providerChain) globalThis.hasChain = true;
    });
  });
  await fresh.goto(await panelUrl(sw));
  await fresh.waitForSelector('.preset');
  await fresh.waitForFunction(() => document.querySelector('#onboard-builtin-title') || globalThis.hasChain && document.querySelector('#onboard').hidden, null, { timeout: 3000 });
  const stored = await sw.evaluate(() => chrome.storage.local.get('providerChain'));
  assert.deepEqual(stored.providerChain?.[0], { id: 'builtin', enabled: true });
  assert.equal(await fresh.isHidden('#onboard'), true);
  await fresh.click('#tools-chip');
  assert.equal(await fresh.isVisible('#tools-pop .agy-open'), true);
  console.log('PASS Finding agy leaves browser AI available as the default chat provider');
  console.log('PASS Real native messaging carries one standalone task to a fixture CLI without activating another provider');
} finally {
  await context.close();
}
