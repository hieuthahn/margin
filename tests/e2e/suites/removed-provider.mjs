import { ext, setup, ok, showPane } from '../harness.mjs';
import { driveChain, startHeldProvider } from '../mock-held-provider.mjs';

const env = await setup();
const { context, panel } = env;
const provider = await startHeldProvider();
const other = await startHeldProvider();
const moved = await startHeldProvider();
const { idle, notes, send, useChain } = await driveChain(env, provider);
const options = await context.newPage();

/**
 * Hold the first provider's answer, change the settings and save them, then let the first provider fail. Provider b has an address of its own.
 * @param {Array<string>} ids
 * @param {(row: (id: string) => import('playwright-core').Locator) => Promise<void>} change
 * @returns {Promise<{ asked: string, received: Array<string>, notes: Array<string>, errors: Array<string> }>}
 */
async function failAfterSave (ids, change) {
  await useChain(ids, {
    providers: ids.map((id) => ({ id, preset: 'custom', label: id.toUpperCase(), baseUrl: id === 'b' ? other.url : provider.url, defaultModel: id, models: [id] })),
  });
  provider.plan.a = 'hold';
  other.requests.length = 0;
  moved.requests.length = 0;
  await send('a question about the page');
  const request = await provider.held('a');
  await options.goto('about:blank');
  await options.goto(`chrome-extension://${ext}/options.html`);
  await showPane(options, 'providers');
  await options.evaluate(() => { window.confirm = () => true; });
  await change((id) => options.locator(`.provider[data-id="${id}"]`));
  await options.click('form#options .save');
  await options.waitForFunction(() => document.querySelector('form#options .save').disabled && document.getElementById('status').textContent.trim());
  request.fail(503);
  await idle();

  return {
    asked: provider.asked.join('>'),
    received: [...other.requests, ...moved.requests],
    notes: await notes(),
    errors: await panel.$$eval('.message.error', (items) => items.map((item) => item.textContent)),
  };
}

const edit = async (row, field, value) => {
  await row.locator('[data-action="edit"]').click();
  await row.locator(`[data-field="${field}"]`).fill(value);
};
const gone = {
  'was removed': (row) => row('b').locator('[data-action="remove"]').click(),
  'was turned off': (row) => row('b').locator('[data-field="enabled"]').click(),
  'lost its key': (row) => edit(row('b'), 'key', ''),
  'got another address': (row) => edit(row('b'), 'baseUrl', moved.url),
};
for (const [name, change] of Object.entries(gone)) {
  const turn = await failAfterSave(['a', 'b', 'c'], change);
  ok(`the address of a provider that ${name} while another one waited gets no request of any kind`, turn.received.length === 0, turn.received.join());
  ok(`the next provider answers instead of the one that ${name}`, turn.asked === 'a>c', turn.asked);
  ok(`the note does not name the provider that ${name}`, turn.notes.length === 1 && turn.notes[0].includes('C') && !turn.notes[0].includes('B') && turn.errors.length === 0, JSON.stringify(turn));
}

const unrelated = await failAfterSave(['a', 'b', 'c'], (row) => edit(row('b'), 'label', 'Renamed'));
ok('a new name does not stop the fallback', unrelated.asked === 'a' && unrelated.received.some((line) => line.startsWith('POST ')) && unrelated.notes.length === 1, JSON.stringify(unrelated));

const alone = await failAfterSave(['a', 'b'], gone['was removed']);
ok('nobody else is asked when the last other provider was removed', alone.asked === 'a' && alone.received.length === 0, JSON.stringify(alone));
ok('the only message is the error of the provider that failed', alone.notes.length === 0 && alone.errors.length === 1 && alone.errors[0].includes('503'), JSON.stringify(alone));

await context.close();
env.server.close();
provider.close();
other.close();
moved.close();
