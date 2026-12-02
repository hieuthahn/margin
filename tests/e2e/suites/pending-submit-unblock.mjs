import { setup, ok } from '../harness.mjs';

const { context, panel, server, chats } = await setup({ model: 'm-a' });

await panel.evaluate(() => {
  window.__releases = [];
  const rawText = Blob.prototype.text;
  Blob.prototype.text = async function delayedText () {
    const value = await rawText.call(this);
    if (value.includes('HUNG-')) {
      await new Promise((resolve) => { window.__releases.push(resolve); });
    } else if (value.includes('PRESET-CANCEL-FILE')) {
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    return value;
  };
});

// 1. New chat must immediately release a waiting claim.take() so a new send is not blocked
await panel.locator('#attach-input').setInputFiles({
  name: 'hung.txt',
  mimeType: 'text/plain',
  buffer: Buffer.from('HUNG-OLD-FILE'),
});
await panel.waitForSelector('.context-chip.is-loading');
await panel.fill('#prompt', 'Old hung submit');
await panel.press('#prompt', 'Enter');
await panel.waitForTimeout(50);

await panel.click('#new-chat');
const beforeNew = chats().length;
await panel.fill('#prompt', 'Fast new message');
await panel.press('#prompt', 'Enter');
const fastReplied = await panel.waitForFunction(() => document.querySelector('.message.assistant .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 4000 }).then(() => true, () => false);
const newSent = chats().slice(beforeNew).map((e) => JSON.stringify(e.json));
ok('new send after New chat is not blocked by cancelled old file read', fastReplied && newSent.length === 1 && newSent[0].includes('Fast new message') && !newSent[0].includes('HUNG-OLD-FILE'), JSON.stringify({ fastReplied, count: newSent.length }));

// 2. Stop must be enabled while only a file read is pending, and clicking it cancels the pending submit
await panel.click('#new-chat');
const beforeStop = chats().length;
await panel.locator('#attach-input').setInputFiles({
  name: 'stopme.txt',
  mimeType: 'text/plain',
  buffer: Buffer.from('HUNG-STOP-FILE'),
});
await panel.waitForSelector('.context-chip.is-loading');
await panel.fill('#prompt', 'Will be stopped while reading');
await panel.press('#prompt', 'Enter');
await panel.waitForTimeout(50);

const sendState = await panel.$eval('#send', (btn) => ({ disabled: btn.disabled, aria: btn.getAttribute('aria-label') }));
ok('Stop button is enabled with Stop label while only a file read is pending', sendState.disabled === false && sendState.aria === 'Dừng', JSON.stringify(sendState));

if (!sendState.disabled) {
  await panel.click('#send');
}
await panel.evaluate(() => {
  while (window.__releases.length) {
    window.__releases.shift()();
  }
});
await panel.waitForTimeout(300);
ok('clicking Stop while only a file read is pending cancels the submit', chats().length === beforeStop, JSON.stringify({ sent: chats().length - beforeStop }));

// 3. Running a preset skill cancels a pending submit like New chat
await panel.click('#new-chat');
const beforePreset = chats().length;
await panel.locator('#attach-input').setInputFiles({
  name: 'preset.txt',
  mimeType: 'text/plain',
  buffer: Buffer.from('PRESET-CANCEL-FILE'),
});
await panel.waitForSelector('.context-chip.is-loading');
await panel.fill('#prompt', 'Should cancel on preset');
await panel.press('#prompt', 'Enter');
await panel.waitForTimeout(50);

await panel.click('.preset:has-text("Tóm tắt")');
await panel.waitForFunction(() => document.querySelector('.message.assistant .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 15000 });
await panel.waitForTimeout(500);
const presetSent = chats().slice(beforePreset).map((e) => JSON.stringify(e.json));
ok('running a preset skill cancels a pending submit', presetSent.length === 1 && !presetSent.some((s) => s.includes('Should cancel on preset') || s.includes('PRESET-CANCEL-FILE')), JSON.stringify({ count: presetSent.length }));

await context.close();
server.close();
