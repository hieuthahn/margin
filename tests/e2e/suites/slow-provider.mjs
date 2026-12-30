import { setup, ok } from '../harness.mjs';
import { driveChain, startHeldProvider } from '../mock-held-provider.mjs';

const env = await setup();
const provider = await startHeldProvider();
const { ask, idle, notes, passTime, send, store, useChain, wait } = await driveChain(env, provider);
const slowFailure = async (text, end = (request) => request.fail(503)) => {
  provider.plan.a = 'hold';
  await send(text);
  const request = await provider.held('a');
  await wait(10_000);
  end(request);
  await idle();
  provider.plan.a = 503;

  return provider.asked.join('>');
};

await useChain(['a', 'b']);
const first = await slowFailure('first');
ok('a provider that fails slowly hands over to the next one', first === 'a>b', first);
const second = await ask('second');
ok('the next message starts with the provider that works', second === 'b', second);
const third = await ask('third');
ok('so does the message after it', third === 'b', third);
const shown = await notes();
ok('one note tells why the first provider was not asked, without claiming it failed again', shown.length === 2 && shown[1] === 'Vừa rồi A chậm rồi báo lỗi, nên Margin hỏi B trước. Chọn lại model để thử ngay.', JSON.stringify(shown));

await passTime(121_000);
provider.plan.a = 'ok';
const recovered = await ask('recovered');
ok('two minutes later the first provider is asked again', recovered === 'a', recovered);
await useChain(['a', 'b']);
await slowFailure('cut', (request) => request.cut());
const afterCut = await ask('after cut');
ok('a connection that dies before any answer counts too', afterCut === 'b', afterCut);

await useChain(['a', 'b']);
await slowFailure('key');
provider.plan.a = 'ok';
await store({ providerKeys: { a: 'new', b: 'k' } });
const newKey = await ask('new key');
ok('a changed key is tried at once', newKey === 'a', newKey);

await useChain(['a', 'b']);
await slowFailure('address');
provider.plan.a = 'ok';
await env.sw.evaluate(async () => {
  const { providers } = await chrome.storage.local.get('providers');
  await chrome.storage.local.set({ providers: providers.map((item) => (item.id === 'a' ? { ...item, baseUrl: `${item.baseUrl}/` } : item)) });
});
const newAddress = await ask('new address');
ok('a changed address is tried at once', newAddress === 'a', newAddress);

await useChain(['a', 'b', 'c']);
await slowFailure('order');
Object.assign(provider.plan, { a: 503, b: 503 });
const order = await ask('order kept');
ok('the other providers keep their order', order === 'b>c', order);
provider.plan.c = 503;
const last = await ask('all down');
ok('the slow one is still tried when the others fail', last === 'b>c>a', last);
Object.assign(provider.plan, { b: 'ok', c: 'ok' });

await useChain(['a', 'b', 'c']);
Object.assign(provider.plan, { a: 'hold', b: 'hold' });
await send('two slow');
let request = await provider.held('a');
await wait(10_000);
request.fail(503);
request = await provider.held('b');
await wait(10_000);
request.cut();
await idle();
Object.assign(provider.plan, { a: 503, b: 503 });
const two = [await ask('two slow, second'), await ask('two slow, third')];
const twoNotes = (await notes()).slice(2);
ok('two slow providers are both passed over, each with one note', two.join() === 'c,c' && twoNotes.length === 2, `${two.join()} ${JSON.stringify(twoNotes)}`);
provider.plan.b = 'ok';

await useChain(['a', 'b']);
provider.plan.b = 503;
await slowFailure('none works');
provider.plan.a = 503;
const none = await ask('still none');
ok('when no provider answered, the order stays', none === 'a>b', none);
provider.plan.b = 'ok';

await useChain(['a', 'b']);
provider.plan.b = 'empty';
await slowFailure('empty reply');
provider.plan.b = 'ok';
const afterEmpty = await ask('after empty');
ok('a reply without text still counts as an answer', afterEmpty === 'b', afterEmpty);

await useChain(['a', 'b']);
await slowFailure('repeated error');
provider.plan.b = 503;
await ask('all fail');
await env.panel.locator('.message.error .error-retry').last().click();
await env.panel.waitForFunction(() => document.querySelector('.message.error:last-of-type .error-count')?.textContent === '×2' && !document.body.classList.contains('busy'), null, { timeout: 20000 });
const kinds = await env.panel.$$eval('#thread > .message', (items) => items.slice(items.findLastIndex((item) => item.matches('.user'))).map((item) => (item.matches('.error') ? 'error' : item.dataset.skipped ? 'skipped' : item.matches('.is-fallback') ? 'fallback' : 'other')).join());
ok('a repeated error stays one card and drops the notes in between', kinds === 'other,skipped,fallback,error' || kinds === 'other,fallback,error', kinds);
provider.plan.b = 'ok';

await useChain(['a']);
await slowFailure('alone');
provider.plan.a = 503;
const alone = await ask('alone again');
ok('a single provider is asked every time', alone === 'a' && (await notes()).length === 0, alone);

await useChain(['a', 'b']);
const quick = [await ask('quick one'), await ask('quick two')];
ok('a provider that fails at once is asked every time', quick.join() === 'a>b,a>b', quick.join());

await env.context.close();
env.server.close();
provider.close();
