import { setup, ok, ext, showPane } from '../harness.mjs';
const { context, sw, page, panel, server, chats } = await setup();
await sw.evaluate(() => chrome.storage.local.set({
  providerChain: [{ id: 'chatgpt', enabled: true }, { id: 'claude', enabled: true }, { id: 'ds', enabled: true }],
  cliModels: { chatgpt: [{ id: 'gpt-6-luna', displayName: 'GPT-6 Luna', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'medium' }, { id: 'gpt-x', displayName: 'GPT X', efforts: ['low', 'high', 'max'], defaultEffort: 'high' }], claude: [{ id: 'sonnet', displayName: 'Sonnet', efforts: ['low', 'medium', 'high', 'xhigh'] }], fetchedAt: Date.now() },
  modelVersions: { 'claude:sonnet': 'claude-sonnet-5-5' },
}));
const opt = await context.newPage();
opt.on('dialog', (d) => d.accept());
await opt.goto(`chrome-extension://${ext}/options.html#tasks`);
await opt.waitForSelector('.task');
const read = () => sw.evaluate(() => chrome.storage.local.get(null));
const card = (id) => opt.locator(`.task[data-task="${id}"]`);
const save = async () => { await opt.click('.save'); await opt.waitForFunction(() => document.querySelector('#status').textContent === 'Đã lưu.'); };

ok('four built-in task cards', (await opt.locator('.task').count()) === 4);
ok('fetched time shown', (await opt.textContent('#models-status')).startsWith('Danh sách model cập nhật lúc'), await opt.textContent('#models-status'));
const luna = card('summary').locator('input[type=range][data-provider=chatgpt]');
ok('slider steps follow model efforts', (await luna.getAttribute('max')) === '4');
await card('summary').locator('input[type=range][data-provider=claude]').fill('2');
ok('slider label updates', (await card('summary').locator('.route:has([data-provider=claude]) output').textContent()) === 'High');
await card('summary').locator('.dd[data-provider=claude]').click();
const sonnetHint = await opt.locator('.dd-pop:popover-open .dd-opt').first().textContent();
ok('model option shows collected version', sonnetHint.includes('claude-sonnet-5-5'), sonnetHint);
await opt.keyboard.press('Escape');

await card('requirements').locator('input[type=range][data-provider=chatgpt]').fill('3');
await card('requirements').locator('.dd[data-provider=chatgpt]').click();
await opt.click('.dd-pop:popover-open .dd-opt:has-text("gpt-x")');
const xSlider = card('requirements').locator('input[type=range][data-provider=chatgpt]');
ok('model switch rebuilds slider', (await xSlider.getAttribute('max')) === '2');
ok('unsupported effort clamps to model default', (await card('requirements').locator('.route:has(input[data-provider=chatgpt]) output').textContent()) === 'High');

await opt.click('#add-task');
const customId = await opt.locator('.task').last().getAttribute('data-task');
ok('new task focuses its name', await opt.evaluate(() => document.activeElement?.dataset.taskName) === customId);
await opt.click('.save');
ok('empty task name blocks save', (await opt.textContent('#status')) === 'Đặt tên cho tác vụ mới trước khi lưu.');
await card(customId).locator('[data-task-name]').fill('Dịch thuật');
await card(customId).locator('.dd[data-provider=ds]').locator('input').fill('think');
await opt.keyboard.press('Escape');

await showPane(opt, 'skills');
await opt.locator('.skill[data-id=summary] [data-skill-action=edit]').click();
await opt.locator('.skill[data-id=summary] .dd[data-skill-field=profile]').click();
const profiles = await opt.$$eval('.dd-pop:popover-open .dd-opt', (os) => os.map((o) => o.textContent.trim()));
ok('skill editor lists the custom task', profiles.includes('Dịch thuật'), profiles.join('|'));
await opt.click('.dd-pop:popover-open .dd-opt:has-text("Dịch thuật")');
ok('task card shows the skill using it', (await card(customId).locator('.task-used').textContent()) === 'Dùng cho /summary');
ok('old task card drops it', !(await card('summary').locator('.task-used').textContent()).includes('/summary'), await card('summary').locator('.task-used').textContent());
await save();
{
  const s = await read();
  ok('custom task saved', s.customTasks?.[0]?.id === customId && s.customTasks[0].label === 'Dịch thuật', JSON.stringify(s.customTasks));
  ok('custom task models saved', s.taskModels[customId]?.ds?.model === 'think' && s.taskModels[customId]?.chatgpt?.model === 'gpt-6-luna', JSON.stringify(s.taskModels[customId]));
  ok('slider effort saved', s.taskModels.summary.claude.effort === 'high' && s.taskModels.requirements.chatgpt.effort === 'high' && s.taskModels.requirements.chatgpt.model === 'gpt-x');
  ok('skill profile saved', JSON.stringify(s.skills).includes(customId));
}
await opt.reload(); await opt.waitForSelector('.task', { state: 'attached' });
ok('custom task survives reload', (await card(customId).locator('[data-task-name]').inputValue()) === 'Dịch thuật');
ok('reload keeps snapshot clean', await opt.$eval('.save', (b) => b.disabled));

await sw.evaluate(() => chrome.storage.local.set({ providerChain: [{ id: 'ds', enabled: true }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }] }));
await panel.waitForTimeout(400);
await page.bringToFront();
await panel.click('.preset:has-text("Tóm tắt")');
await panel.waitForFunction(() => document.querySelector('.message.assistant .reply-actions'), null, { timeout: 15000 }).catch(async () => console.log('panel state', await panel.evaluate(() => document.querySelector('#messages, main')?.innerText.slice(-600)), chats().map((c) => c.json.model)));
ok('skill runs on its custom task model', chats().at(-1).json.model === 'think', chats().at(-1).json.model);

await opt.reload(); await showPane(opt, 'tasks');
await card(customId).locator('[data-action=remove-task]').click();
ok('custom card removed', (await opt.locator(`.task[data-task="${customId}"]`).count()) === 0);
await save();
{
  const s = await read();
  ok('removed task gone from storage', (s.customTasks ?? []).length === 0 && !s.taskModels[customId]);
  ok('its skill falls back to chat', !JSON.stringify(s.skills).includes(customId));
}
await opt.click('#refresh-models');
await opt.waitForFunction(() => !document.querySelector('#refresh-models').disabled);
ok('refresh without host explains', (await opt.textContent('#models-status')) === 'Chưa cài native host, nên chưa lấy được danh sách model.', await opt.textContent('#models-status'));
await opt.setViewportSize({ width: 900, height: 900 });
await opt.locator('fieldset:has(#task-list)').screenshot({ path: 'tasks.png' });
await opt.setViewportSize({ width: 420, height: 900 });
await opt.locator('.task').first().screenshot({ path: 'tasks-narrow.png' });
await context.close(); server.close();
