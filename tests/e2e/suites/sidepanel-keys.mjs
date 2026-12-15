import { launchSidePanel } from '../sidepanel.mjs';

const h = await launchSidePanel();
const { context, sw, port } = h;
const ok = (label, cond) => console.log(cond ? 'PASS' : 'FAIL', label);
await sw.evaluate(() => chrome.storage.local.set({ sidebarMode: 'push' }));
const page = await context.newPage();
await page.goto(`http://127.0.0.1:${port}/page?panelkeys`);
const id = await h.tabIdOf('?panelkeys');
await h.waitFor(async () => (await h.panelState(id)).enabled);
await h.nativeOpen(id);
const panel = await h.waitFor(() => h.sidePanelFor(id));
const session = await h.attach(panel.targetId);
await h.waitFor(() => h.evalIn(session, "Boolean(document.getElementById('more-chip')?.title)"));
const results = await h.evalIn(session, `(() => {
  let closed = 0;
  window.close = () => { closed += 1; };
  const press = (flags) => {
    const event = new KeyboardEvent('keydown', { code: 'KeyM', altKey: true, cancelable: true, ...flags });
    document.dispatchEvent(event);

    return event.defaultPrevented;
  };
  const consumed = [{ repeat: true }, { isComposing: true }, { shiftKey: true }, { ctrlKey: true }, { metaKey: true }].map(press);
  const accidental = closed;
  const handled = press({});

  return { consumed, accidental, handled, closed };
})()`);
ok('holding a key, composing text and unrelated shortcuts leave the panel alone', results.accidental === 0 && !results.consumed.some(Boolean));
ok('one press of the toggle shortcut closes the panel once', results.handled && results.closed === 1);
await page.close();
await h.waitFor(async () => !(await h.sidePanelFor(id)));
const late = await sw.evaluate(async (tabId) => (await chrome.tabs.create({ url: chrome.runtime.getURL(`panel.html?tab=${tabId}`) })).id, id);
ok('a native panel loaded after its source tab disappeared dismisses itself', await h.waitFor(() => sw.evaluate(async (tabId) => !(await chrome.tabs.get(tabId).catch(() => undefined)), late), 3000));
await h.close();
process.exit(0);
