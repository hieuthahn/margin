import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { homedir } from 'node:os';
import { webkit } from 'playwright-core';
import { chromium, chromePath } from '../e2e/paths.mjs';
import { serve } from './server.mjs';

const server = serve();
let chrome, safari, base;
before(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}/margin/`;
  chrome = await chromium.launch({ executablePath: chromePath });
  const localWebkit = `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh`;
  safari = await webkit.launch({
    executablePath: process.env.MARGIN_WEBKIT || (existsSync(localWebkit) ? localWebkit : undefined),
  });
});
after(async () => {
  server.close();
  await Promise.all([chrome?.close(), safari?.close()]);
});

async function open(t, browser, lang, colorScheme, width) {
  const page = await browser.newPage({
    viewport: { width, height: 900 },
    colorScheme,
    reducedMotion: 'reduce',
  });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (req) => {
    if (/fonts\.(googleapis|gstatic)/.test(req.url())) errors.push(req.url());
  });
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  const response = await page.goto(base + lang + '.html');
  assert.equal(response.status(), 200);
  return page;
}

async function fits(page) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
}

async function press(buttons, index) {
  await buttons.nth(index).click();
  assert.equal(await buttons.nth(index).getAttribute('aria-pressed'), 'true');
}

const backgrounds = { light: 'rgb(249, 248, 243)', dark: 'rgb(24, 24, 34)' };
const answers = {
  vi: ['No Asterisks!', 'Lenovo ThinkPlus', 'Cuộc họp xem xét', 'Hi Erik', 'Cần sửa trước khi merge'],
  en: ['No Asterisks!', 'JBL Vibe Beam', 'AIVS v1.0 draft', 'scheduling poll', 'Approve with changes'],
};
for (const lang of ['vi', 'en'])
  for (const theme of ['light', 'dark']) {
    for (const width of [1440, 390])
      test(`${lang} ${theme} ${width} landing page`, async (t) => {
        const page = await open(t, chrome, lang, theme, width);
        const find = (selector) => page.locator(selector);
        const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
        assert.equal(await background(), backgrounds[theme]);
        await fits(page);
        const checkCopy = async () => {
          const text = await find('body').textContent();
          assert.doesNotMatch(text, lang === 'vi' ? /phí ship|phí vận chuyển|shipping/i : /shopee/i);
          assert.doesNotMatch(text.replaceAll('Subject: Re: AIVS \u2014 scheduling poll', ''), /\u2014/);
        };
        await checkCopy();
        for (const text of await find('p.intro').allTextContents()) {
          if (!/[.!?]\s+\S/.test(text)) assert.ok(!text.trim().endsWith('.'));
        }
        const shots = () => find('.screen img').evaluateAll((images) => images.map((img) => img.src));
        const original = await shots();
        const other = theme === 'light' ? 'dark' : 'light';
        await page.evaluate((value) => (document.documentElement.dataset.theme = value), other);
        assert.equal(await background(), backgrounds[other]);
        assert.deepEqual(
          (await shots()).map((url, i) => url !== original[i]),
          [true, true, true, true, true],
        );
        await page.evaluate(() => delete document.documentElement.dataset.theme);
        await page.evaluate(() => Promise.all([...document.images].map((img) => img.decode())));
        const tabs = find('.choices button');
        assert.equal(await tabs.count(), 5);
        for (let i = 0; i < 5; i++) {
          await press(tabs, i);
          const reveal = find('.reveal button');
          assert.equal(await reveal.getAttribute('aria-expanded'), 'false');
          await reveal.click();
          assert.equal(await reveal.getAttribute('aria-expanded'), 'true');
          assert.ok(await find('.summary').isVisible());
          const provider = 'ChatGPT';
          assert.ok((await find('.summary .byline').textContent()).includes(provider));
          if (!i) assert.equal(await find('.chart img:visible').count(), 1);
          await checkCopy();
          await fits(page);
          await find('.expand button').click();
          assert.ok((await find('dialog[open] #readerHeading').textContent()).includes(provider));
          await fits(page);
          await page.keyboard.press('Escape');
          await reveal.click();
        }
        const roles = find('.roles button');
        assert.ok((await roles.count()) > 1);
        for (let i = 0; i < (await roles.count()); i++) {
          await press(roles, i);
          const commands = find('.set:visible button');
          assert.ok(await commands.count());
          for (let j = 0; j < (await commands.count()); j++) {
            await press(commands, j);
            assert.ok((await commands.nth(j).textContent()).includes(await find('#slash').textContent()));
          }
        }
        const sources = find('.sources button');
        const assembled = () => find('.assembled').textContent();
        const empty = await assembled();
        for (let i = 0; i < 3; i++) {
          const previous = await assembled();
          await press(sources, i);
          assert.notEqual(await assembled(), previous);
        }
        for (const button of await sources.all()) await button.click();
        assert.equal(await assembled(), empty);
        const labels = new Set();
        for (let i = 0; i < 5; i++) {
          await press(find('.tune-tabs button'), i);
          const alt = await find('.tune-shot img:visible').getAttribute('alt');
          assert.ok(alt);
          assert.equal(alt, await find('.tune-copy .on').getAttribute('data-alt'));
          labels.add(alt);
        }
        assert.equal(labels.size, 5);
        const target = lang === 'vi' ? 'en' : 'vi';
        assert.equal(await find('a.language').getAttribute('href'), target + '.html');
        await page.goto(new URL(await find('a.language').getAttribute('href'), page.url()).href);
        assert.equal(await find('html').getAttribute('lang'), target);
      });
    test(`${lang} ${theme} WebKit tour and chapter transcripts`, async (t) => {
      const page = await open(t, safari, lang, theme, 1440);
      await page.locator('#poster button').click();
      const video = page.locator('#film video');
      await page.waitForFunction(() => document.querySelector('video').currentTime > 0);
      assert.ok((await video.getAttribute('src')).endsWith(`media/tour-${lang}-${theme}.mp4`));
      for (const i of [1, 2, 3, 4, 0]) {
        await press(page.locator('.chapters button'), i);
        await page.waitForFunction((start) => {
          const v = document.querySelector('video');
          return (
            !v.error && !v.seeking && v.readyState >= 2 && v.currentTime >= start && v.currentTime < start + 3
          );
        }, i * 16);
        await page.locator('.reading summary').click();
        assert.ok((await page.locator('.reading[open] .transcript').innerText()).includes(answers[lang][i]));
        await fits(page);
      }
      const fill = (selector) => page.locator(selector).first().evaluate((el) => getComputedStyle(el).backgroundColor);
      assert.match(await page.locator('.reading[open] .transcript .stamp').first().innerText(), /^\d\d:\d\d$/);
      const chip = await fill('.reading[open] .transcript .stamp');
      assert.ok(![await fill('.reading[open] .transcript'), 'rgba(0, 0, 0, 0)'].includes(chip), chip);
    });
  }

test('broken hero image disables reveal until another example is selected', async (t) => {
  const page = await open(t, chrome, 'vi', 'dark', 390);
  await page.route(
    await page
      .locator('.screen img')
      .first()
      .evaluate((img) => img.src),
    (route) => route.abort(),
  );
  await page.reload();
  assert.ok(await page.locator('.missing').isVisible());
  assert.ok(await page.locator('.reveal button').isDisabled());
  await press(page.locator('.choices button'), 1);
  assert.ok(await page.locator('.reveal button').isEnabled());
  assert.equal(await page.locator('.reveal button').getAttribute('aria-expanded'), 'false');
});

test('English headline keeps the approved three lines on desktop', async (t) => {
  const page = await open(t, chrome, 'en', 'light', 1440);
  await page.evaluate(() => document.fonts.ready);
  const lines = await page
    .locator('h1')
    .evaluate((heading) =>
      Math.round(heading.offsetHeight / parseFloat(getComputedStyle(heading).lineHeight)),
    );
  assert.equal(lines, 3);
});

for (const lang of ['vi', 'en']) {
  test(`${lang} live system changes and all open answers fit a phone`, async (t) => {
    const page = await open(t, chrome, lang, 'light', 390);
    const youtube = page.locator('.screen img').first();
    const light = await youtube.getAttribute('src');
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(
      (src) => document.querySelector('.screen img').getAttribute('src') !== src,
      light,
    );
    assert.equal(
      await page.evaluate(() => getComputedStyle(document.body).backgroundColor),
      backgrounds.dark,
    );
    await page.locator('.reveal button').click();
    await page.locator('.reading summary').click();
    const closed = page.locator('.faq details:not([open]) summary');
    const count = await closed.count();
    for (let i = 0; i < count; i++) await closed.first().click();
    assert.equal(await page.locator('details:not([open])').count(), 0);
    await fits(page);
    await page.locator('.expand button').click();
    await fits(page);
    await page.keyboard.press('Escape');
    await page.locator('.focusSide button').click();
    assert.equal(await page.locator('.focusSide button').getAttribute('aria-pressed'), 'true');
    await fits(page);
  });
}

test('Vietnamese meeting uses the short hero label and full chapter label', async (t) => {
  const page = await open(t, chrome, 'vi', 'light', 390);
  for (const [selector, label] of [
    ['.choices', 'Họp'],
    ['.chapters', 'Cuộc họp'],
    ['.recordings', 'Cuộc họp'],
  ]) {
    assert.equal((await page.locator(`${selector} button`).nth(2).textContent()).trim(), label);
  }
});

test('published copy includes no editor URLs or forbidden terms, even in hidden examples', () => {
  for (const lang of ['vi', 'en']) {
    const root = new URL('../../site/', import.meta.url);
    const demos = readdirSync(new URL(`content/${lang}/`, root));
    assert.equal(demos.length, 5);
    for (const path of [
      `dist/${lang}.html`,
      `content/${lang}.json`,
      ...demos.map((name) => `content/${lang}/${name}`),
    ]) {
      const text = readFileSync(new URL(path, root), 'utf8');
      assert.doesNotMatch(text, /localhost:4400|data-doop-|doop-use|fonts\.(googleapis|gstatic)/);
      assert.doesNotMatch(text, lang === 'vi' ? /phí ship|phí vận chuyển|shipping/i : /shopee/i);
      assert.doesNotMatch(text.replaceAll('Subject: Re: AIVS \u2014 scheduling poll', ''), /\u2014/);
    }
  }
});
