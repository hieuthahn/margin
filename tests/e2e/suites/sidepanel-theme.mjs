import { launchSidePanel } from '../sidepanel.mjs';

const h = await launchSidePanel();
try {
  const { sw, port, context } = h;
  await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'push', theme: 'dark' }));
  const page = await context.newPage();
  await page.goto(`http://127.0.0.1:${port}/page?theme`);
  await page.bringToFront();
  const id = await h.tabIdOf('/page?theme');
  await h.waitFor(async () => (await h.panelState(id)).enabled);
  await h.nativeOpen(id);
  const target = await h.waitFor(() => h.sidePanelFor(id));
  const session = await h.attach(target.targetId);
  const matches = (value) => h.evalIn(session, `getComputedStyle(document.documentElement).colorScheme === '${value} only'`);
  const dark = await h.waitFor(() => matches('dark'));
  console.log(dark ? 'PASS' : 'FAIL', 'native side panel starts with the saved appearance');
  const background = () => h.evalIn(session, 'getComputedStyle(document.body).backgroundColor');
  const darkSurface = await background();
  const before = await h.evalIn(session, 'performance.timeOrigin');
  await sw.evaluate(() => chrome.storage.local.set({ theme: 'light' }));
  const light = await h.waitFor(() => matches('light'));
  const after = await h.evalIn(session, 'performance.timeOrigin');
  console.log(light && darkSurface !== await background() && before === after ? 'PASS' : 'FAIL', 'the native panel switches without reloading');
} finally {
  await h.close();
}
process.exit(0);
