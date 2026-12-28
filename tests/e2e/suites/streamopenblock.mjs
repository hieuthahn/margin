import * as esbuild from 'esbuild';
import { chromium, chromePath, srcDir } from '../paths.mjs';
import { ok } from '../harness.mjs';

const bundle = await esbuild.build({
  stdin: { contents: "export { createStreamRenderer, toggleCodeBlock } from './markdown.js';", resolveDir: srcDir },
  bundle: true, format: 'iife', globalName: 'margin', write: false, logLevel: 'error',
});
const browser = await chromium.launch({ executablePath: chromePath, headless: true });
const page = await browser.newPage({ reducedMotion: 'reduce' });
await page.evaluate(() => {
  globalThis.chrome = { i18n: { getMessage: (key) => key, getUILanguage: () => 'en' }, storage: { local: { get: async () => ({}) } }, runtime: {} };
});
await page.addScriptTag({ content: bundle.outputFiles[0].text });
await page.evaluate(() => {
  let queue = [];
  globalThis.requestAnimationFrame = (callback) => queue.push(callback);
  globalThis.cancelAnimationFrame = () => { queue = []; };
  globalThis.drawFrame = () => {
    const due = queue;
    queue = [];
    due.forEach((callback) => callback(performance.now()));
  };
  globalThis.start = () => {
    const root = document.createElement('div');
    document.body.append(root);

    return { root, renderer: globalThis.margin.createStreamRenderer(root) };
  };
  globalThis.shape = (root) => {
    const copy = root.cloneNode(true);
    copy.querySelectorAll('.is-collapsed code').forEach((code) => { code.replaceChildren(code.textContent); });
    copy.querySelectorAll('.diagram-skeleton').forEach((skeleton) => skeleton.removeAttribute('style'));
    copy.normalize();

    return copy.innerHTML;
  };
  globalThis.drawOnce = (raw) => {
    const once = globalThis.start();
    once.renderer.push(raw);
    globalThis.drawFrame();

    return once;
  };
  globalThis.streamAll = (text, step) => {
    const live = globalThis.start();
    const full = globalThis.start();
    const wrong = [];
    for (let at = 0; at < text.length; at += step) {
      full.root.querySelector('.stream-tail .is-collapsed')?.classList.remove('is-collapsed');
      for (const { renderer } of [live, full]) {
        renderer.push(text.slice(at, at + step));
      }
      globalThis.drawFrame();
      if (globalThis.shape(live.root) !== globalThis.shape(full.root)) {
        wrong.push(at);
      }
    }
    live.renderer.finish();
    full.renderer.finish();
    document.querySelectorAll('.diagram-skeleton').forEach((skeleton) => skeleton.removeAttribute('style'));
    const same = live.root.innerHTML === full.root.innerHTML;
    document.body.replaceChildren();

    return { wrong: wrong.slice(0, 5), same };
  };
});

const lines = (count, line = (i) => `const v${i} = \`a${i}\`; /* c */`) => Array.from({ length: count }, (_, i) => line(i)).join('\n');
const table = '| A | B |\n| --- | --- |\n| `a|b` | 2 |\n| `a\\|b` | **3** |\n';
const cases = {
  'a long block that closes': `Intro\n\n\`\`\`js\n${lines(45)}\n\`\`\`\n\nAfter.`,
  'a block right after a sentence': `Intro:\n\`\`\`js\n${lines(45)}\n\`\`\`\nafter`,
  'a block that never closes': `\`\`\`ts\n${lines(45)}`,
  'an unknown language and blank lines': `\`\`\`zzz\n${lines(20)}\n\n\n\n${lines(20)}\n\n\n\`\`\`\nend`,
  'CRLF line ends': `Intro\r\n\r\n\`\`\`js\r\n${lines(40).replaceAll('\n', '\r\n')}\r\n\`\`\`\r\nend`,
  'a carriage return late in the block': `\`\`\`js\n${lines(40)}\r\nx\r\n\`\`\`\r\nend`,
  'tildes holding a backtick fence': `~~~md\n${lines(36)}\n\`\`\`js\nx\n\n\`\`\`\ny\n~~~\nend`,
  'a longer closing fence': `\`\`\`js\n${lines(36)}\n\`\`\`\`\`\nend`,
  'a shorter fence inside': `\`\`\`\`md\n${lines(36)}\n\`\`\`js\nx\n\`\`\`\ny\n\`\`\`\`\nend`,
  'an indented fence': `  \`\`\`js\n${lines(36, (i) => `  const v${i} = 1;`)}\n  \`\`\`\nend`,
  'a fence in a list item': `- item\n  \`\`\`js\n${lines(36, (i) => `  const v${i} = 1;`)}\n\n  tail\n  \`\`\`\n- next\n  - nested\n`,
  'a mermaid block': `\`\`\`mermaid\nflowchart TD\n${lines(36, (i) => `  n${i} --> n${i + 1}`)}\n\`\`\`\nend`,
  'tables and reference links': `See [r]\n${table}\n\`\`\`js\n${lines(36)}\n\`\`\`\n\n${table}\n[r]: https://example.com\n`,
  'the suggestions marker inside the block': `\`\`\`js\n${lines(36)}\n[[suggestions]]\n- Ask one thing?\n`,
  'a rule-like line inside the block': `\`\`\`md\n${lines(36)}\n---\nname: x\n-----\nmore\n\`\`\`\nend`,
  'emoji split between pieces': `\`\`\`js\n${lines(36, (i) => `'😀👩‍👩‍👧${i}'`)}\n\`\`\`\nend`,
};
for (const [name, text] of Object.entries(cases)) {
  const results = [];
  for (const step of [1, 7, 64]) {
    results.push(await page.evaluate(({ text, step }) => globalThis.streamAll(text, step), { text, step }));
  }
  ok(`${name} draws the same on every frame and at the end`, results.every((result) => !result.wrong.length && result.same), results.some((result) => result.wrong.length || !result.same) ? JSON.stringify(results) : '');
}

const hostile = '</code></pre><img src=x onerror="globalThis.hacked=1"><script>globalThis.hacked=1</script><svg onload="globalThis.hacked=1">&lt;b&gt;<button class="suggestion">Go</button><style>*{display:none}</style>';
const attack = await page.evaluate(async ({ prefix, hostile }) => {
  const bad = [];
  for (let split = 0; split <= hostile.length; split += 1) {
    const { root, renderer } = globalThis.start();
    for (const piece of [prefix, hostile.slice(0, split), hostile.slice(split)]) {
      renderer.push(piece);
      globalThis.drawFrame();
      if (root.querySelector('img, script, svg:not(.code-copy svg), style, .suggestion, [onerror], [onload]')) {
        bad.push(split);
      }
    }
    if (!root.querySelector('pre code').textContent.endsWith(`${hostile}\n`)) {
      bad.push(`text ${split}`);
    }
    root.remove();
  }
  await new Promise((resolve) => setTimeout(resolve, 50));

  return { bad: bad.slice(0, 5), hacked: globalThis.hacked ?? null };
}, { prefix: `\`\`\`html\n${lines(40)}\n`, hostile });
ok('hostile text in an open block stays text wherever it is split', !attack.bad.length && attack.hacked === null, JSON.stringify(attack));

const measure = (text) => page.evaluate((text) => {
  let parsed = 0;
  const parse = DOMParser.prototype.parseFromString;
  DOMParser.prototype.parseFromString = function (html, ...rest) {
    parsed += String(html).length;

    return parse.call(this, html, ...rest);
  };
  const { root, renderer } = globalThis.start();
  renderer.push(text.slice(0, 4000));
  for (let frame = 0; frame < 200; frame += 1) {
    globalThis.drawFrame();
  }
  parsed = 0;
  for (let at = 4000; at < text.length; at += 40) {
    renderer.push(text.slice(at, at + 40));
    globalThis.drawFrame();
  }
  for (let frame = 0; frame < 200; frame += 1) {
    globalThis.drawFrame();
  }
  DOMParser.prototype.parseFromString = parse;
  const label = root.querySelector('.code-expand').dataset.lines;
  const fadingText = Math.max(0, ...[...root.querySelectorAll('.stream-fade')].map((span) => span.textContent.length));
  root.remove();

  return { parsed, label, fadingText };
}, text);
const longCode = `\`\`\`js\n${lines(300)}`;
const work = await measure(longCode);
ok('an open long block parses no HTML for the lines it gains', work.parsed === 0, JSON.stringify(work));
await page.emulateMedia({ reducedMotion: 'no-preference' });
const fading = await measure(longCode);
ok('the same holds while new words fade in', fading.parsed === 0 && fading.label === '300', JSON.stringify(fading));
ok('no fading layer grows with the block', fading.fadingText < 1000, JSON.stringify(fading));
await page.emulateMedia({ reducedMotion: 'reduce' });
ok('its button still counts every line', work.label === '300', work.label);

const expanded = await page.evaluate((text) => {
  const { root, renderer } = globalThis.start();
  renderer.push(text);
  globalThis.drawFrame();
  renderer.push('\nlet a = 1;');
  globalThis.drawFrame();
  globalThis.margin.toggleCodeBlock(root.querySelector('.code-expand'));
  renderer.push('\nlet b = 2;');
  globalThis.drawFrame();
  const whole = globalThis.drawOnce(`${text}\nlet a = 1;\nlet b = 2;`);

  return globalThis.shape(root) === globalThis.shape(whole.root) && root.querySelectorAll('.hljs-keyword').length === whole.root.querySelectorAll('.hljs-keyword').length;
}, `\`\`\`js\n${lines(40)}`);
ok('expanding the block midway gives it a full, highlighted render', expanded);

await browser.close();
