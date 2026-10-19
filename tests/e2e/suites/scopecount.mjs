import { setup, ok } from '../harness.mjs';

const { context, panel, server } = await setup({ model: 'scopecount' });
await panel.click('.shortcut-dismiss').catch(() => {});
await panel.fill('#prompt', 'yêu cầu'); await panel.press('#prompt', 'Enter');
await panel.waitForSelector('.message.assistant .reply-actions', { timeout: 15000 });
const reply = await panel.$eval('.message.assistant', (m) => m.textContent);
ok('scope line counts the table rows', reply.includes('2 Must · 1 Should · 0 Could') && !reply.includes('3 Must'), reply.slice(0, 80));
ok('the tables still render after the rewrite', await panel.$$eval('.message.assistant table tbody tr', (rows) => rows.length) === 3);
await context.close(); server.close();
