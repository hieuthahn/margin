import { setup } from './harness.mjs';

/**
 * Open Margin with a model that calls the first tool it is offered, and drive one question at a time.
 */
export async function openMcpChat () {
  const env = await setup({ model: 'toolcall', storage: { barExpanded: true, allowActions: true } });
  const { sw, panel, chats } = env;
  const set = (values) => sw.evaluate((next) => chrome.storage.local.set(next), values);
  const patchServer = (patch) => sw.evaluate(async (next) => {
    const { mcpServers } = await chrome.storage.local.get('mcpServers');
    await chrome.storage.local.set({ mcpServers: mcpServers.map((server) => ({ ...server, ...next })) });
  }, patch);
  let from = 0;
  let startedAt = 0;
  const send = async (text) => {
    await panel.click('#new-chat');
    await panel.waitForFunction(() => !document.querySelector('.message.assistant'));
    from = chats().length;
    await panel.fill('#prompt', text);
    startedAt = Date.now();
    await panel.press('#prompt', 'Enter');
  };
  const settle = async (timeout = 20000) => {
    await panel.waitForSelector('.message.assistant .reply-actions', { timeout });
    const turn = chats().slice(from);

    return {
      took: Date.now() - startedAt,
      offered: turn[0].json.tools?.map((tool) => tool.function.name) ?? [],
      result: turn.at(-1).json.messages.find((message) => message.role === 'tool')?.content ?? '',
      notes: await panel.$$eval('.message.meta', (notes) => notes.map((note) => note.textContent).join(' ')),
    };
  };
  const askAfterList = async (text, change) => {
    await panel.evaluate(() => {
      const { fetch } = window;
      window.held = false;
      const released = new Promise((resolve) => { window.releaseChat = resolve; });
      window.fetch = async (input, init) => {
        if (String(input?.url ?? input).endsWith('/chat/completions') && !window.held) {
          window.held = true;
          await released;
          window.fetch = fetch;
        }

        return fetch(input, init);
      };
    });
    await send(text);
    await panel.waitForFunction(() => window.held, null, { timeout: 10000 });
    await change();
    await panel.evaluate(() => window.releaseChat());

    return settle();
  };
  const card = () => panel.waitForSelector('[data-tool-answer="allow"]', { timeout: 10000 });

  return { ...env, set, patchServer, send, settle, card, askAfterList, ask: async (text) => { await send(text); return settle(); }, allow: () => panel.click('[data-tool-answer="allow"]') };
}
