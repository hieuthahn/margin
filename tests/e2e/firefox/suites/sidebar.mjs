import { ok, setup, sleep } from '../harness.mjs';

const h = await setup();
try {
  await h.browserUi.evaluate(() => {
    gBrowser.selectedTab = gBrowser.addTrustedTab('about:robots');
  });
  await sleep(800);
  const sidebar = () => h.browserUi.evaluate(() => ({ open: Boolean(SidebarController.isOpen), id: SidebarController.currentID ?? '' }));
  const waitSidebar = async (open) => {
    for (let tries = 0; tries < 40; tries += 1) {
      const state = await sidebar();
      if (state.open === open) {
        return state;
      }
      await sleep(150);
    }

    return sidebar();
  };
  await h.clickToolbarButton();
  const opened = await waitSidebar(true);
  ok('the toolbar button opens Firefox\'s own sidebar on a page that cannot host the overlay', opened.open && opened.id.includes('margin_hieuthahn_github_io'), JSON.stringify(opened));
  ok('the about: page gets no overlay', await h.browserUi.evaluate(() => !gBrowser.selectedBrowser.currentURI.spec.startsWith('http')));
  await sleep(1500);
  await h.clickToolbarButton();
  const closed = await waitSidebar(false);
  ok('a second press closes that sidebar', !closed.open, JSON.stringify(closed));
} finally {
  await h.close();
}
