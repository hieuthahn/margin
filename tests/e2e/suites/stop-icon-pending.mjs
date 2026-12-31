import { emptyPrompt, setup, ok } from '../harness.mjs';

const { context, panel, server } = await setup({ model: 'm-a' });

await panel.evaluate(() => {
  window.__release = null;
  const rawText = Blob.prototype.text;
  Blob.prototype.text = async function delayedText () {
    const value = await rawText.call(this);
    await new Promise((resolve) => { window.__release = resolve; });
    return value;
  };
});

await panel.locator('#attach-input').setInputFiles({
  name: 'slow.txt',
  mimeType: 'text/plain',
  buffer: Buffer.from('SLOW-ICON-TEST'),
});
await panel.waitForSelector('.context-chip.is-loading');
await panel.fill('#prompt', 'Wait on read');
await panel.press('#prompt', 'Enter');
await panel.waitForTimeout(260);

const icons = () => panel.evaluate(() => ({
  sendOpacity: getComputedStyle(document.querySelector('#send .send-icon')).opacity,
  stopOpacity: getComputedStyle(document.querySelector('#send .stop-icon')).opacity,
  aria: document.getElementById('send').getAttribute('aria-label'),
}));

const settle = (stop) => panel.waitForFunction((wantStop) => {
  const opacity = (selector) => getComputedStyle(document.querySelector(selector)).opacity;

  return opacity('#send .stop-icon') === (wantStop ? '1' : '0') && opacity('#send .send-icon') === (wantStop ? '0' : '1');
}, stop, { timeout: 5000 }).catch(() => {});

await settle(true);
const whilePending = await icons();
ok('Stop icon is visible and Send icon is hidden while only a file read is pending', whilePending.stopOpacity === '1' && whilePending.sendOpacity === '0' && whilePending.aria === 'Dừng', JSON.stringify(whilePending));

await panel.fill('#prompt', 'Drafting next');
await settle(false);
const whileDrafting = await icons();
ok('Send icon returns while drafting another message during pending read', whileDrafting.sendOpacity === '1' && whileDrafting.stopOpacity === '0', JSON.stringify(whileDrafting));

await emptyPrompt(panel);
await settle(true);
const backToStop = await icons();
ok('Stop icon returns when draft is cleared during pending read', backToStop.stopOpacity === '1' && backToStop.sendOpacity === '0', JSON.stringify(backToStop));

await panel.click('#send');
await panel.evaluate(() => { window.__release?.(); });
await settle(false);
const afterCancel = await icons();
ok('Send icon returns after cancelling pending read', afterCancel.sendOpacity === '1' && afterCancel.stopOpacity === '0', JSON.stringify(afterCancel));

await context.close();
server.close();
