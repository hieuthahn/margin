import { setup, ok } from '../harness.mjs';
import { driveChain, startHeldProvider } from '../mock-held-provider.mjs';

const env = await setup();
const { panel, sw } = env;
const provider = await startHeldProvider();
const other = await startHeldProvider();
const { idle, notes, passTime, send, useChain, wait } = await driveChain(env, provider);
const button = '.wait-switch';
const label = () => panel.$eval(button, (element) => element.textContent).catch(() => null);
const offered = () => panel.waitForSelector(button, { timeout: 6000 }).then(label, () => null);
const changes = {
  removed: () => sw.evaluate(async () => {
    const { providers, providerKeys, providerChain } = await chrome.storage.local.get(['providers', 'providerKeys', 'providerChain']);
    delete providerKeys.b;
    await chrome.storage.local.set({ providers: providers.filter(({ id }) => id !== 'b'), providerKeys, providerChain: providerChain.filter(({ id }) => id !== 'b') });
  }),
  'turned off': () => sw.evaluate(async () => {
    const { providerChain } = await chrome.storage.local.get('providerChain');
    await chrome.storage.local.set({ providerChain: providerChain.map((step) => (step.id === 'b' ? { ...step, enabled: false } : step)) });
  }),
};

/**
 * Hold provider a, with provider b on an address of its own.
 * @param {Array<string>} ids
 * @returns {Promise<import('../mock-held-provider.mjs').HeldRequest>}
 */
async function holdFirst (ids) {
  await useChain(ids, { providers: ids.map((id) => ({ id, preset: 'custom', label: id.toUpperCase(), baseUrl: id === 'b' ? other.url : provider.url, defaultModel: id, models: [id] })) });
  provider.plan.a = 'hold';
  other.requests.length = 0;
  await send('a question about the page');

  return provider.held('a');
}
const waitAMinute = async () => {
  await wait(61_000);
  await passTime(61_000);
};
const press = () => panel.click(button, { timeout: 3000 }).then(() => true, () => false);

for (const [name, change] of Object.entries(changes)) {
  await holdFirst(['a', 'b', 'c']);
  await change();
  await waitAMinute();
  const early = await offered();
  ok(`${name} before the button: the button names the provider after it`, early === 'Chuyển sang C · c', early);
  await press();
  await idle();
  ok(`${name} before the button: that provider answers, and the ${name} one gets no request`, provider.asked.join('>') === 'a>c' && other.requests.length === 0, `${provider.asked.join('>')} ${other.requests.join()}`);

  await holdFirst(['a', 'b', 'c']);
  await waitAMinute();
  const shown = await offered();
  await change();
  await press();
  await idle();
  ok(`${name} while the button shows: a press goes to the provider after it, and the ${name} one gets no request`, shown === 'Chuyển sang B · b' && provider.asked.join('>') === 'a>c' && other.requests.length === 0, `${shown} ${provider.asked.join('>')} ${other.requests.join()}`);
  ok(`${name} while the button shows: the note names the provider that was asked`, (await notes()).join() === 'Bạn đã chuyển khỏi A khi chưa có câu trả lời. Margin hỏi C.', (await notes()).join());

  await holdFirst(['a', 'b']);
  await change();
  await waitAMinute();
  await panel.waitForTimeout(1500);
  ok(`${name} before the button, with nobody else: no button`, await label() === null, await label());
  await panel.click('#send');
  await idle();

  const request = await holdFirst(['a', 'b']);
  await waitAMinute();
  await offered();
  await change();
  await press();
  await panel.waitForTimeout(500);
  const waiting = await panel.evaluate(() => document.body.classList.contains('busy') && !document.querySelector('.message.error'));
  ok(`${name} while the button shows, with nobody else: the wait goes on and the panel says so`, waiting && await label() === null && (await panel.textContent('#thread')).includes('Không còn dịch vụ AI nào khác để chuyển. Margin vẫn chờ A.'), await panel.textContent('#thread'));
  if (waiting) {
    request.write({ content: 'Late but here.' });
    request.end();
    await idle();
  }
  ok(`${name} while the button shows, with nobody else: the answer still arrives`, (await panel.textContent('#thread')).includes('Late but here.') && other.requests.length === 0, other.requests.join());
}

await env.context.close();
env.server.close();
provider.close();
other.close();
