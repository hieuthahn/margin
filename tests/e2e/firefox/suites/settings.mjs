import { contextOf } from '../bidi.mjs';
import { findFrame, ok, setup } from '../harness.mjs';

const h = await setup();
try {
  const panel = await h.openOverlay();
  await panel.click('#open-options');
  const nested = contextOf(h.send, await (async () => {
    for (let tries = 0; tries < 60; tries += 1) {
      const found = await findFrame(h.send, panel.context, (url) => url.includes('/options.html'));
      if (found) {
        return found;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('the settings frame never loaded');
  })());
  const shown = await nested.waitFor(() => {
    const version = document.getElementById('app-version')?.textContent;
    const key = document.getElementById('shortcut-key')?.textContent;

    return version && key ? { version, key, side: !document.getElementById('side-slot').firstElementChild?.hidden, hint: document.getElementById('side-hint').hidden } : null;
  }, [], 15000);
  ok('settings open inside the overlay and show the version', /^\d+\.\d+\.\d+/.test(shown.version), JSON.stringify(shown));
  ok('the shortcut row reads the command through the relay', /M/.test(shown.key), shown.key);
  ok('the sidebar side picker shows, since the overlay places itself', shown.side && shown.hint, JSON.stringify(shown));
  const updated = await nested.evaluate(async () => {
    await browser.commands.update({ name: 'toggle-sidebar', shortcut: 'Alt+Shift+M' });
    const after = (await chrome.commands.getAll()).find((command) => command.name === 'toggle-sidebar')?.shortcut;
    await browser.commands.update({ name: 'toggle-sidebar', shortcut: 'Alt+M' });

    return after;
  });
  ok('settings can change the shortcut through the relay', /Shift/.test(updated ?? ''), updated);
} finally {
  await h.close();
}
