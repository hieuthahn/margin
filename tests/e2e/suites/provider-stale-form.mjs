import { setup, ok, ext, showPane } from '../harness.mjs';

const { context, sw, server } = await setup();
const options = await context.newPage();
await options.goto(`chrome-extension://${ext}/options.html#providers`);
await showPane(options, 'providers');
await options.waitForSelector('.provider[data-id="ds"]');
const read = () => sw.evaluate(() => chrome.storage.local.get(['providers', 'providerKeys', 'providerChain']));
const original = await read();
await sw.evaluate((saved) => chrome.storage.local.set({
  providers: [...saved.providers, { ...saved.providers[0], id: 'second' }],
  providerKeys: { ...saved.providerKeys, second: 'other-key' },
  providerChain: [{ id: 'second', enabled: true }, ...saved.providerChain],
}), original);
const latest = await read();
await options.evaluate(() => {
  document.getElementById('showTips').click();
  document.getElementById('options').requestSubmit();
});
await options.waitForFunction(() => document.getElementById('status').classList.contains('is-error') || document.querySelector('.save').disabled);
ok('an already open settings form cannot overwrite a new provider or its key', JSON.stringify(await read()) === JSON.stringify(latest));
ok('an unrelated setting is saved even when the provider list changed', (await sw.evaluate(() => chrome.storage.local.get('toolTipsHidden'))).toolTipsHidden === true);
ok('the form reflects the new service after saving', await options.waitForSelector('.provider[data-id="second"]', { timeout: 1800 }).then(() => true, () => false));
const row = options.locator('.provider[data-id="ds"]');
if (!await row.locator('[data-field="key"]').isVisible()) await row.locator('[data-action="edit"]').click();
await row.locator('[data-field="key"]').fill('local-edit');
await sw.evaluate((saved) => chrome.storage.local.set({ providerKeys: { ...saved.providerKeys, ds: 'other-edit' } }), latest);
const changed = await read();
await options.evaluate(() => document.getElementById('options').requestSubmit());
await options.waitForSelector('#status.is-error', { state: 'attached', timeout: 2000 });
ok('a conflicting edit changes no credentials', JSON.stringify(await read()) === JSON.stringify(changed));
const reload = options.locator('#status a');
ok('the conflict offers a way to reload the embedded form', await reload.count() === 1);
if (await reload.count()) {
  await options.setViewportSize({ width: 400, height: 750 });
  for (const colorScheme of ['dark', 'light']) {
    await options.emulateMedia({ colorScheme });
    await options.locator('.actions-row').screenshot({ path: 'conflict-' + colorScheme + '.png' });
  }
  await Promise.all([options.waitForEvent('load'), reload.click()]);
  await row.waitFor();
  ok('reload uses the current key', await row.locator('[data-field="key"]').inputValue() === 'other-edit');
}
await context.close();
server.close();
