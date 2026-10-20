import { setup, ok } from '../harness.mjs';
const { context, panel, server } = await setup();
await panel.click('.shortcut-dismiss').catch(() => {});
await panel.evaluate(() => {
  const transfer = new DataTransfer();
  transfer.items.add(new File([new Uint8Array([77, 90, 0, 1])], 'setup.exe', { type: 'application/octet-stream' }));
  document.getElementById('prompt').dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
});
await panel.waitForSelector('#context-chips .context-chip.is-error');
const chip = await panel.$eval('#context-chips .context-chip.is-error', (element) => {
  const reason = element.querySelector('.context-reason');
  const box = reason?.getBoundingClientRect();

  return { text: element.innerText, reason: reason?.textContent ?? '', visible: Boolean(box && box.width > 0 && box.height > 0), insideDisabled: Boolean(reason?.closest('button:disabled')) };
});
ok('a rejected attachment shows its reason as visible text', chip.visible && chip.text.includes('setup.exe') && chip.reason.length > 'setup.exe'.length, JSON.stringify(chip));
ok('the reason sits outside the disabled button so screen readers reach it', chip.reason.length > 0 && !chip.insideDisabled, JSON.stringify(chip));
const inside = await panel.$eval('#context-chips .context-chip.is-error', (element) => {
  const chipBox = element.getBoundingClientRect();
  const reasonBox = element.querySelector('.context-reason')?.getBoundingClientRect();

  return Boolean(reasonBox) && reasonBox.right <= chipBox.right + 0.5 && reasonBox.bottom <= chipBox.bottom + 0.5;
});
ok('the reason wraps inside the chip instead of overflowing it', inside);
await context.close(); server.close();
