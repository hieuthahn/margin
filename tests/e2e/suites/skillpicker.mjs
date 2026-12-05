import { setup, ok, runSkill, showAllSkills } from '../harness.mjs';

const { context, sw, page, panel, server, chats } = await setup({ storage: { barExpanded: true, role: ['developer'] } });
const frame = await page.$('#crest');
const opener = '.preset-open';
const tray = '.preset-tray:not(.is-leaving)';
const openPicker = async () => {
  await panel.click(opener);
  await panel.waitForSelector(`${tray} .preset-search`, { timeout: 3000 }).catch(() => {});
};
const closed = () => panel.waitForFunction(() => !document.querySelector('.preset-tray'), null, { timeout: 3000 }).then(() => true, () => false);
const row = () => panel.evaluate(() => ({
  chips: [...document.querySelectorAll('#presets .preset')].map((chip) => chip.dataset.preset),
  opener: document.querySelector('.preset-open')?.textContent.trim() ?? '',
  oldControls: document.querySelectorAll('.preset-group, .preset-pin, .preset-count').length,
}));

await panel.waitForSelector(opener);
const start = await row();
ok('a plain page shows one skill and the picker opener', start.chips.join() === 'summary' && start.opener === 'Gõ / để chọn kỹ năng', JSON.stringify(start));
ok('the field toggles and pins are gone', start.oldControls === 0, JSON.stringify(start));
ok('the opener and the skill sit on one row at the same height', await panel.evaluate(() => {
  const chip = document.querySelector('#presets .preset').getBoundingClientRect();
  const open = document.querySelector('.preset-open').getBoundingClientRect();
  return Math.abs(chip.top - open.top) < 1 && Math.abs(chip.height - open.height) < 1;
}));
ok('the opener says it opens a dialog', (await panel.getAttribute(opener, 'aria-haspopup')) === 'dialog' &&(await panel.getAttribute(opener, 'aria-expanded')) === 'false');

await openPicker();
const opened = await panel.evaluate(() => {
  const open = document.querySelector('.preset-open').getBoundingClientRect();
  const box = document.querySelector('.preset-tray').getBoundingClientRect();
  return {
    expanded: document.querySelector('.preset-open').getAttribute('aria-expanded'),
    focused: document.activeElement?.classList.contains('preset-search'),
    above: box.bottom <= open.top && box.top >= 0,
    inside: box.left >= 0 && box.right <= document.documentElement.clientWidth,
    headings: document.querySelectorAll('.preset-tray .preset-tray-heading').length,
    rows: [...document.querySelectorAll('.preset-tray .preset-run')].map((run) => run.dataset.preset).join(),
    more: document.querySelector('.preset-tray .preset-more')?.textContent ?? '',
    slashShown: getComputedStyle(document.querySelector('.preset-tray .preset-slash')).display !== 'none',
  };
});
ok('clicking the opener shows the list above it and focuses the search', opened.expanded === 'true' && opened.focused && opened.above && opened.inside, JSON.stringify(opened));
ok('the list opens short with the pinned skills not already on the row and a way to see all', opened.headings === 0 && opened.rows === 'requirements,design,tasks' && opened.more === 'Xem tất cả 7', JSON.stringify(opened));
ok('rows hide their slash command until focused', !opened.slashShown, JSON.stringify(opened));
await panel.waitForTimeout(250);
await frame.screenshot({ path: 'skillpicker-short.png' });
await page.emulateMedia({ colorScheme: 'dark' });
await panel.waitForTimeout(150);
await frame.screenshot({ path: 'skillpicker-short-dark.png' });
await page.emulateMedia({ colorScheme: 'light' });

await panel.fill('.preset-search', 'doc loi');
const found = await panel.$$eval('.preset-tray .preset-run', (runs) => runs.map((run) => run.dataset.preset));
ok('search ignores Vietnamese marks', found.join() === 'debug', found.join());
await sw.evaluate(() => chrome.storage.local.set({ skills: [{ id: 'own-kana', label: 'がく', slash: 'study', instruction: 'Do it.', needs: 'page', profile: 'chat', enabled: true, source: 'user' }] }));
await panel.fill('.preset-search', 'かく');
await panel.waitForFunction(() => document.querySelector('.preset-tray .preset-run[data-preset="own-kana"]'), null, { timeout: 3000 }).catch(() => {});
ok('search ignores combining marks outside Latin, such as kana voicing', await panel.$('.preset-tray .preset-run[data-preset="own-kana"]') !== null);
await sw.evaluate(() => chrome.storage.local.remove('skills'));
await panel.waitForFunction(() => !document.querySelector('.preset-tray .preset-run[data-preset="own-kana"]'), null, { timeout: 3000 }).catch(() => {});
await panel.fill('.preset-search', 'zzz');
const empty = await panel.evaluate(() => ({ rows: document.querySelectorAll('.preset-tray .preset-run').length, text: document.querySelector('.preset-tray .preset-empty')?.textContent ?? '', headings: document.querySelectorAll('.preset-tray .preset-tray-heading').length }));
ok('a search with no hits says so and drops the headings', empty.rows === 0 && empty.text === 'Không có kỹ năng nào khớp' && empty.headings === 0, JSON.stringify(empty));
await frame.screenshot({ path: 'skillpicker-empty.png' });
await panel.fill('.preset-search', '');

await panel.press('.preset-search', 'ArrowDown');
ok('ArrowDown from the search moves to the first skill', await panel.evaluate(() => document.activeElement === document.querySelector('.preset-tray .preset-run')));
ok('a focused row shows its slash command', await panel.evaluate(() => getComputedStyle(document.activeElement.querySelector('.preset-slash')).display !== 'none' && document.activeElement.querySelector('.preset-slash').textContent === '/requirements'));
await page.keyboard.press('ArrowUp');
ok('ArrowUp from the first skill wraps to the show-all row', await panel.evaluate(() => document.activeElement?.classList.contains('preset-more')));
await page.keyboard.press('Enter');
await panel.waitForSelector('.preset-tray .preset-tray-heading', { timeout: 3000 }).catch(() => {});
const all = await panel.evaluate(() => ({
  headings: [...document.querySelectorAll('.preset-tray .preset-tray-heading')].map((heading) => heading.textContent).join(),
  rows: document.querySelectorAll('.preset-tray .preset-run').length,
  more: document.querySelectorAll('.preset-tray .preset-more').length,
  focused: document.activeElement === document.querySelector('.preset-tray .preset-run'),
}));
ok('show all lists the picked field first, then the pinned skills of other fields', all.headings === 'Lập trình,Đọc hiểu,Phân tích,Thiết kế' && all.rows === 7 && all.more === 0, JSON.stringify(all));
ok('show all moves focus to the first skill', all.focused, JSON.stringify(all));
await page.keyboard.press('Escape');
ok('Escape closes the list and returns focus to the opener', await closed() && await panel.evaluate(() => document.activeElement?.classList.contains('preset-open')));

await openPicker();
await panel.fill('.preset-search', 'review');
await panel.press('.preset-search', 'Enter');
await panel.waitForFunction(() => document.querySelectorAll('.message.assistant .reply-actions').length === 1, null, { timeout: 15000 });
const reviewSent = JSON.stringify(chats().at(-1)?.json.messages.at(-1).content ?? '');
ok('Enter in the search runs the first hit and closes the list', await closed() && reviewSent.includes('pull request'), reviewSent.slice(0, 300));
await panel.click('#new-chat');

await openPicker();
const reopened = await panel.$$eval('.preset-tray .preset-run', (runs) => runs.map((run) => run.dataset.preset).join());
ok('reopening starts short again with the last used skill first', reopened === 'review,requirements,design,tasks' && await panel.$('.preset-tray .preset-more') !== null, reopened);
ok('the last used skill is kept', (await sw.evaluate(() => chrome.storage.local.get('skillRecent'))).skillRecent?.[0] === 'review');
await panel.evaluate(() => { document.querySelector('.preset-tray').dataset.mark = '1'; });
await panel.fill('.preset-search', 'de');
await panel.evaluate(() => window.dispatchEvent(new Event('focus')));
await panel.waitForTimeout(400);
ok('a panel refresh keeps the open list and its search', await panel.evaluate(() => document.querySelector('.preset-tray')?.dataset.mark === '1' && document.querySelector('.preset-search').value === 'de'));
await panel.click('#prompt');
ok('a click outside closes the list', await closed());

await openPicker();
await panel.fill('.preset-search', '/review');
ok('a search pasted with its slash still finds the skill', (await panel.$$eval('.preset-tray .preset-run', (runs) => runs.map((run) => run.dataset.preset))).join() === 'review');
const chatsBeforeIme = chats().length;
await panel.$eval('.preset-search', (input) => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })));
await panel.waitForTimeout(400);
ok('Enter that ends an IME composition does not run a skill', chats().length === chatsBeforeIme && await panel.$('.preset-tray:not(.is-leaving)') !== null);
await panel.fill('.preset-search', '');
await sw.evaluate(() => chrome.storage.local.set({ skills: [{ id: 'review', source: 'builtin', enabled: true, slash: 'xemxet' }] }));
await panel.waitForFunction(() => [...document.querySelectorAll('.preset-tray .preset-slash')].some((slash) => slash.textContent === '/xemxet'), null, { timeout: 5000 }).catch(() => {});
ok('an open list picks up a changed slash command', await panel.$$eval('.preset-tray .preset-slash', (slashes) => slashes.some((slash) => slash.textContent === '/xemxet')));
await sw.evaluate(() => chrome.storage.local.remove('skills'));
await panel.press('.preset-search', 'ArrowUp');
await page.keyboard.press('Tab');
ok('tabbing out of the list closes it', await closed());

await sw.evaluate(() => chrome.storage.local.set({ skillRecent: ['meeting', 'review'] }));
await panel.waitForTimeout(200);
await panel.fill('#prompt', '/explain');
await panel.locator('#prompt').dispatchEvent('input');
await panel.waitForSelector('#slash-menu:not([hidden]) .dd-opt', { timeout: 3000 }).catch(() => {});
await panel.press('#prompt', 'Enter');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.querySelectorAll('.message.assistant .reply-actions').length === 1, null, { timeout: 15000 }).catch(() => {});
const recentAfterSlash = (await sw.evaluate(() => chrome.storage.local.get('skillRecent'))).skillRecent ?? [];
ok('a skill run by slash command counts as recent and keeps what another panel saved', recentAfterSlash.join() === 'explain,meeting,review', recentAfterSlash.join());
await panel.click('#new-chat');

await sw.evaluate(() => chrome.storage.local.set({ skillPins: { summary: false, requirements: false } }));
await panel.waitForFunction(() => document.querySelector('#presets .preset')?.dataset.preset === 'design', null, { timeout: 5000 }).catch(() => {});
ok('saved pins still pick the skill on the row', (await row()).chips.join() === 'design', JSON.stringify(await row()));

await sw.evaluate(() => chrome.storage.local.set({ role: ['general', 'developer', 'analyst', 'designer', 'freelancer'] }));
await frame.evaluate((element) => { element.style.width = '300px'; });
await panel.waitForFunction(() => innerWidth <= 300, null, { timeout: 5000 }).catch(() => {});
await showAllSkills(panel);
const narrow = await panel.evaluate(() => {
  const box = document.querySelector('.preset-tray').getBoundingClientRect();
  const width = document.documentElement.clientWidth;
  const runs = [...document.querySelectorAll('.preset-tray .preset-run')];
  return {
    headings: [...document.querySelectorAll('.preset-tray .preset-tray-heading')].map((heading) => heading.textContent).join(),
    inside: box.left >= 0 && box.right <= width && box.top >= 0,
    rowsInside: runs.every((run) => run.getBoundingClientRect().right <= box.right && run.scrollWidth <= run.clientWidth + 1),
    scrolls: document.querySelector('.preset-tray').scrollHeight > document.querySelector('.preset-tray').clientHeight,
    row: (() => { const chip = document.querySelector('#presets .preset').getBoundingClientRect(); const open = document.querySelector('.preset-open').getBoundingClientRect(); return Math.abs(chip.top - open.top) < 1 && open.right <= width; })(),
  };
});
ok('every field shows its heading in role order', narrow.headings === 'Đọc hiểu,Lập trình,Phân tích,Thiết kế,Làm tự do', narrow.headings);
ok('at 300px the list stays inside the panel and long labels fit their rows', narrow.inside && narrow.rowsInside, JSON.stringify(narrow));
ok('at 300px the row stays on one line', narrow.row, JSON.stringify(narrow));
await panel.waitForTimeout(250);
await frame.screenshot({ path: 'skillpicker-open.png' });
await page.emulateMedia({ colorScheme: 'dark' });
await panel.waitForTimeout(150);
await frame.screenshot({ path: 'skillpicker-open-dark.png' });
await page.emulateMedia({ colorScheme: 'light' });
await page.keyboard.press('Escape');
await closed();
await frame.evaluate((element) => { element.style.width = '420px'; });

await sw.evaluate(async () => { const { providers } = await chrome.storage.local.get('providers'); await chrome.storage.local.set({ providers: providers.map((p) => ({ ...p, defaultModel: 'slow' })) }); });
await panel.waitForTimeout(300);
const chatsBefore = chats().length;
await runSkill(panel, 'redflags');
for (let wait = 0; chats().length === chatsBefore && wait < 50; wait++) await panel.waitForTimeout(100);
const flagsSent = JSON.stringify(chats().at(-1)?.json.messages.at(-1).content ?? '');
ok('a skill runs from the list', flagsSent.includes('Screen this client brief'), flagsSent.slice(-400));
await openPicker();
const busy = await panel.evaluate(() => ({ chip: document.querySelector('#presets .preset').disabled, runs: [...document.querySelectorAll('.preset-tray .preset-run')].every((run) => run.disabled) }));
ok('while a reply streams the skills are disabled', busy.chip && busy.runs, JSON.stringify(busy));
await panel.press('.preset-search', 'ArrowDown');
ok('while busy ArrowDown skips the disabled skills', await panel.evaluate(() => document.activeElement?.classList.contains('preset-more')));
await frame.screenshot({ path: 'skillpicker-busy.png' });
await page.emulateMedia({ colorScheme: 'dark' });
await panel.waitForTimeout(150);
await frame.screenshot({ path: 'skillpicker-busy-dark.png' });
await page.emulateMedia({ colorScheme: 'light' });
await page.keyboard.press('Escape');
await panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 15000 }).catch(() => {});

await page.emulateMedia({ reducedMotion: 'reduce' });
await panel.click(opener);
const calm = await panel.$eval('.preset-tray', (box) => box.getAnimations().flatMap((animation) => animation.effect.getKeyframes()).filter((frameStep) => frameStep.transform).length);
ok('reduced motion opens the list with a fade only', calm === 0, String(calm));
await page.keyboard.press('Escape');
await closed();

const builtins = ['summary', 'requirements', 'design', 'tasks', 'explain', 'factcheck', 'review', 'debug', 'cheatsheet', 'stories', 'meeting', 'competitors', 'uxaudit', 'copy', 'a11y', 'estimate', 'reply', 'redflags'];
await sw.evaluate((ids) => chrome.storage.local.set({ skills: ids.map((id) => ({ id, source: 'builtin', enabled: false })) }), builtins);
await panel.waitForFunction(() => document.getElementById('presets').hidden, null, { timeout: 5000 }).catch(() => {});
ok('with every skill off the row hides', await panel.$eval('#presets', (nav) => nav.hidden));
await context.close(); server.close();
