import { setup, ok } from '../harness.mjs';

const { context, panel, server } = await setup();
await panel.evaluate(() => {
  const request = navigator.locks.request.bind(navigator.locks);
  navigator.locks.request = (...args) => request(...args).then((value) => new Promise((resolve) => setTimeout(resolve, 800, value)));
});
await panel.fill('#prompt', 'Câu một');
await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.message.assistant .reply-actions', { timeout: 15000 });

await panel.click('#toggle-history');
await panel.click('.history-title');
await panel.waitForSelector('.reply-dislike');
await panel.waitForTimeout(1500);
const reopened = await panel.evaluate(async () => ({
  readOnly: document.body.classList.contains('read-only'),
  rateDisabled: document.querySelector('.reply-dislike').disabled,
  held: (await navigator.locks.query()).held.filter((lock) => lock.name.startsWith('margin:claim:')).length,
}));
ok('reopening the open chat while its old lock is slow to go keeps it writable', !reopened.readOnly && !reopened.rateDisabled && reopened.held === 1, JSON.stringify(reopened));
await context.close(); server.close();
