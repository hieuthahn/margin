import { setup, ok } from '../harness.mjs';

const { context, sw, panel, server, port, chats } = await setup();
await sw.evaluate((base) => chrome.storage.local.set({
  providers: [
    { id: 'ds', preset: 'deepseek', label: 'DeepSeek', baseUrl: base, defaultModel: 'm-a', models: ['m-a'] },
    { id: 'off', preset: 'deepseek', label: 'Off', baseUrl: base, defaultModel: 'pinned-off', models: ['pinned-off'] },
  ],
  providerKeys: { ds: 'k', off: 'k' },
  providerChain: [{ id: 'off', enabled: false }, { id: 'ds', enabled: true }, { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }],
  modelOverride: { provider: 'off', model: 'pinned-off' },
}), `http://127.0.0.1:${port}/v1`);
await panel.waitForTimeout(400);
const picked = await panel.evaluate(() => document.querySelector('#model-picker .dd-text')?.textContent ?? '');
ok('the model picker does not show a model of a disabled provider', !picked.includes('pinned-off'), JSON.stringify(picked));
await panel.fill('#prompt', 'Which model answers');
await panel.press('#prompt', 'Enter');
await panel.waitForFunction(() => document.querySelector('.message.assistant .reply-actions'), null, { timeout: 15000 });
const models = chats().map((entry) => entry.json.model);
ok('a model pinned on a disabled provider never runs', !models.includes('pinned-off'), JSON.stringify(models));
ok('the chat runs on the first enabled provider', models.at(-1) === 'm-a', JSON.stringify(models));

await context.close();
server.close();
