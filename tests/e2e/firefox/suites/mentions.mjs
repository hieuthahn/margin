import { contextOf } from '../bidi.mjs';
import { ok, setup, sleep } from '../harness.mjs';

const h = await setup();
try {
  const titled = async (query, title) => {
    const tab = contextOf(h.send, await h.openTab(`${h.mockBase}/page?${query}`));
    await tab.evaluate((name) => {
      document.title = name;
    }, title);

    return tab;
  };
  await titled('awake', 'Trang đang thức');
  await titled('asleep', 'Trang đang ngủ');
  await h.send('browsingContext.activate', { context: h.page.context });
  await sleep(300);
  const discarded = await h.browserUi.evaluate(() => {
    const tab = gBrowser.tabs.find((candidate) => candidate.linkedBrowser.currentURI.spec.includes('?asleep'));
    gBrowser.discardBrowser(tab);

    return tab.hasAttribute('pending') || !tab.linkedPanel;
  });
  await h.send('browsingContext.activate', { context: h.page.context });
  const panel = await h.openOverlay();

  const openMenu = async () => {
    await panel.click('#prompt');
    await panel.type('@');
    return panel.waitFor(() => {
      const options = [...document.querySelectorAll('#slash-menu:not([hidden]) .dd-opt .dd-opt-label')].map((label) => label.textContent);

      return options.length ? options : null;
    });
  };
  const labels = await openMenu();
  ok('the @ menu lists the open tabs of this window', labels.includes('Trang đang thức') && labels.includes('Trang thử'), JSON.stringify(labels));
  ok('the @ menu leaves out a sleeping tab', discarded && !labels.includes('Trang đang ngủ'), JSON.stringify({ discarded, labels }));

  await panel.click(`#slash-menu .dd-opt:nth-child(${labels.indexOf('Trang đang thức') + 1})`);
  const chips = await panel.waitFor(() => [...document.querySelectorAll('#context-chips .context-chip.is-tab')].map((chip) => chip.textContent.trim()), [], 8000).catch(() => []);
  ok('a mouse click on a tab in the @ menu attaches it', chips.length === 1 && chips[0].includes('Trang đang thức'), JSON.stringify(chips));
} finally {
  await h.close();
}
