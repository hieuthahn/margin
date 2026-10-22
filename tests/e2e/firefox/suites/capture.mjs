import { log, ok, setup } from '../harness.mjs';

const lastChat = () => JSON.stringify(log.filter((entry) => entry.url.endsWith('/chat/completions')).at(-1)?.json ?? {});
const ask = async (panel, text) => {
  await panel.click('#new-chat');
  await panel.click('#prompt');
  await panel.type(text);
  await panel.press('Enter');
  await panel.waitFor(() => !document.body.classList.contains('busy') && document.querySelector('.message.assistant .reply-actions'), [], 30000);
};

const h = await setup();
try {
  let panel = await h.openOverlay();
  await panel.click('.preset[data-preset="design"]');
  await panel.waitFor(() => !document.body.classList.contains('busy') && document.querySelector('.message.assistant'), [], 30000);
  const design = lastChat();
  ok('the design skill sends a screenshot of the page taken through the relay', /image\/jpeg;base64,/.test(design), design.slice(0, 160));
  ok('the design skill sends the page\'s design signals', design.includes('CSS variables') || design.includes('sampledElements'), design.slice(0, 160));
  ok('the overlay comes back after the screenshot', (await h.overlayState()).open && !(await h.page.evaluate(() => document.querySelector('margin-sidebar').hasAttribute('data-capture'))));

  await h.send('browsingContext.navigate', { context: h.page.context, url: `${h.mockBase}/shell`, wait: 'complete' });
  panel = await h.panelFrame();
  ok('an open overlay follows the tab to its next page', (await h.overlayState()).open);
  await ask(panel, 'Tóm tắt');
  const framed = lastChat();
  ok('reading a page prefers its largest embedded frame, read in every frame through the relay', framed.includes('Giai đoạn P19'), framed.slice(0, 200));
} finally {
  await h.close();
}
