import { setup, ok } from '../harness.mjs';
const { context, page, panel, server } = await setup();
const settingsOpen = () => panel.$eval('#settings-view', (view) => !view.hidden);
await panel.click('#open-options');
const settings = await (await panel.waitForSelector('#settings-frame')).contentFrame();
await settings.waitForSelector('html.embedded .settings-nav');
await settings.click('.settings-nav a[data-pane-link="skills"]');
await settings.locator('.skill [data-skill-action="edit"]').first().click();
const textarea = settings.locator('.skill-body:not([hidden]) textarea').first();
await textarea.focus();
await page.keyboard.press('Escape');
await panel.waitForTimeout(300);
ok('Escape in a textarea keeps embedded Settings open', await settingsOpen() && await textarea.evaluate((element) => document.activeElement === element));

await settings.evaluate(() => document.getElementById('local-skills').showModal());
await page.keyboard.press('Escape');
await panel.waitForTimeout(300);
const dialogClosed = await settings.$eval('#local-skills', (dialog) => !dialog.open);
ok('Escape in an open dialog closes only the dialog', dialogClosed && await settingsOpen(), JSON.stringify({ dialogClosed, settings: await settingsOpen() }));

await settings.focus('.settings-nav a[data-pane-link="providers"]');
await page.keyboard.press('Escape');
await panel.waitForFunction(() => document.getElementById('settings-view').hidden, null, { timeout: 3000 }).catch(() => {});
ok('Escape elsewhere still closes embedded Settings', !await settingsOpen());
await context.close(); server.close();
