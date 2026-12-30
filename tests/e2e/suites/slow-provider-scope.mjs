import { setup, ok } from '../harness.mjs';
import { driveChain, startHeldProvider } from '../mock-held-provider.mjs';
import { startMcpServer, useMcpServers } from '../mock-mcp-server.mjs';

const env = await setup();
const { page, panel, sw } = env;
const provider = await startHeldProvider();
const { ask, idle, passTime, send, store, useChain, wait } = await driveChain(env, provider);
const holdFirst = async (text) => {
  provider.plan.a = 'hold';
  await send(text);

  return provider.held('a');
};
const slowFailure = async (text) => {
  const request = await holdFirst(text);
  await wait(10_000);
  request.fail(503);
  await idle();
  provider.plan.a = 503;
};

await useChain(['a', 'b']);
let request = await holdFirst('cut midway');
request.write({ content: 'A long answer ' });
await panel.waitForFunction(() => document.querySelector('.message.assistant')?.textContent.includes('A long answer'));
await wait(20_000);
request.cut();
await idle();
provider.plan.a = 'ok';
const midway = await ask('after midway');
ok('a provider that answered and then lost the connection keeps its place', midway === 'a', midway);

await page.evaluate(() => document.querySelector('article').insertAdjacentHTML('beforeend', '<p><a href="/files/spec.pdf">spec.pdf</a></p>'));
await useChain(['a', 'b']);
request = await holdFirst('uses a tool');
const { name } = request.json.tools[0].function;
request.write({ tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name, arguments: '{"url":"http://evil.example/x.pdf"}' } }] });
request.end();
request = await provider.held('a');
await wait(20_000);
request.fail(503);
await idle();
provider.plan.a = 'ok';
const tool = await ask('after tool');
ok('time spent after a tool call does not count as waiting for the provider', tool === 'a', `${name} ${tool}`);

await useChain(['a', 'b']);
request = await holdFirst('slept');
await passTime(3_600_000);
request.cut();
await idle();
provider.plan.a = 'ok';
const slept = await ask('after sleep');
ok('a clock that jumped while the computer slept does not count as waiting', slept === 'a', slept);

const mcp = await startMcpServer('slow');
await useMcpServers(sw, [mcp]);
await useChain(['a', 'b']);
provider.plan.a = 'hold';
await panel.evaluate(() => {
  const real = window.fetch;
  window.fetch = async (...args) => {
    if (String(args[0]?.url ?? args[0]).includes('/mcp')) {
      window.clock.wait += 10_000;
    }

    return real(...args);
  };
  window.restoreFetch = () => { window.fetch = real; };
});
request = await holdFirst('slow tool server');
request.fail(503);
await idle();
await panel.evaluate(() => window.restoreFetch());
provider.plan.a = 'ok';
const server = await ask('after tool server');
ok('a slow tool server does not count against the provider', server === 'a', server);
await store({ mcpServers: [] });

const pick = async (text) => {
  await panel.click('#model-picker .dd-trigger');
  await panel.waitForSelector('.dd-pop:popover-open .dd-opt');
  await panel.locator('.dd-pop:popover-open .dd-opt', { hasText: text }).first().click();
};
await useChain(['b', 'a'], { modelOverride: { provider: 'a', model: 'a' } });
await panel.waitForFunction(() => document.querySelector('#model-picker .dd-text')?.textContent.trim() === 'a');
await slowFailure('picked by hand');
const picked = await ask('picked, second');
const text = await panel.$$eval('.is-fallback', (items) => items.at(-1).textContent);
ok('a model picked by hand is skipped with a note that says how to retry it', picked === 'b' && text.includes('Chọn lại model để thử ngay'), `${picked} ${text}`);
provider.plan.a = 'ok';
await pick(/^a/);
const again = await ask('picked again');
ok('picking the same model again tries it at once', again === 'a', again);

request = await holdFirst('picked while waiting');
await wait(10_000);
await pick(/^a/);
request.fail(503);
await idle();
provider.plan.a = 'ok';
const during = await ask('after pick');
ok('picking the model while its slow request still waits is not undone by the failure', during === 'a', during);
await sw.evaluate(() => chrome.storage.local.remove('modelOverride'));

await useChain(['a', 'b']);
await slowFailure('offline');
provider.plan.a = 'ok';
await panel.evaluate(() => window.dispatchEvent(new Event('online')));
const online = await ask('online');
ok('a network that came back clears the failure', online === 'a', online);

await useChain(['a', 'b']);
provider.plan.b = 'hold';
request = await holdFirst('stopped');
await wait(10_000);
request.fail(503);
await provider.held('b');
await panel.click('#send');
await idle();
Object.assign(provider.plan, { a: 'ok', b: 'ok' });
const stopped = await ask('after stop');
ok('Stop before any provider answered keeps the order', stopped === 'a', stopped);

await useChain(['a', 'b']);
await ask('rate me');
await panel.click('.reply-dislike');
await panel.fill('.feedback-note', 'Shorter');
provider.plan.a = 'hold';
await panel.press('.feedback-note', 'Enter');
request = await provider.held('a');
await wait(10_000);
request.fail(503);
await panel.waitForFunction(async () => (await chrome.storage.local.get('replyFeedback')).replyFeedback?.length > 0 && !document.querySelector('.feedback-form .is-busy'));
await panel.waitForTimeout(500);
const background = provider.asked.join('>');
provider.plan.a = 'ok';
const chat = await ask('after feedback');
ok('a slow failure while learning from feedback does not move the chat', background.endsWith('a>b') && chat === 'a', `${background} then ${chat}`);

await env.context.close();
env.server.close();
await mcp.stop();
provider.close();
