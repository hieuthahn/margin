import { setup, ok, ext } from '../harness.mjs';

const { context, sw, server, panel, page } = await setup({ storage: { uiLanguage: 'vi' } });
const options = await context.newPage();
const read = () => sw.evaluate(async () => (await chrome.storage.local.get('theme')).theme);
const surface = (frame) => frame.evaluate(() => getComputedStyle(document.body).backgroundColor);
const picker = options.locator('#theme .dd-trigger');
const choose = async (label) => {
  await picker.click();
  await options.locator('#theme .dd-opt').getByText(label, { exact: true }).click();
};
const save = async () => {
  await options.click('.save');
  await options.waitForSelector('.save:disabled');
};
try {
  await options.emulateMedia({ colorScheme: 'light' });
  await page.emulateMedia({ colorScheme: 'light' });
  await options.goto(`chrome-extension://${ext}/options.html`);
  await options.waitForSelector('#mode .dd-trigger');
  await options.screenshot({ path: 'theme-basics.png', animations: 'disabled' });
  ok('General includes a theme control', await picker.count() === 1);
  await picker.waitFor({ timeout: 2000 });
  const light = await surface(options);
  await options.emulateMedia({ colorScheme: 'dark' });
  const dark = await surface(options);
  ok('new users follow the system', light !== dark && await picker.innerText() === 'Theo hệ thống');
  ok('the controls share button height and chevron size', await options.evaluate(() => {
    const sizes = ['theme', 'mode', 'side'].map((id) => {
      const button = document.querySelector('#' + id + ' .dd-trigger');
      const icon = button.querySelector('svg').getBoundingClientRect();
      return [button.offsetHeight, button.offsetTop, Math.round(button.getBoundingClientRect().width), icon.width, icon.height].join(',');
    });
    return new Set(sizes).size === 1;
  }));
  await choose('Sáng');
  ok('the preview overrides dark without saving', await surface(options) === light && await read() === undefined);
  await options.reload();
  await picker.waitFor();
  ok('discarded changes leave the system default intact', await surface(options) === dark && await picker.innerText() === 'Theo hệ thống');
  await options.emulateMedia({ colorScheme: 'light' });
  await choose('Tối');
  await save();
  await panel.waitForFunction((expected) => getComputedStyle(document.body).backgroundColor === expected, dark, { timeout: 2500 });
  ok('saving updates an open floating panel', await read() === 'dark' && await surface(panel) === dark);
  await panel.click('#open-options');
  const embedded = panel.frameLocator('#settings-frame');
  await embedded.locator('#theme .dd-trigger').waitFor();
  ok('embedded settings inherit the saved theme', await embedded.locator('#theme').evaluate((el) => el.value) === 'dark');
  await options.reload();
  await options.locator('#theme .dd-text').getByText('Tối', { exact: true }).waitFor({ timeout: 3000 }).catch(() => {});
  await options.waitForFunction((expected) => getComputedStyle(document.body).backgroundColor === expected, dark, { timeout: 3000 }).catch(() => {});
  ok('the saved override survives reload', await surface(options) === dark && await picker.innerText() === 'Tối');
  await options.emulateMedia({ colorScheme: 'dark' });
  await picker.click();
  await options.screenshot({ path: 'theme-dark.png', animations: 'disabled' });
  await options.keyboard.press('Escape');
  await options.emulateMedia({ colorScheme: 'dark' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await choose('Sáng');
  await save();
  await embedded.locator('#theme .dd-text').getByText('Sáng', { exact: true }).waitFor({ timeout: 2500 });
  ok('other open settings keep the new value without becoming dirty', await embedded.locator('.save').isDisabled() && await surface(panel) === light);
  await options.setViewportSize({ width: 380, height: 760 });
  await picker.click();
  await options.screenshot({ path: 'theme-light.png', animations: 'disabled' });
  await options.keyboard.press('Escape');
  ok('the narrow layout fits', await options.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await options.click('#reset');
  ok('reset previews the system palette before saving', await surface(options) === dark && await read() === 'light');
  await save();
  await options.emulateMedia({ colorScheme: 'light' });
  ok('reset restores automatic switching', await surface(options) === light && await read() === 'system');
  await sw.evaluate(() => chrome.storage.local.set({ theme: 'unknown', uiLanguage: 'en' }));
  await options.reload();
  await options.locator('#theme .dd-text').getByText('System', { exact: true }).waitFor({ timeout: 3000 });
  ok('unknown values fall back to System in English', await surface(options) === light);
  await choose('Dark');
  await sw.evaluate(() => chrome.storage.local.set({ theme: 'light' }));
  await options.waitForFunction(() => document.querySelector('#theme').value === 'dark');
  ok('a change elsewhere preserves an unsaved preference', await surface(options) === dark && await options.locator('.save').isEnabled());
} finally {
  await context.close();
  server.close();
}
