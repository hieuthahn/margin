import { mkdir } from 'node:fs/promises';
import { setup } from './harness.mjs';
import { conv, openHistory, seed } from './history-seed.mjs';
import { buildExtension, prepareAllSites } from './prepare.mjs';
import { hugeHistory, worstHistory, worstSkills } from './worst-data.mjs';

const outDir = process.argv[2] ?? new URL('./out/worst/', import.meta.url).pathname;
const only = process.argv.slice(3);
const widths = [210, 320, 420, 600];
const schemes = ['light', 'dark'];

/**
 * Put the panel in one state through storage only, as a user's data would.
 */
const states = {
  'history-worst': async ({ sw, panel }) => { await seed(sw, worstHistory()); await openHistory(panel); },
  'history-empty': async ({ sw, panel }) => { await seed(sw, []); await openHistory(panel); },
  'history-one': async ({ sw, panel }) => { await seed(sw, [conv({ title: 'Một cuộc trò chuyện' })]); await openHistory(panel); },
  'history-huge': async ({ sw, panel }) => { await seed(sw, hugeHistory()); await openHistory(panel); },
  'chat-worst': async ({ sw, panel }) => {
    const [first] = worstHistory();
    await seed(sw, [first]);
    await openHistory(panel);
    await panel.click(`.history-row[data-id="${first.id}"] .history-item`);
    await panel.waitForSelector('.message.assistant');
  },
  'skills-worst': async ({ panel }) => {
    await panel.waitForSelector('.preset-group[data-group="mine"]');
    await panel.click('.preset-group[data-group="mine"]');
  },
  'slash-worst': async ({ panel }) => { await panel.click('#prompt'); await panel.press('#prompt', '/'); await panel.waitForSelector('#slash-menu:not([hidden])'); },
  'error-repeat': async ({ panel, sw }) => {
    await sw.evaluate(() => chrome.storage.local.get('providers').then(({ providers }) => chrome.storage.local.set({ providers: providers.map((provider) => ({ ...provider, defaultModel: 'busy' })) })));
    for (const text of ['Tóm tắt trang này', 'Tóm tắt trang này']) {
      await panel.fill('#prompt', text);
      await panel.press('#prompt', 'Enter');
      await panel.waitForSelector('.message.error');
      await panel.waitForTimeout(600);
    }
  },
};

buildExtension();
await prepareAllSites();
await mkdir(outDir, { recursive: true });
const skills = worstSkills();
for (const [name, enter] of Object.entries(states).filter(([key]) => !only.length || only.includes(key))) {
  for (const scheme of schemes) {
    const env = await setup({ storage: { barExpanded: true, role: ['developer'], skills, skillPins: Object.fromEntries(skills.map((skill) => [skill.id, false])) } });
    await env.page.emulateMedia({ colorScheme: scheme });
    await enter(env);
    for (const width of widths) {
      await env.page.evaluate((w) => { document.querySelector('#crest').style.width = `${w}px`; }, width);
      await env.page.waitForTimeout(250);
      const overflow = await env.panel.evaluate(() => [...document.querySelectorAll('body *')].filter((el) => el.offsetParent && el.getBoundingClientRect().right > innerWidth + 1).slice(0, 6).map((el) => `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}#${el.id}`));
      if (overflow.length) {
        console.log('OVERFLOW', name, scheme, width, overflow.join(' '));
      }
      await env.page.screenshot({ path: `${outDir}/${name}-${scheme}-${width}.png`, clip: { x: 900 - width, y: 0, width, height: 900 } });
    }
    await env.context.close();
    env.server.close();
  }
}
console.log('shots in', outDir);
