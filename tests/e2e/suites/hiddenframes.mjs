import { setup, ok, panelUrl } from '../harness.mjs';

const { context, sw, page, server, port, chats } = await setup();
const openPanel = async (path) => {
  await page.goto(`http://127.0.0.1:${port}${path}`);
  await page.waitForTimeout(800);
  await page.evaluate((src) => { const f = document.createElement('iframe'); f.src = src; f.id = 'crest'; f.style.cssText = 'position:fixed;right:0;top:0;width:420px;height:100vh;border:0'; document.body.append(f); }, await panelUrl(sw));
  const panel = await (await page.waitForSelector('#crest')).contentFrame();
  await panel.waitForSelector('#prompt');

  return panel;
};
const askPage = async (panel) => {
  const before = chats().length;
  await panel.fill('#prompt', 'Tóm tắt bài này');
  await panel.press('#prompt', 'Enter');
  for (let wait = 0; chats().length === before && wait < 150; wait += 1) {
    await panel.waitForTimeout(100);
  }

  return JSON.stringify(chats().at(-1)?.json.messages ?? []);
};

const adPanel = await openPanel('/adpage');
const sent = await askPage(adPanel);
ok('the article body arrives even when hidden ad frames hold more text', sent.includes('ARTICLE-KEEP đoạn 11'), sent.slice(0, 400));
ok('script text of a hidden frame never reaches the model', !sent.includes('ADSCRIPT_NOISE'));

const shellPanel = await openPanel('/shell');
const framed = await askPage(shellPanel);
ok('a visible embedded app still wins over its thin shell', framed.includes('Giai đoạn P19'), framed.slice(0, 400));

await context.close();
server.close();
