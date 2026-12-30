import { createServer } from 'node:http';

const CORS = Object.freeze({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' });

/**
 * Start a chat provider where each model answers, fails or stays held until the test decides how it ends.
 * @returns {Promise<{ url: string, plan: Record<string, 'ok' | 'empty' | 'hold' | 'cut' | number>, asked: Array<string>, requests: Array<string>, held: (model: string) => Promise<HeldRequest>, close: () => void }>}
 *
 * @typedef {{ json: object, write: (delta: object) => void, end: () => void, fail: (status: number) => void, cut: () => void }} HeldRequest
 */
export async function startHeldProvider () {
  const plan = {};
  const asked = [];
  const requests = [];
  const waiting = [];
  const takers = [];
  const pair = () => {
    for (const taker of [...takers]) {
      const index = waiting.findIndex((entry) => entry.json.model === taker.model);
      if (index !== -1) {
        takers.splice(takers.indexOf(taker), 1);
        taker.resolve(waiting.splice(index, 1)[0]);
      }
    }
  };
  const server = createServer(async (request, response) => {
    requests.push(`${request.method} ${request.url}`);
    // Browsers repeat a request by themselves when its connection dies, so a cut also ends the repeats.
    response.shouldKeepAlive = false;
    if (request.method !== 'POST') {
      response.writeHead(204, CORS).end();

      return;
    }
    const chunks = [];
    for await (const chunk of request) {
      chunks.push(chunk);
    }
    const json = JSON.parse(Buffer.concat(chunks).toString());
    asked.push(json.model);
    const write = (delta) => {
      if (!response.headersSent) {
        response.writeHead(200, { ...CORS, 'Content-Type': 'text/event-stream' });
      }
      response.write(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`);
    };
    const end = () => response.end('data: [DONE]\n\n');
    const fail = (status) => response.writeHead(status, { ...CORS, 'Content-Type': 'application/json' }).end(JSON.stringify({ error: { message: `status ${status}` } }));
    const behaviour = plan[json.model] ?? 'ok';
    if (behaviour === 'hold') {
      waiting.push({ json, write, end, fail, cut: () => { plan[json.model] = 'cut'; response.destroy(); } });
      pair();
    } else if (behaviour === 'cut') {
      response.destroy();
    } else if (behaviour === 'empty') {
      write({});
      end();
    } else if (behaviour === 'ok') {
      write({ content: `Answer from ${json.model}.` });
      end();
    } else {
      fail(behaviour);
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    url: `http://127.0.0.1:${server.address().port}/v1`,
    plan,
    asked,
    requests,
    held: (model) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no request for ${model}, asked ${asked.join()}`)), 20000);
      takers.push({ model, resolve: (entry) => { clearTimeout(timer); resolve(entry); } });
      pair();
    }),
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/**
 * Drive the panel's chat over a chain of held providers, with a panel clock only the test moves.
 * @param {Awaited<ReturnType<typeof import('./harness.mjs').setup>>} env
 * @param {Awaited<ReturnType<typeof startHeldProvider>>} provider
 * @returns {object}
 */
export async function driveChain ({ panel, sw }, provider) {
  await panel.evaluate(() => {
    const now = Date.now.bind(Date);
    window.clock = { wait: performance.now(), date: 0 };
    performance.now = () => window.clock.wait;
    Date.now = () => now() + window.clock.date;
  });
  const idle = () => panel.waitForFunction(() => !document.body.classList.contains('busy'), null, { timeout: 20000 });
  const store = (values) => sw.evaluate((next) => chrome.storage.local.set(next), values);
  const send = async (text) => {
    provider.asked.length = 0;
    await panel.fill('#prompt', text);
    await panel.press('#prompt', 'Enter');
    await panel.waitForFunction(() => document.body.classList.contains('busy') || document.querySelector('.message.assistant .reply-actions, .message.error'), null, { timeout: 20000 });
  };

  return {
    idle,
    store,
    send,
    wait: (ms) => panel.evaluate((amount) => { window.clock.wait += amount; }, ms),
    passTime: (ms) => panel.evaluate((amount) => { window.clock.date += amount; }, ms),
    useChain: async (ids, extra = {}) => {
      await panel.evaluate(() => { window.clock.date += 121_000; });
      await store({
        providers: ids.map((id) => ({ id, preset: 'custom', label: id.toUpperCase(), baseUrl: provider.url, defaultModel: id, models: [id] })),
        providerKeys: Object.fromEntries(ids.map((id) => [id, 'k'])),
        providerChain: [...ids.map((id) => ({ id, enabled: true })), { id: 'chatgpt', enabled: false }, { id: 'claude', enabled: false }],
        ...extra,
      });
      await panel.click('#new-chat');
      await panel.waitForFunction(() => !document.querySelector('#thread .message'));
    },
    ask: async (text) => {
      await send(text);
      await panel.waitForFunction((question) => {
        const messages = [...document.querySelectorAll('#thread .message')];
        const sent = messages.findLastIndex((message) => message.matches('.user') && message.textContent.includes(question));

        return sent !== -1 && !document.body.classList.contains('busy') && messages.slice(sent).some((message) => message.matches('.error') || message.querySelector('.reply-actions'));
      }, text, { timeout: 20000 });

      return provider.asked.join('>');
    },
    notes: () => panel.$$eval('.is-fallback', (items) => items.map((item) => item.textContent)),
  };
}
