import { setup, ok, ext } from '../harness.mjs';
const { context, sw, server } = await setup();
const rules = ['Giữ nguyên số liệu cụ thể.', 'Trả lời ngắn gọn.'];
await sw.evaluate((rules) => chrome.storage.local.set({ feedbackLessons: { summary: { rules, updatedAt: 1 } } }), rules);
const options = await context.newPage();
const dialogs = [];
let answer = 'dismiss';
options.on('dialog', (dialog) => {
  dialogs.push(dialog.message());
  answer === 'accept' ? dialog.accept() : dialog.dismiss();
});
const stored = () => options.evaluate(async () => (await chrome.storage.local.get('feedbackLessons')).feedbackLessons);
await options.goto(`chrome-extension://${ext}/options.html#skills`);
await options.waitForSelector('.lesson-remove');

const labels = await options.$$eval('.lesson-remove', (all) => all.map((button) => button.getAttribute('aria-label') ?? ''));
ok('each lesson delete button names the rule it removes', labels.length === 2 && labels.every((label, index) => label.includes(['Giữ nguyên số liệu cụ thể.', 'Trả lời ngắn gọn.'][index]) && label.includes('Xóa')), JSON.stringify(labels));
const clearLabel = await options.$eval('#clear-lessons', (button) => button.getAttribute('aria-label') ?? '');
ok('clear all says how many lessons it removes', clearLabel.includes('2') && clearLabel.includes('Xóa tất cả'), clearLabel);

await options.locator('.lesson-remove').first().click();
await options.waitForTimeout(300);
ok('deleting a lesson asks first and names the rule', dialogs.length === 1 && dialogs[0].includes(rules[0]), JSON.stringify(dialogs));
ok('cancelling keeps the lesson', (await stored()).summary?.rules.length === 2, JSON.stringify(await stored()));
answer = 'accept';
await options.locator('.lesson-remove').first().click();
await options.waitForTimeout(300);
ok('confirming removes only that lesson', JSON.stringify((await stored()).summary?.rules) === JSON.stringify([rules[1]]), JSON.stringify(await stored()));

answer = 'dismiss';
await options.click('#clear-lessons');
await options.waitForTimeout(300);
ok('clear all asks first', dialogs.length === 3, JSON.stringify(dialogs));
ok('cancelling clear all keeps the lessons', (await stored()).summary?.rules.length === 1);
answer = 'accept';
await options.click('#clear-lessons');
await options.waitForSelector('.lesson-empty');
ok('confirming clear all empties the lessons', Object.keys(await stored()).length === 0);
await context.close(); server.close();
