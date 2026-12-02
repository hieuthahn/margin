import { setup, ok } from '../harness.mjs';
import { conv, openHistory, seed } from '../history-seed.mjs';

const { context, sw, panel, server } = await setup();
const box = (selector) => panel.$eval(selector, (element) => {
  const { width, height } = element.getBoundingClientRect();
  const icon = element.querySelector('svg').getBoundingClientRect();

  return { width, height, icon: icon.width, radius: getComputedStyle(element).borderRadius };
});

const chat = conv({ title: 'A chat with a rather long title that must keep its ellipsis', at: Date.now() - 1000 });
await seed(sw, [chat]);
const toolbar = await box('#new-chat');
await openHistory(panel);
await panel.hover(`.history-row[data-id="${chat.id}"]`);
const pin = await box('.history-pin');
const remove = await box('.history-delete');
ok('the pin button has the size, icon and radius of the panel icon buttons', JSON.stringify(pin) === JSON.stringify(toolbar), JSON.stringify({ pin, toolbar }));
ok('the delete button has the size, icon and radius of the panel icon buttons', JSON.stringify(remove) === JSON.stringify(toolbar), JSON.stringify({ remove, toolbar }));
ok('both buttons carry the shared icon-button class', await panel.$$eval('.history-action', (buttons) => buttons.length === 2 && buttons.every((button) => button.classList.contains('icon-button'))));
const clear = await panel.evaluate(() => {
  const actions = document.querySelector('.history-actions').getBoundingClientRect();
  const row = document.querySelector('.history-row').getBoundingClientRect();
  const title = document.querySelector('.history-title').getBoundingClientRect();
  const excerpt = document.querySelector('.history-excerpt').getBoundingClientRect();

  return { insideRow: actions.top >= row.top && actions.bottom <= row.bottom, apartFromText: actions.left >= title.right - 0.5 && actions.left >= excerpt.right - 0.5 };
});
ok('the larger buttons stay inside the row and clear of the title and the excerpt', clear.insideRow && clear.apartFromText, JSON.stringify(clear));
await context.close(); server.close();
