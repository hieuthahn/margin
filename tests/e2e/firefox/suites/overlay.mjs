import { ok, setup, sleep } from '../harness.mjs';

const h = await setup();
try {
  let panel = await h.openOverlay();
  await panel.click('#toggle-full');
  await sleep(400);
  ok('the full width button widens the overlay', (await h.overlayState()).full);
  await panel.click('#toggle-full');
  await sleep(400);
  ok('a second press brings the overlay back to its width', !(await h.overlayState()).full);
  await panel.click('#close-panel');
  await sleep(500);
  ok('the close button closes the overlay', !(await h.overlayState()).open);

  await h.clickToolbarButton();
  await sleep(1200);
  ok('the toolbar button opens the overlay', (await h.overlayState()).open);
  panel = await h.panelFrame();
  await h.clickToolbarButton();
  await sleep(800);
  ok('the toolbar button closes an open overlay', !(await h.overlayState()).open);

  const shortcut = await h.pressShortcut();
  await sleep(1200);
  ok('the Alt+M command opens the overlay', /alt\+M/i.test(shortcut) && (await h.overlayState()).open, shortcut);

  await h.bootFrame.evaluate(() => browser.storage.local.set({ closeOnOutsideClick: true }));
  await sleep(300);
  await h.page.clickAt(40, 300);
  await sleep(150);
  await h.page.clickAt(40, 300);
  await sleep(700);
  ok('clicking the page closes the overlay when that setting is on', !(await h.overlayState()).open);
} finally {
  await h.close();
}
