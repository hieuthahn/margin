import { setup, ok } from '../harness.mjs';
const { context, panel, server } = await setup({ model: 'm-a' });
const open = () => panel.$eval('#slash-menu', (m) => !m.hidden);
for (const text of ['/', 'Xem @']) {
  await panel.fill('#prompt', text); await panel.waitForTimeout(300);
  const before = await open();
  await panel.evaluate(() => document.getElementById('prompt').blur()); await panel.waitForTimeout(100);
  const closed = !(await open());
  await panel.focus('#prompt'); await panel.waitForTimeout(400);
  ok(`"${text}" menu comes back on refocus`, before && closed && await open());
}
await panel.fill('#prompt', 'chào'); await panel.evaluate(() => document.getElementById('prompt').blur());
await panel.focus('#prompt'); await panel.waitForTimeout(300);
ok('plain text opens no menu on focus', !(await open()));
await context.close(); server.close();
