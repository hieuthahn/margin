import { readdir, readFile } from 'node:fs/promises';
import { setup, ok } from '../harness.mjs';
import { textContrast } from '../contrast.mjs';
import { srcDir } from '../paths.mjs';
const { context, page, panel, server } = await setup();
await panel.click('.shortcut-dismiss').catch(() => {});
await panel.fill('#prompt', 'Xin chào');
await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.reply-provider', { timeout: 20000 });
await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 20000 });
await panel.evaluate(() => {
  const transfer = new DataTransfer();
  transfer.items.add(new File([new Uint8Array([1])], 'setup.exe', { type: 'application/octet-stream' }));
  document.getElementById('prompt').dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
});
await panel.waitForSelector('.context-chip.is-error .context-reason');
await page.mouse.move(0, 0);
await panel.waitForTimeout(800);
const targets = [
  ['reply provider line', '.reply-provider'],
  ['tools chip when off', '.bar-chip.is-off'],
  ['rejected attachment name', '.context-chip.is-error .context-name'],
  ['rejected attachment reason', '.context-chip.is-error .context-reason'],
];
for (const scheme of ['light', 'dark']) {
  await page.emulateMedia({ colorScheme: scheme });
  await panel.waitForTimeout(200);
  for (const [label, selector] of targets) {
    const [measured] = await textContrast(panel, selector);
    ok(`${scheme}: ${label} reaches 4.5:1`, measured?.ratio >= 4.5, JSON.stringify(measured));
  }
}
const sheets = (await readdir(srcDir)).filter((name) => name.endsWith('.css'));
const hardcoded = [];
for (const name of sheets) {
  if ((await readFile(`${srcDir}/${name}`, 'utf8')).includes('oklch(57.7% 0.215 27.3)')) {
    hardcoded.push(name);
  }
}
ok('no stylesheet hardcodes the old red instead of var(--danger)', hardcoded.length === 0, hardcoded.join(', '));
await context.close(); server.close();
