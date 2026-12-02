import { setup, ok, ext, showPane } from '../harness.mjs';
const { context, server } = await setup();
const options = await context.newPage();
await options.goto(`chrome-extension://${ext}/options.html`);
await showPane(options, 'tools');
await options.waitForSelector('#webhooks');
await options.click('#add-webhook');
const row = options.locator('#webhook-list .webhook').last();
const look = (field) => row.locator(`[data-webhook-field=${field}]`).evaluate((input) => {
  const style = getComputedStyle(input);
  return [style.borderRadius, style.backgroundColor, style.borderTopColor, style.color, style.fontSize, style.paddingLeft, style.height].join(' | ');
});
const number = await look('timeoutSeconds');
const url = await look('url');
ok('the timeout number field looks like the text fields beside it', number === url, JSON.stringify({ number, url }));
await context.close(); server.close();
