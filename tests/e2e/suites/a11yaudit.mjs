import { setup, ok, ext, showPane } from '../harness.mjs';
const { context, page, panel, server } = await setup();
const done = () => panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 20000 });
const ringContrast = (frame, selector) => frame.evaluate((query) => {
  const rgb = (color) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const paint = canvas.getContext('2d');
    paint.fillStyle = '#fff';
    paint.fillRect(0, 0, 1, 1);
    paint.fillStyle = color;
    paint.fillRect(0, 0, 1, 1);

    return [...paint.getImageData(0, 0, 1, 1).data].slice(0, 3);
  };
  const luminance = (channels) => {
    const [r, g, b] = channels.map((value) => {
      const unit = value / 255;

      return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
    });

    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const element = document.querySelector(query);
  const ring = luminance(rgb(getComputedStyle(element).outlineColor));
  const ground = luminance(rgb(getComputedStyle(document.body).backgroundColor));

  return Math.round(((Math.max(ring, ground) + 0.05) / (Math.min(ring, ground) + 0.05)) * 100) / 100;
}, selector);

await panel.focus('#prompt');
await page.keyboard.press('Shift+Tab');
const focused = await panel.evaluate(() => document.activeElement.matches(':focus-visible') && document.activeElement.id);
const ring = await ringContrast(panel, ':focus-visible');
ok('keyboard focus ring reaches 3:1 against the panel', ring >= 3, JSON.stringify({ focused, ring }));
await page.emulateMedia({ colorScheme: 'dark' });
const darkRing = await ringContrast(panel, ':focus-visible');
ok('focus ring reaches 3:1 in dark mode too', darkRing >= 3, String(darkRing));
await page.emulateMedia({ colorScheme: 'light' });

ok('thread does not re-announce every streamed frame', await panel.$eval('#thread', (e) => !e.hasAttribute('aria-live')));
await panel.fill('#prompt', 'Xin chào'); await panel.press('#prompt', 'Enter');
await done();
await panel.waitForFunction(() => document.getElementById('reply-status')?.textContent, null, { timeout: 2000 }).catch(() => {});
const announced = await panel.$eval('#reply-status', (e) => ({ role: e.getAttribute('role'), text: e.textContent })).catch(() => null);
ok('a status line announces the finished reply once', announced?.role === 'status' && announced.text.length > 0, JSON.stringify(announced));

const copy = await panel.evaluate(() => { const button = document.querySelector('.message.user .user-copy'); button.focus(); return document.activeElement === button; });
await panel.waitForTimeout(250);
ok('keyboard reaches the actions on a sent message', copy && await panel.locator('.message.user .user-copy').isVisible());

await panel.click('#toggle-history'); await panel.waitForSelector('.history-title');
const remove = await panel.$eval('.history-delete', (e) => ({ tag: e.tagName, nested: e.parentElement.closest('button') !== null, label: e.getAttribute('aria-label') ?? '', title: e.closest('.history-row')?.querySelector('.history-title')?.textContent ?? '' }));
ok('history delete is its own button, not nested in the row', remove.tag === 'BUTTON' && !remove.nested, JSON.stringify(remove));
ok('history delete names the conversation it removes', remove.title.length > 0 && remove.label.includes(remove.title), remove.label);
const rows = () => panel.$$eval('.history-title', (all) => all.length);
const before = await rows();
await panel.focus('.history-delete'); await page.keyboard.press('Enter');
await panel.waitForTimeout(300);
ok('Enter on the focused delete removes the conversation', (await rows()) === before - 1, JSON.stringify({ before, after: await rows() }));

const options = await context.newPage();
await options.goto(`chrome-extension://${ext}/options.html`);
await showPane(options, 'providers');
await options.click('.provider[data-id="ds"] [data-action="edit"]');
await options.fill('.provider[data-id="ds"] [data-field="baseUrl"]', 'localhost:11434/v1');
await options.click('.provider[data-id="ds"] [data-action="edit"]');
await showPane(options, 'general');
await options.click('.save');
await options.waitForTimeout(300);
const problem = await options.evaluate(() => {
  const input = document.querySelector('.provider[data-id="ds"] [data-field="baseUrl"]');
  const status = document.getElementById('status');

  return { pane: location.hash, focused: document.activeElement === input, invalid: input.getAttribute('aria-invalid'), status: status.textContent, danger: status.classList.contains('is-error') };
});
ok('an invalid base URL opens its field and focuses it', problem.pane === '#providers' && problem.focused && problem.invalid === 'true', JSON.stringify(problem));
ok('the save problem reads as an error, not a neutral status', problem.status.includes('DeepSeek') && problem.danger, JSON.stringify(problem));
await options.fill('.provider[data-id="ds"] [data-field="baseUrl"]', 'http://localhost:11434/v1');
ok('fixing the field clears its error mark', await options.$eval('.provider[data-id="ds"] [data-field="baseUrl"]', (e) => !e.hasAttribute('aria-invalid')));
await context.close(); server.close();
