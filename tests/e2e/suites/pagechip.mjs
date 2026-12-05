import { setup, ok } from '../harness.mjs';

const { context, panel, server, chats } = await setup();
const chip = () => panel.$('#context-chips [data-id="active-page"]');
await panel.waitForSelector('#context-chips [data-id="active-page"]', { timeout: 8000 });
const shown = await panel.$eval('#context-chips [data-id="active-page"]', (c) => ({ name: c.querySelector('.context-name').textContent, h: c.getBoundingClientRect().height, removable: Boolean(c.querySelector('.context-remove')) }));
ok('composer shows the page the first message will carry', shown.name.length > 0 && shown.removable, JSON.stringify(shown));

await panel.click('#context-chips [data-id="active-page"] .context-remove');
await panel.waitForSelector('#context-chips .context-chip.is-off');
const off = await panel.$eval('#context-chips .context-chip.is-off', (c) => ({ h: c.getBoundingClientRect().height, include: c.querySelector('.context-include')?.textContent, includeH: c.querySelector('.context-include').getBoundingClientRect().height }));
ok('removing it leaves an excluded chip with add back', off.include === 'Kèm lại', JSON.stringify(off));
ok('excluded chip keeps the chip height', Math.abs(off.h - shown.h) < 0.5 && off.includeH <= off.h + 0.5, `${off.h} vs ${shown.h}`);

let before = chats().length;
await panel.fill('#prompt', 'không kèm trang'); await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.querySelector('.message.assistant .reply-actions'), null, { timeout: 15000 });
const firstBody = JSON.stringify(chats().at(-1).json.messages);
ok('excluded message carries no page content', chats().length > before && !firstBody.includes('<page_content kind='), `${chats().length} ${before} ${firstBody.slice(0, 300)}`);
ok('thread says the page was left out', await panel.$$eval('.message.meta', (ms) => ms.some((m) => m.textContent.includes('không kèm nội dung trang'))));
ok('page chip leaves once the chat has an answer', !(await chip()));

await panel.click('#new-chat');
await panel.waitForSelector('#context-chips [data-id="active-page"] .context-remove', { timeout: 5000 });
ok('a new chat includes the page again', true);
await panel.click('#context-chips [data-id="active-page"] .context-remove');
await panel.click('#context-chips .context-include');
await panel.waitForSelector('#context-chips [data-id="active-page"] .context-remove');
before = chats().length;
await panel.fill('#prompt', 'có kèm trang'); await panel.press('#prompt', 'Enter');
for (let wait = 0; chats().length === before && wait < 100; wait++) await panel.waitForTimeout(100);
ok('add back sends the page again', JSON.stringify(chats().at(-1).json.messages).includes('<page_content kind='));
await context.close(); server.close();
