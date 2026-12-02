import { rename } from 'node:fs/promises';
import { setup, ok, reloadPanel } from '../harness.mjs';
import { nativeHostProfile } from '../native-profile.mjs';

const noAi = { barExpanded: true, providerChain: [{ id: 'ds', enabled: false }, { id: 'chatgpt', enabled: true }, { id: 'claude', enabled: true }] };
const unlocked = (panel) => panel.waitForFunction(() => document.getElementById('onboard').hidden && !document.getElementById('composer').inert, null, { timeout: 5000 }).then(() => true, () => false);
const hideHost = async (dir) => rename(`${dir}/NativeMessagingHosts`, `${dir}/NativeMessagingHosts.off`);
const showHost = async (dir) => rename(`${dir}/NativeMessagingHosts.off`, `${dir}/NativeMessagingHosts`);

{
  const dir = await nativeHostProfile();
  await hideHost(dir);
  const { context, sw, panel, server } = await setup({ userDataDir: dir, storage: noAi });
  await panel.waitForSelector('#onboard:not([hidden]) .onboard-key');
  ok('no host: onboarding locks the composer', await panel.$eval('#composer', (composer) => composer.inert));

  await panel.click('#toggle-history');
  await panel.waitForSelector('#history-view:not([hidden])');
  await panel.click('#history-back');
  await panel.waitForSelector('#chat-view:not([hidden])');
  const focus = await panel.evaluate(() => ({ inCard: document.getElementById('onboard').contains(document.activeElement), tag: document.activeElement?.tagName }));
  ok('back from history puts focus on the setup card', focus.inCard, JSON.stringify(focus));

  await showHost(dir);
  await sw.evaluate(() => chrome.storage.local.set({ cliModels: { fetchedAt: Date.now() } }));
  ok('refreshing CLI models unlocks the chat once the host answers', await unlocked(panel));
  await context.close();
  server.close();
}

{
  const dir = await nativeHostProfile();
  await hideHost(dir);
  const { context, panel, server } = await setup({ userDataDir: dir, storage: noAi });
  await panel.waitForSelector('#onboard:not([hidden]) .onboard-key');
  await showHost(dir);
  await panel.click('#open-options');
  await panel.waitForSelector('#settings-view:not([hidden])');
  await panel.click('#settings-back');
  ok('returning from settings unlocks the chat once the host answers', await unlocked(panel));
  await context.close();
  server.close();
}

{
  const { context, sw, page, panel, server } = await setup({ storage: { barExpanded: true, providerChain: [{ id: 'ds', enabled: false }] } });
  await context.addInitScript(() => {
    globalThis.LanguageModel = {
      availability: async () => 'downloadable',
      create: () => new Promise((resolve, reject) => {
        globalThis.failDownload = () => reject(new Error('download failed'));
      }),
    };
  });
  await reloadPanel(sw, panel);
  const start = '#onboard .onboard-door:has(#onboard-builtin-title) .onboard-primary';
  await panel.waitForSelector(start);
  await panel.click(start);
  await panel.waitForSelector('.onboard-progress:not([hidden])');
  await sw.evaluate(() => chrome.storage.local.set({ providerChain: [{ id: 'ds', enabled: true }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }] }));
  await page.waitForTimeout(500);
  await panel.evaluate(() => globalThis.failDownload());
  ok('a provider saved during the on-device download unlocks the chat when the download fails', await unlocked(panel));
  await context.close();
  server.close();
}
