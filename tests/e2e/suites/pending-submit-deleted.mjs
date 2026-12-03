import { setup, ok, panelUrl } from '../harness.mjs';
import { fixturesDir } from '../paths.mjs';

const { context, sw, page, server, port, chats } = await setup({ model: 'slow' });
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);
const draftOf = (frame) => frame.evaluate(() => document.getElementById('prompt').editor.getMarkdown());
const countOf = (text, part) => text.split(part).length - 1;
await context.addInitScript(() => {
  if (!location.search.includes('hold=1')) {
    return;
  }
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

const openPanel = async (tab, query = '') => {
  const host = await context.newPage();
  await host.goto(`http://localhost:${port}/page`);
  await host.evaluate((src) => {
    const frame = document.createElement('iframe');
    frame.src = src;
    frame.id = 'crest';
    frame.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0';
    document.body.append(frame);
  }, `${await panelUrl(sw, tab)}${query}`);
  const frame = await (await host.waitForSelector('#crest')).contentFrame();
  await frame.waitForSelector('.preset');

  return { host, frame };
};

const storedWith = async (frame, text) => {
  let conversation;
  for (let tries = 0; tries < 40 && !conversation; tries += 1) {
    conversation = (await stored()).find((entry) => entry.messages.some((message) => message.text === text));
    await frame.waitForTimeout(100);
  }

  return conversation;
};

const deleteElsewhere = async (id) => {
  const { host, frame } = await openPanel(3);
  await frame.click('#toggle-history');
  await frame.click(`.history-row[data-id="${id}"] .history-delete`);
  await frame.waitForFunction((rowId) => !document.querySelector(`.history-row[data-id="${rowId}"]`), id);
  await host.close();
};

const submitHeldPdf = async (frame, question) => {
  await frame.locator('#attach-input').setInputFiles(`${fixturesDir}/quote.pdf`);
  await frame.waitForFunction(() => window.pdfHeld === true, null, { timeout: 10000 });
  await frame.fill('#prompt', question);
  await frame.press('#prompt', 'Enter');
  await frame.waitForFunction(() => document.body.classList.contains('pending-submit'), null, { timeout: 5000 });
};

const expectReturned = async (label, frame, question) => {
  await frame.evaluate(() => window.releasePdf());
  await frame.waitForFunction(() => !document.body.classList.contains('pending-submit'), null, { timeout: 10000 });
  await frame.waitForTimeout(1500);
  const draft = await draftOf(frame);
  ok(`${label}: the question is never sent`, !chats().some((entry) => JSON.stringify(entry.json).includes(question)));
  ok(`${label}: the question is never stored`, !(await stored()).some((entry) => JSON.stringify(entry).includes(question)));
  ok(`${label}: the composer holds the question once`, countOf(draft, question) === 1, JSON.stringify(draft));
  ok(`${label}: the PDF chip is back in the composer once`, (await frame.$$('#context-chips .context-chip.is-file')).length === 1, String((await frame.$$('#context-chips .context-chip')).length));
};

const busy = await openPanel(2, '&hold=1');
const busyQuestion = 'Busy follow-up with a PDF still reading';
await busy.frame.fill('#prompt', 'Question that streams');
await busy.frame.press('#prompt', 'Enter');
await busy.frame.waitForFunction(() => document.body.classList.contains('busy') && (document.querySelector('.message.assistant')?.textContent ?? '').trim().length > 0, null, { timeout: 15000 });
const streaming = await storedWith(busy.frame, 'Question that streams');
ok('the streaming chat is stored', Boolean(streaming));
await submitHeldPdf(busy.frame, busyQuestion);
await deleteElsewhere(streaming.id);
await busy.frame.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 25000 });
await busy.frame.waitForFunction(() => !document.querySelector('.message.user'), null, { timeout: 10000 });
await expectReturned('busy panel', busy.frame, busyQuestion);
await busy.host.close();

const idle = await openPanel(4, '&hold=1');
const idleQuestion = 'Idle follow-up with a PDF still reading';
await idle.frame.fill('#prompt', 'Question that finishes');
await idle.frame.press('#prompt', 'Enter');
await idle.frame.waitForFunction(() => document.body.classList.contains('busy'), null, { timeout: 10000 });
await idle.frame.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 25000 });
const finished = await storedWith(idle.frame, 'Question that finishes');
ok('the finished chat is stored', Boolean(finished));
await submitHeldPdf(idle.frame, idleQuestion);
await deleteElsewhere(finished.id);
await idle.frame.waitForFunction(() => !document.querySelector('.message.user'), null, { timeout: 10000 });
await expectReturned('idle panel', idle.frame, idleQuestion);
await idle.host.close();

await page.close();
await context.close();
server.close();
