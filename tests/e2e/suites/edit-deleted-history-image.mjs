import { caretSettled, setup, ok, reloadPanel } from '../harness.mjs';
import { fixturesDir } from '../paths.mjs';

const { context, sw, panel, server, chats } = await setup();
const waitDone = () => panel.waitForFunction(() => document.querySelector('.message.assistant:last-of-type .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 20000 });
const sentImage = (entry) => JSON.stringify(entry?.json.messages.at(-1)?.content ?? '').includes('image_url');
const stored = () => sw.evaluate(async () => (await chrome.storage.local.get('conversations')).conversations ?? []);

await panel.locator('#attach-input').setInputFiles(`${fixturesDir}/logo.png`);
await panel.waitForSelector('.context-chip.is-image:not(.is-loading)');
await panel.fill('#prompt', 'Describe the attached logo');
await panel.press('#prompt', 'Enter');
await waitDone();
ok('the first send carries the image', sentImage(chats().at(-1)));
const id = (await stored()).find((entry) => entry.messages.some((message) => message.text === 'Describe the attached logo')).id;

await reloadPanel(sw, panel);
await panel.waitForSelector('.preset');
await panel.click('#toggle-history');
await panel.click(`.history-row[data-id="${id}"] .history-item`);
await panel.waitForSelector('.message.user .user-edit');
await panel.hover('.message.user');
await panel.click('.message.user .user-edit');
await panel.waitForSelector('.message.user.editing .inline-input');
await caretSettled(panel);
await panel.fill('.message.user.editing .inline-input', 'Describe the logo after edit');
await sw.evaluate(() => chrome.storage.local.set({ conversations: [] }));
await panel.waitForFunction(() => document.querySelectorAll('.message.user, .message.assistant').length === 0, null, { timeout: 5000 });

const composerText = await panel.evaluate(() => document.getElementById('prompt').textContent);
ok('the edit text moves into the composer', composerText.includes('Describe the logo after edit'), composerText);
const before = chats().length;
await panel.press('#prompt', 'Enter');
for (let tries = 0; tries < 100 && chats().length <= before; tries += 1) {
  await panel.waitForTimeout(100);
}
await waitDone();

const shown = await panel.evaluate(() => {
  const user = [...document.querySelectorAll('.message.user')].at(-1);
  const notes = [...document.querySelectorAll('.message.meta, .message.error')].map((node) => node.textContent);

  return { thumbShown: Boolean(user?.querySelector('.context-thumb')), warned: notes.some((text) => text.includes('logo.png')) };
});
const sent = sentImage(chats().slice(before).at(-1));
ok('the moved edit sends the image or says it was not kept', sent || (!shown.thumbShown && shown.warned), JSON.stringify({ sent, ...shown }));
const message = (await stored()).flatMap((entry) => entry.messages).find((entry) => entry.text === 'Describe the logo after edit');
const claimsImage = Boolean(message?.context?.some((item) => item.kind === 'image'));
ok('the stored message claims the image only when it was sent', claimsImage === sent, JSON.stringify(message?.context));

await context.close();
server.close();
