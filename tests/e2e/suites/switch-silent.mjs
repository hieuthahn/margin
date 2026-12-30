import { setup, ok } from '../harness.mjs';
import { driveChain, startHeldProvider } from '../mock-held-provider.mjs';

const env = await setup();
const { panel, sw } = env;
const provider = await startHeldProvider();
const { ask, idle, notes, passTime, send, store, useChain, wait } = await driveChain(env, provider);
const button = '.wait-switch';
const label = () => panel.$eval(button, (element) => element.textContent).catch(() => null);
const offered = () => panel.waitForSelector(button, { timeout: 6000 }).then(label, () => null);
const gone = () => panel.waitForFunction((selector) => !document.querySelector(selector), button, { timeout: 6000 }).then(() => true, () => false);
const focusIn = (selector) => panel.evaluate((wanted) => Boolean(document.activeElement?.closest(wanted)), selector);
const focusReturns = () => panel.waitForFunction(() => document.activeElement?.closest('#composer'), null, { timeout: 3000 }).then(() => true, () => false);
const thread = () => panel.$eval('#thread', (element) => element.textContent);
const holdFirst = async (text, ms = 61_000) => {
  provider.plan.a = 'hold';
  await send(text);
  const request = await provider.held('a');
  await wait(ms);
  await passTime(ms);

  return request;
};
const finish = (request, text) => {
  request.write({ content: text });
  request.end();
};
const stop = async () => {
  await panel.click('#send');
  await idle();
};

await useChain(['a', 'b', 'c']);
await holdFirst('too early', 40_000);
await panel.waitForFunction(() => /đã chờ \d+ giây/.test(document.querySelector('.reply-pending .activity')?.textContent ?? ''), null, { timeout: 6000 });
ok('no button before a minute has passed', await label() === null);
await wait(21_000);
await passTime(21_000);
ok('after a minute of silence the panel offers the next provider by name', await offered() === 'Chuyển sang B · b', await label());
ok('the composer keeps the focus while the button appears', await focusIn('#composer'));
await panel.waitForFunction(() => document.getElementById('reply-status').textContent.includes('B · b'), null, { timeout: 3000 }).catch(() => {});
ok('a screen reader hears the offer', await panel.textContent('#reply-status') === 'Vẫn đang chờ. Bạn có thể chuyển sang B · b.', await panel.textContent('#reply-status'));
await stop();
ok('Stop takes the button away and asks nobody else', await label() === null && provider.asked.join('>') === 'a', provider.asked.join('>'));

await useChain(['a', 'b', 'c']);
await holdFirst('press it');
await offered();
Object.assign(provider.plan, { b: 'hold' });
await panel.focus(button);
await panel.press(button, 'Enter');
let second = await provider.held('b');
ok('pressing it sends the same question to the next provider', JSON.stringify(second.json.messages.at(-1)).includes('press it'));
ok('the button leaves and the focus goes back to the composer', await label() === null && await focusReturns());
ok('a note says that the user left, not that the provider failed', (await notes()).at(-1) === 'Bạn đã chuyển khỏi A khi chưa có câu trả lời. Margin hỏi B.', (await notes()).at(-1));
await wait(61_000);
await passTime(61_000);
ok('the button returns for the provider after that', await offered() === 'Chuyển sang C · c', await label());
await panel.evaluate((selector) => { const element = document.querySelector(selector); element.click(); element.click(); }, button);
await idle();
ok('a double press moves one step and the answer arrives', provider.asked.join('>') === 'a>b>c' && (await thread()).includes('Answer from c.'), provider.asked.join('>'));
ok('the saved model choice stays automatic', (await sw.evaluate(() => chrome.storage.local.get('modelOverride'))).modelOverride === undefined);
Object.assign(provider.plan, { a: 'ok', b: 'ok' });
const later = await ask('next message');
ok('the next message starts with the provider that answered', later === 'c', later);
ok('its note does not claim a failure', (await notes()).some((note) => note === 'Bạn vừa chuyển khỏi A, nên Margin hỏi C trước. Chọn lại model để quay lại ngay.'), JSON.stringify(await notes()));

await useChain(['a', 'b']);
let request = await holdFirst('thinks long');
await offered();
request.write({ reasoning_content: 'Hmm' });
ok('reasoning takes the button away', await gone());
await passTime(61_000);
await panel.waitForTimeout(1300);
ok('and it stays away while the model thinks on', await label() === null);
finish(request, 'Thought it through.');
await idle();
ok('a model that thinks for long answers normally', provider.asked.join('>') === 'a' && (await thread()).includes('Thought it through.'), provider.asked.join('>'));

await useChain(['a', 'b']);
request = await holdFirst('answers late');
await offered();
await panel.focus(button).catch(() => {});
finish(request, 'Late but here.');
await idle();
ok('an answer that comes while the button shows is kept', (await thread()).includes('Late but here.') && await label() === null && provider.asked.join('>') === 'a');
ok('the focus is not lost when the answer removes the button', await focusReturns());

await useChain(['a', 'b']);
request = await holdFirst('answers with the offer');
await panel.evaluate((selector) => {
  window.heard = [];
  new MutationObserver(() => window.heard.push(document.getElementById('reply-status').textContent)).observe(document.getElementById('reply-status'), { childList: true, characterData: true, subtree: true });
  new MutationObserver((_, observer) => {
    const element = document.querySelector(selector);
    if (element) {
      observer.disconnect();
      element.click();
    }
  }).observe(document.getElementById('thread'), { childList: true, subtree: true });
}, button);
await idle();
await panel.waitForTimeout(200);
const heard = (await panel.evaluate(() => window.heard)).filter(Boolean);
ok('an offer that is gone at once is not announced', heard.length > 0 && !heard.some((text) => text.includes('Vẫn đang chờ')), JSON.stringify(heard));

await useChain(['a', 'b']);
request = await holdFirst('both at once');
await offered();
request.write({ content: 'Racing text ' });
await panel.evaluate((selector) => document.querySelector(selector)?.click(), button);
await new Promise((resolve) => setTimeout(resolve, 300));
const raced = provider.asked.join('>');
if (raced === 'a') {
  request.end();
}
await idle();
const answers = await panel.$$eval('.message.assistant', (items) => items.map((item) => item.textContent));
ok('an answer that arrives with the press gives one reply from one provider', answers.length === 1 && answers[0].includes('Racing text') !== answers[0].includes('Answer from b.'), `${raced} ${JSON.stringify(answers)}`);

await env.page.evaluate(() => document.querySelector('article').insertAdjacentHTML('beforeend', '<p><a href="/files/spec.pdf">spec.pdf</a></p>'));
await useChain(['a', 'b']);
request = await holdFirst('uses a tool', 1000);
request.write({ tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: request.json.tools[0].function.name, arguments: '{"url":"http://evil.example/x.pdf"}' } }] });
request.end();
request = await provider.held('a');
await passTime(61_000);
await panel.waitForTimeout(1500);
ok('after a tool call a silent provider gets no button, so no tool can run twice', await label() === null);
finish(request, 'Used the tool.');
await idle();

await useChain(['a']);
await holdFirst('alone');
await panel.waitForTimeout(1500);
ok('a single provider gets no button', await label() === null);
await stop();

await useChain(['a', 'b']);
await holdFirst('leave by new chat');
await offered();
await panel.click('#new-chat');
await idle();
ok('New chat while the button shows asks nobody else and leaves an empty thread', await label() === null && provider.asked.join('>') === 'a' && await panel.$('#thread .message') === null, provider.asked.join('>'));

await useChain(['a', 'b']);
await holdFirst('steered');
await offered();
provider.plan.a = 'ok';
await panel.fill('#prompt', 'steer to this');
await panel.press('#prompt', 'Enter');
await panel.click('.queued-now');
await panel.waitForFunction(() => [...document.querySelectorAll('.message.user')].some((item) => item.textContent.includes('steer to this')) && document.querySelector('.message.assistant .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 15000 }).catch(() => {});
ok('steering while the button shows drops it and keeps the order', await label() === null && provider.asked.join('>') === 'a>a', provider.asked.join('>'));

await useChain(['a', 'b']);
await ask('rate me');
await panel.click('.reply-dislike');
await panel.fill('.feedback-note', 'Shorter');
provider.plan.a = 'hold';
await panel.press('.feedback-note', 'Enter');
request = await provider.held('a');
await passTime(61_000);
await panel.waitForTimeout(1500);
ok('a background request shows no button', await label() === null);
request.fail(400);
await panel.waitForTimeout(300);

await store({ devWaitMs: { notice: 1000, offer: 2000, next: 3000 }, providers: [{ id: 'gm', preset: 'gemini', label: 'Gemini', baseUrl: provider.url, defaultModel: 'models/gemini-3.8-flash', models: ['models/gemini-3.8-flash', 'models/gemini-3.1-flash-lite'] }, { id: 'b', preset: 'custom', label: 'B', baseUrl: provider.url, defaultModel: 'b', models: ['b'] }], providerKeys: { gm: 'k', b: 'k' }, providerChain: [{ id: 'gm', enabled: true }, { id: 'b', enabled: true }] });
await panel.click('#new-chat');
provider.plan['models/gemini-3.8-flash'] = 'hold';
await send('gemini');
await provider.held('models/gemini-3.8-flash');
await passTime(10_000);
await offered();
await panel.waitForTimeout(1500);
ok('Gemini keeps its own offer and shows one button', (await panel.$$eval(button, (items) => items.map((item) => item.textContent))).join() === 'Chuyển sang gemini-3.1-flash-lite', await label());
await stop();

await env.context.close();
env.server.close();
provider.close();
