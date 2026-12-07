import { setup, ok } from '../harness.mjs';
import { nativeHostProfile } from '../native-profile.mjs';

const noAi = { barExpanded: true, providerChain: [{ id: 'ds', enabled: false }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }] };
const { context, page, panel, server } = await setup({ userDataDir: await nativeHostProfile(), storage: noAi });
await page.setViewportSize({ width: 900, height: 560 });
await panel.waitForSelector('#onboard:not([hidden]) .onboard-key');
await page.waitForTimeout(1500);
const view = await panel.evaluate(() => {
  const thread = document.getElementById('thread') ?? document.querySelector('.thread');

  return { top: thread.scrollTop, overflow: thread.scrollHeight - thread.clientHeight };
});
ok('a setup card taller than a short panel opens at its top', view.overflow > 0 && view.top === 0, JSON.stringify(view));
await context.close();
server.close();
process.exit(0);
