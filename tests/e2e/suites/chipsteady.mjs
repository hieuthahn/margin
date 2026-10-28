import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, server, port } = await setup();
await page.goto(`http://127.0.0.1:${port}/fullpage`);
await page.waitForTimeout(500);
await page.evaluate((src) => { const f = document.createElement('iframe'); f.src = src; f.id = 'crest'; f.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0'; document.body.append(f); }, await panelUrl(sw));
const panel = await (await page.waitForSelector('#crest')).contentFrame();
await panel.waitForSelector('#context-chips .context-chip.is-page');
await panel.waitForTimeout(800);
await panel.evaluate(() => {
  window.firstChip = document.querySelector('#context-chips .context-chip.is-page');
  window.addedChips = 0;
  new MutationObserver((records) => {
    window.addedChips += records.flatMap((record) => [...record.addedNodes]).filter((node) => node.classList?.contains('context-chip')).length;
  }).observe(document.getElementById('context-chips'), { childList: true });
});
await page.evaluate(() => {
  let count = 0;
  window.titleTimer = setInterval(() => {
    count += 1;
    document.title = `(${count}) Slack channel`;
  }, 300);
});
await panel.waitForTimeout(3000);
await page.evaluate(() => clearInterval(window.titleTimer));
await panel.waitForTimeout(600);
const steady = await panel.evaluate(() => {
  const chip = document.querySelector('#context-chips .context-chip.is-page');

  return { same: chip === window.firstChip, added: window.addedChips, name: chip.textContent };
});
ok('a tab whose title keeps changing keeps the same chip on screen', steady.same && steady.added === 0, JSON.stringify(steady));
ok('the chip still shows the latest title', /^\(\d+\) Slack channel/.test(steady.name), steady.name);

await context.close();
server.close();
