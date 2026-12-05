import { setup, ok, panelUrl } from '../harness.mjs';
import { fixturesDir } from '../paths.mjs';

const { context, sw, server, port, chats } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const draftOf = (frame) => frame.evaluate(() => document.getElementById('prompt').editor.getMarkdown());
await context.addInitScript(() => {
  if (!location.search.includes('gate=1')) {
    return;
  }
  const real = navigator.locks.request.bind(navigator.locks);
  window.gate = new Promise((resolve) => {
    window.openGate = resolve;
  });
  navigator.locks.request = async (name, ...rest) => {
    if (name.startsWith('margin:claim:')) {
      window.claimAsked = true;
      await window.gate;
    }

    return real(name, ...rest);
  };
  const rawArrayBuffer = Blob.prototype.arrayBuffer;
  window.pdfGate = new Promise((resolve) => {
    window.releasePdf = resolve;
  });
  Blob.prototype.arrayBuffer = async function heldArrayBuffer () {
    if (this.type === 'application/pdf') {
      window.pdfHeld = true;
      await window.pdfGate;
    }

    return rawArrayBuffer.call(this);
  };
});

const extra = await context.newPage();
await extra.goto(`http://localhost:${port}/page`);
await extra.evaluate((src) => {
  const frame = document.createElement('iframe');
  frame.src = src;
  frame.id = 'crest';
  frame.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0';
  document.body.append(frame);
}, `${await panelUrl(sw, 2)}&gate=1`);
const gated = await (await extra.waitForSelector('#crest')).contentFrame();
await gated.waitForSelector('.preset');
await gated.waitForFunction(() => window.gate !== undefined);

const question = 'Steer now with the attached quote';
await gated.fill('#prompt', 'First question of a new chat');
await gated.press('#prompt', 'Enter');
await gated.waitForFunction(() => document.body.classList.contains('busy'), null, { timeout: 10000 });
await gated.locator('#attach-input').setInputFiles(`${fixturesDir}/quote.pdf`);
await gated.waitForFunction(() => window.pdfHeld === true, null, { timeout: 10000 });
await gated.fill('#prompt', question);
await gated.press('#prompt', 'ControlOrMeta+Enter');
await gated.waitForFunction(() => document.body.classList.contains('pending-submit'), null, { timeout: 5000 });
await gated.waitForFunction(() => window.claimAsked === true, null, { timeout: 10000 });
await gated.waitForTimeout(900);
await gated.evaluate(() => window.openGate());
await gated.waitForSelector('#readonly-bar:not([hidden])', { timeout: 10000 });
await gated.evaluate(() => window.releasePdf());
await gated.waitForFunction(() => !document.body.classList.contains('pending-submit'), null, { timeout: 10000 });
await gated.waitForTimeout(1500);

const draft = await draftOf(gated);
ok('a steer whose file reads after the panel turns read-only goes back to the composer', draft.includes(question), JSON.stringify(draft));
ok('the PDF chip is back in the composer', (await gated.$$('.context-chip.is-file')).length === 1, String((await gated.$$('.context-chip')).length));
ok('the steer never runs while the panel is read-only', !chats().some((entry) => JSON.stringify(entry.json).includes(question)));
ok('the steer is never stored', !(await stored()).some((entry) => JSON.stringify(entry).includes(question)));

await extra.close();
await context.close();
server.close();
