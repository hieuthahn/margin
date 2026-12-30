import { caretSettled, setup, ok, reloadPanel } from '../harness.mjs';
import { fixturesDir } from '../paths.mjs';

const { context, sw, panel, server, chats } = await setup();
const waitDone = () => panel.waitForFunction(() => document.querySelector('.message.assistant:last-of-type .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 20000 });
const sentImage = (entry) => JSON.stringify(entry?.json.messages.at(-1)?.content ?? '').includes('image_url');
const reopen = async (id, control) => {
  await reloadPanel(sw, panel);
  await panel.waitForSelector('.preset');
  await panel.click('#toggle-history');
  await panel.waitForSelector(`.history-row[data-id="${id}"] .history-item`);
  await panel.click(`.history-row[data-id="${id}"] .history-item`);
  await panel.waitForSelector(`.message.user ${control}`);
};
const outcome = (before) => panel.evaluate(() => {
  const user = [...document.querySelectorAll('.message.user')].at(-1);
  const notes = [...document.querySelectorAll('.message.meta, .message.error')].map((node) => node.textContent);

  return { thumbShown: Boolean(user?.querySelector('.context-thumb')), warned: notes.some((text) => text.includes('logo.png')) };
}).then((shown) => ({ ...shown, sent: sentImage(chats().slice(before).at(-1)) }));
const waitSent = async (before) => {
  for (let tries = 0; tries < 100 && chats().length <= before; tries += 1) {
    await panel.waitForTimeout(100);
  }
  await waitDone();
};
const honest = ({ sent, thumbShown, warned }) => sent || (!thumbShown && warned);

const sendWithImage = async (question) => {
  await panel.locator('#attach-input').setInputFiles(`${fixturesDir}/logo.png`);
  await panel.waitForSelector('.context-chip.is-image:not(.is-loading)');
  await panel.fill('#prompt', question);
  await panel.press('#prompt', 'Enter');
  await waitDone();
  ok(`the first send of "${question}" carries the image`, sentImage(chats().at(-1)));
  const stored = (await sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []));

  return stored.find((entry) => entry.messages.some((message) => message.text === question)).id;
};
const forEdit = await sendWithImage('Describe the attached logo');
await panel.click('#new-chat');
const forRetry = await sendWithImage('Name the colors of the logo');

await reopen(forEdit, '.user-edit');
const beforeEdit = chats().length;
await panel.click('.message.user .user-edit');
await panel.waitForSelector('.inline-input');
await caretSettled(panel);
await panel.fill('.inline-input', 'Describe the logo after edit');
await panel.click('.inline-send');
await waitSent(beforeEdit);
const edited = await outcome(beforeEdit);
ok('an edit from History sends the image or says it was not kept', honest(edited), JSON.stringify(edited));

await reopen(forRetry, '.user-retry');
const beforeRetry = chats().length;
await panel.click('.message.user .user-retry');
await waitSent(beforeRetry);
const retried = await outcome(beforeRetry);
ok('a resend from History sends the image or says it was not kept', honest(retried), JSON.stringify(retried));

await context.close();
server.close();
