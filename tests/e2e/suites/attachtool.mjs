import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, server, port, chats } = await setup();
await page.goto(`http://127.0.0.1:${port}/fullpage`);
await page.waitForTimeout(500);
await page.evaluate((src) => { const f = document.createElement('iframe'); f.src = src; f.id = 'crest'; f.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0'; document.body.append(f); }, await panelUrl(sw));
const panel = await (await page.waitForSelector('#crest')).contentFrame();
await panel.waitForSelector('.preset');

/**
 * Ask one question in a fresh chat with the given mock model and return every request the turn sent.
 * @param {string} model
 * @returns {Promise<Array<object>>}
 */
async function ask (model) {
  await sw.evaluate((name) => chrome.storage.local.get('providers').then(({ providers }) => chrome.storage.local.set({ providers: providers.map((provider) => ({ ...provider, defaultModel: name, models: [name] })) })), model);
  await panel.click('#new-chat');
  const before = chats().length;
  await panel.fill('#prompt', `Đọc tệp đính kèm ${model}`);
  await panel.press('#prompt', 'Enter');
  await panel.waitForFunction(() => document.querySelector('.message.assistant:last-of-type .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 20000 }).catch(() => {});

  return chats().slice(before).map((entry) => entry.json);
}

const toolResult = (requests) => JSON.stringify(requests.at(-1)?.messages.filter((message) => message.role === 'tool') ?? []);

const steps = () => panel.$$eval('.message.assistant:last-of-type .thinking-step', (items) => items.map((item) => ({ text: item.textContent, failed: item.hasAttribute('data-failed') })));
const pdf = await ask('attachpdf');
const pdfSteps = await steps();
ok('a file that reads well is a plain done step', pdfSteps.length === 1 && !pdfSteps[0].failed && pdfSteps[0].text.startsWith('Đã đọc'), JSON.stringify(pdfSteps));
ok('the attachment tool is offered when the page lists files', pdf[0]?.tools?.some((tool) => tool.function.name === 'read_page_attachment'), JSON.stringify(pdf[0]?.tools?.map((tool) => tool.function.name)));
ok('the system prompt tells the model about the tool', JSON.stringify(pdf[0]?.messages[0]).includes('read_page_attachment with a URL'));
ok('a linked PDF is downloaded and its text reaches the model', pdf.length === 2 && toolResult(pdf).includes('PDF-DELTA'), toolResult(pdf).slice(0, 300));

const image = await ask('attachimg');
const imageTurn = image.at(-1)?.messages ?? [];
ok('a page image reaches the model as an image after the tool result', imageTurn.at(-2)?.role === 'tool' && imageTurn.at(-1)?.role === 'user' && JSON.stringify(imageTurn.at(-1)).includes('image_url'), JSON.stringify(imageTurn.slice(-2)).slice(0, 300));
ok('the tool message itself stays plain text', typeof imageTurn.at(-2)?.content === 'string' && !('images' in (imageTurn.at(-2) ?? {})));

const bad = await ask('attachbad');
ok('an address the page does not list is refused', toolResult(bad).includes('not in the page'), toolResult(bad).slice(0, 200));

const badSteps = await steps();
ok('a refused address is marked failed in the trail', badSteps.length === 1 && badSteps[0].failed, JSON.stringify(badSteps));

const gone = await ask('attachgone');
const goneSteps = await steps();
ok('a file that fails to download is marked failed in the trail', goneSteps.length === 1 && goneSteps[0].failed && goneSteps[0].text.startsWith('Không đọc được'), JSON.stringify(goneSteps));
ok('a download that fails tells the model to ask the user for the file', toolResult(gone).includes('could not download') && toolResult(gone).includes('drop it into the chat'), toolResult(gone).slice(0, 300));

const cross = await ask('attachcross');
ok('a file on another origin is refused instead of using an extension fallback', !toolResult(cross).includes('PDF-DELTA') && toolResult(cross).includes('another origin'), toolResult(cross).slice(0, 300));


await sw.evaluate(() => chrome.storage.local.get('providers').then(({ providers }) => chrome.storage.local.set({ providers: providers.map((provider) => ({ ...provider, defaultModel: 'attachpdf', models: ['attachpdf'] })) })));
await panel.click('#new-chat');
const beforeSkill = chats().length;
await panel.click('.preset:has-text("Tóm tắt")');
await panel.waitForFunction(() => document.querySelector('.message.assistant:last-of-type .reply-actions') && !document.body.classList.contains('busy'), null, { timeout: 20000 }).catch(() => {});
const skill = chats().slice(beforeSkill).map((entry) => entry.json);
ok('a preset skill can read a linked PDF too', skill[0]?.tools?.some((tool) => tool.function.name === 'read_page_attachment') && toolResult(skill).includes('PDF-DELTA'), toolResult(skill).slice(0, 200));
ok('a preset skill still gets no webhook or MCP tools', skill[0]?.tools?.length === 1, JSON.stringify(skill[0]?.tools?.map((tool) => tool.function.name)));

await context.close();
server.close();
