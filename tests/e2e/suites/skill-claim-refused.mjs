import { setup, ok } from '../harness.mjs';

const { context, panel, server, chats } = await setup();
await panel.evaluate(() => {
  const rawUuid = crypto.randomUUID.bind(crypto);
  window.armHeldId = () => {
    let first = true;
    crypto.randomUUID = () => {
      if (first) {
        first = false;

        return 'held-chat';
      }

      return rawUuid();
    };
  };
  navigator.locks.request('margin:claim:held-chat', () => new Promise(() => {}));
});
const before = chats().length;
await panel.evaluate(() => {
  window.armHeldId();
  document.querySelector('.preset').click();
});
await panel.waitForFunction(() => !document.body.classList.contains('busy') || document.querySelector('.message.assistant'), null, { timeout: 15000 });
await panel.waitForTimeout(4000);
const after = chats().length;
const screen = await panel.evaluate(() => ({ busy: document.body.classList.contains('busy'), spinner: Boolean(document.querySelector('.message.meta .spinner')), replies: document.querySelectorAll('.message.assistant').length }));
ok('a skill whose new chat cannot be claimed never calls the provider', after === before, `${before} -> ${after}`);
ok('the panel goes idle without a reply or a spinner', !screen.busy && !screen.spinner && screen.replies === 0, JSON.stringify(screen));

await context.close();
server.close();
