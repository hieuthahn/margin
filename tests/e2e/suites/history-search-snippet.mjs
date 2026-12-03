import { setup, ok } from '../harness.mjs';
import { conv, openHistory, seed } from '../history-seed.mjs';

const { context, sw, panel, server } = await setup();
const reply = (text) => ({ role: 'assistant', text });
await seed(sw, [
  conv({ title: 'Refund policy notes', question: 'Opening question', extra: [reply('Both refund and policy apply to this order.'), reply('Only the policy is quoted here.'), reply('Nothing relevant in this one.')] }),
  conv({ title: 'Phrase beats words', question: 'Asking', extra: [reply('The refund policy covers damaged goods.'), reply('The policy and the refund are separate topics.')] }),
  conv({ title: 'Refund policy title only', question: 'Where is it', extra: [reply('Unrelated words only.')] }),
]);
await openHistory(panel);
await panel.fill('#history-search', 'refund policy');
await panel.waitForFunction(() => document.querySelectorAll('.history-row').length === 3);
await panel.waitForTimeout(300);
const rows = await panel.$$eval('.history-row', (all) => all.map((row) => ({ title: row.querySelector('.history-title').textContent, excerpt: row.querySelector('.history-excerpt').textContent, marks: [...row.querySelectorAll('.history-excerpt mark')].map((mark) => mark.textContent.toLowerCase()) })));
const byTitle = (title) => rows.find((row) => row.title === title);
const words = byTitle('Refund policy notes');
const phrase = byTitle('Phrase beats words');
const none = byTitle('Refund policy title only');
ok('a chat matched by its title shows the message with the most query words', words?.excerpt === 'Both refund and policy apply to this order.', JSON.stringify(words));
ok('a snippet without the whole phrase highlights each query word', words?.marks.join() === 'refund,policy', JSON.stringify(words));
ok('a message with the whole phrase beats a newer message with the words apart', phrase?.excerpt.includes('covers damaged goods') && !phrase.excerpt.includes('separate topics'), JSON.stringify(phrase));
ok('a snippet with the whole phrase highlights the phrase as one mark', phrase?.marks.join() === 'refund policy', JSON.stringify(phrase));
ok('a chat whose messages hold none of the words shows its last question', none?.excerpt === 'Where is it', JSON.stringify(none));
await context.close(); server.close();
