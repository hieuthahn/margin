import { setup, ok, ext } from '../harness.mjs';

const ENGINEER = 'The user is a software engineer who reads videos, blogs and client websites to pull out what matters.';
const ANALYST = 'The user is a business analyst who reads client briefs';
const { context, sw, panel, server, chats } = await setup();

const send = async (text) => {
  const before = chats().length;
  await panel.fill('#prompt', text);
  await panel.press('#prompt', 'Enter');
  for (let wait = 0; chats().length === before && wait < 100; wait++) {
    await panel.waitForTimeout(100);
  }
  await panel.waitForTimeout(800);
  const system = chats().at(-1)?.json.messages.find((message) => message.role === 'system')?.content ?? '';

  return typeof system === 'string' ? system : JSON.stringify(system);
};

const first = await send('một');
ok('default role sends the engineer sentence', first.includes(`You are an assistant living in the right sidebar of a web browser. ${ENGINEER}`), first.slice(0, 160));

const options = await context.newPage();
await options.goto(`chrome-extension://${ext}/options.html`);
await options.waitForSelector('#role .dd-trigger');
const box = (selector) => options.$eval(selector, (element) => ({ height: element.getBoundingClientRect().height, className: element.className }));
const role = await box('#role .dd-trigger');
const language = await box('#language .dd-trigger');
ok('role trigger matches language trigger class', role.className === language.className, `${role.className} vs ${language.className}`);
ok('role trigger matches language trigger height', role.height === language.height, `${role.height} vs ${language.height}`);
ok('role picker shows Developer by default', (await options.textContent('#role .dd-text')).trim() === 'Developer');

await options.click('#role .dd-trigger');
await options.locator('#role .dd-opt', { hasText: 'Business analyst' }).click();
ok('picking a role enables save', await options.$eval('.save', (button) => !button.disabled));
await options.click('.save');
await options.waitForFunction(() => document.getElementById('status').textContent.trim());
ok('role saved', (await sw.evaluate(() => chrome.storage.local.get('role'))).role === 'analyst');

const second = await send('hai');
ok('analyst role reaches the system prompt', second.includes(ANALYST));
ok('engineer sentence gone', !second.includes(ENGINEER));

await sw.evaluate(() => chrome.storage.local.set({ role: 'pirate' }));
const third = await send('ba');
ok('unknown stored role falls back to engineer', third.includes(ENGINEER));

await options.$('.language-row').then((row) => row.screenshot({ path: 'role-row.png' }));
await context.close(); server.close();
