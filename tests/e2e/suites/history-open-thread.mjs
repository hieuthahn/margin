import { setup, ok, panelUrl, reloadPanel } from '../harness.mjs';
import { seed } from '../history-seed.mjs';
import { BROKEN_MARKDOWN, longMessages, richMessages, sentMarkdown, storedChat } from '../history-rich-chat.mjs';

const LONG = 200;
const { context, sw, page, panel, server, port } = await setup();
await seed(sw, [
  storedChat('rich', richMessages),
  storedChat('long', longMessages(LONG)),
  storedChat('sent', sentMarkdown),
  storedChat('empty', []),
  storedChat('broken-user', [['user', BROKEN_MARKDOWN], ['assistant', 'After the broken question']]),
  storedChat('broken-reply', [['user', 'Before'], ['assistant', 'Good reply'], ['user', 'Asked'], ['assistant', BROKEN_MARKDOWN]]),
]);

const show = (frame, id) => frame.evaluate((row) => document.querySelector(`.history-row[data-id="${row}"] .history-item`).click(), id);
const openRow = async (frame, id) => {
  if (await frame.$eval('#history-view', (view) => view.hidden)) {
    await frame.click('#toggle-history');
  }
  await frame.waitForSelector(`.history-row[data-id="${id}"]`);
  await show(frame, id);
};
const chatShown = (frame, count) => frame.waitForFunction((expected) => !document.getElementById('chat-view').hidden && document.querySelectorAll('#thread > .message').length === expected, count, { timeout: 15000 });
const look = (frame) => frame.evaluate(() => {
  const thread = document.getElementById('thread');
  const messages = [...thread.querySelectorAll(':scope > .message')];
  const writers = [...thread.querySelectorAll('.reply-rate, .quick-action, .suggestion, .user-retry, .user-edit, .task-check')];

  return {
    roles: messages.map((message) => message.classList[1]).join(' '),
    entering: messages.some((message) => message.classList.contains('enter')),
    suggestions: messages.map((message) => message.querySelectorAll('.suggestion').length).join(' '),
    userActions: messages.filter((message) => message.matches('.user')).map((message) => message.querySelectorAll('.user-action').length).join(' '),
    chips: messages.map((message) => message.querySelectorAll('.context-thumb, .context-chips-row > *, .context-excerpt').length).filter(Boolean).join(' '),
    markdown: messages.map((message) => Number(message.classList.contains('is-markdown'))).join(''),
    writers: writers.length,
    disabled: writers.filter((control) => control.disabled).length,
    copyDisabled: thread.querySelectorAll('.reply-copy:disabled').length,
    fromBottom: Math.round(thread.scrollHeight - thread.scrollTop - thread.clientHeight),
    overflows: thread.scrollHeight > thread.clientHeight,
    emptyShown: !document.getElementById('empty').hidden,
    inert: document.getElementById('composer').inert,
  };
});
const inspect = async (frame) => {
  const seen = await look(frame);

  return [seen, JSON.stringify(seen)];
};

await openRow(panel, 'rich');
await chatShown(panel, richMessages.length);
await panel.waitForSelector('.diagram svg', { timeout: 20000 });
await panel.waitForSelector('.diagram-failed', { timeout: 20000 });
await panel.waitForTimeout(600);
let [seen, detail] = await inspect(panel);
ok('a stored chat shows its messages in order, without the entry animation', seen.roles === 'user assistant user assistant meta user assistant user assistant' && !seen.entering, detail);
ok('only the last reply offers suggestions', seen.suggestions === '0 0 0 0 0 0 0 0 2', detail);
ok('sent messages keep their buttons, and a message of a removed skill has no resend', seen.userActions === '4 4 4 2', detail);
ok('attachments show as chips', seen.chips === '3 1', detail);
ok('only the sent message with Markdown is rendered as Markdown', seen.markdown === '001000000', detail);
ok('a chat this panel may write has every control enabled', seen.writers > 0 && seen.disabled === 0 && !seen.inert, detail);
ok('the thread opens at its bottom', seen.overflows && seen.fromBottom <= 1, detail);
ok('the pressed rating is restored', await panel.$$eval('.reply-rate[aria-pressed="true"]', (buttons) => buttons.length) === 1);

const extra = await context.newPage();
await extra.goto(`http://localhost:${port}/page`);
await extra.evaluate((src) => {
  const frame = document.createElement('iframe');
  frame.src = src;
  frame.id = 'crest';
  frame.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0';
  document.body.append(frame);
}, await panelUrl(sw, 2));
const other = await (await extra.waitForSelector('#crest')).contentFrame();
await other.waitForSelector('.preset');
await openRow(other, 'rich');
await chatShown(other, richMessages.length);
await other.waitForFunction(() => !document.getElementById('readonly-bar').hidden, null, { timeout: 10000 });
[seen, detail] = await inspect(other);
ok('a chat another panel holds opens with every writing control disabled', seen.writers > 0 && seen.disabled === seen.writers && seen.copyDisabled === 0 && seen.inert, detail);
await other.click('#claim-here');
await other.waitForFunction(() => document.getElementById('readonly-bar').hidden, null, { timeout: 15000 });
[seen, detail] = await inspect(other);
ok('continuing here enables every control again', seen.writers > 0 && seen.disabled === 0 && !seen.inert, detail);
await extra.close();
await page.bringToFront();

const sentLook = () => panel.evaluate(() => {
  const users = [...document.querySelectorAll('#thread > .message.user')];
  const inUsers = (selector) => users.flatMap((message) => [...message.querySelectorAll(selector)]);

  return {
    drawn: inUsers('.diagram, .diagram-skeleton, .diagram-failed').length,
    code: inUsers('.code-block[data-language="mermaid"]').map((block) => block.checkVisibility()).join(' '),
    replyDiagrams: document.querySelectorAll('.message.assistant .diagram svg').length,
    sentBoxes: inUsers('.task-check').map((box) => box.disabled).join(' '),
    replyBoxes: [...document.querySelectorAll('.message.assistant .task-check')].map((box) => box.disabled).join(' '),
  };
});
const checkSent = async (path) => {
  await panel.waitForSelector('.message.assistant .diagram svg', { timeout: 20000 });
  await panel.waitForTimeout(600);
  const sent = await sentLook();
  const shown = JSON.stringify(sent);
  ok(`${path}: Mermaid the user sent stays visible code, and the reply's is drawn`, sent.drawn === 0 && sent.code === 'true true' && sent.replyDiagrams === 1, shown);
  ok(`${path}: a task box the user sent stays disabled, and the reply's can be ticked`, sent.sentBoxes === 'true true' && sent.replyBoxes === 'false', shown);
};
await openRow(panel, 'sent');
await chatShown(panel, sentMarkdown.length);
await checkSent('opened from History');
await sw.evaluate(async () => {
  const { conversations } = await chrome.storage.local.get('conversations');
  const stored = conversations.find((entry) => entry.id === 'sent');
  stored.updatedAt = Date.now();
  stored.messages.push({ id: 'sent-more', role: 'assistant', text: 'Saved by another surface' });
  await chrome.storage.local.set({ conversations });
});
await chatShown(panel, sentMarkdown.length + 1);
await checkSent('redrawn from storage');

await openRow(panel, 'empty');
await panel.waitForFunction(() => !document.getElementById('chat-view').hidden);
[seen, detail] = await inspect(panel);
ok('an empty chat shows the empty state', seen.roles === '' && seen.emptyShown && !seen.inert, detail);

await openRow(panel, 'broken-user');
await chatShown(panel, 2);
[seen, detail] = await inspect(panel);
ok('a sent message whose Markdown cannot be parsed stays as typed, and the chat still opens', seen.markdown === '00' && await panel.$eval('.message.user', (message) => message.firstChild.textContent.length) === BROKEN_MARKDOWN.length && await panel.$eval('.message.assistant', (message) => message.textContent.includes('After the broken question')), detail);

await openRow(panel, 'broken-reply');
await panel.waitForFunction(() => document.querySelectorAll('#thread > .message').length === 4, null, { timeout: 15000 });
[seen, detail] = await inspect(panel);
ok('messages before a reply that cannot be parsed stay in the thread', seen.roles === 'user assistant user assistant' && !seen.emptyShown, detail);

await reloadPanel(sw, panel);
await panel.click('#toggle-history');
await panel.waitForSelector('.history-row[data-id="long"]');
await panel.evaluate(() => {
  for (const id of ['long', 'rich']) {
    document.querySelector(`.history-row[data-id="${id}"] .history-item`).click();
  }
});
await chatShown(panel, richMessages.length);
await panel.waitForTimeout(1500);
[seen, detail] = await inspect(panel);
ok('switching chats while Markdown loads leaves only the second chat', seen.roles.split(' ').length === richMessages.length && await panel.evaluate(() => document.getElementById('thread').textContent.includes('Plain question')), detail);
const held = await sw.evaluate(async () => (await navigator.locks.query()).held.map((lock) => lock.name).filter((name) => name.startsWith('margin:claim:')));
ok('the panel holds the claim of the second chat only', held.join() === 'margin:claim:rich', held.join());

await panel.evaluate(() => {
  const query = Element.prototype.querySelectorAll;
  window.scanned = 0;
  Element.prototype.querySelectorAll = function (selector) {
    const found = query.call(this, selector);
    window.scanned += this.id === 'thread' ? found.length : 0;

    return found;
  };
});
await openRow(panel, 'long');
await panel.waitForFunction((count) => !document.getElementById('chat-view').hidden && document.getElementById('thread').childElementCount === count + 1, LONG, { timeout: 15000 });
const scanned = await panel.evaluate(() => window.scanned);
ok('opening a long chat scans its controls in proportion to its length', scanned > 0 && scanned < LONG * 20, `${scanned} controls for ${LONG} messages`);

await context.close();
server.close();
