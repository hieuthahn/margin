import { spawn } from 'node:child_process';
import { createServer } from 'node:net';

const KEYS = Object.freeze({ Enter: '', Escape: '', Backspace: '', ArrowDown: '', Tab: '' });

/**
 * Ask the system for a free TCP port, since geckodriver needs one named up front.
 * @returns {Promise<number>}
 */
function freePort () {
  return new Promise((resolve) => {
    const probe = createServer().listen(0, () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/**
 * Start Firefox under geckodriver with parent-process access and open a WebDriver BiDi session.
 * @param {{ binary: string, prefs: Record<string, unknown>, args?: Array<string>, env?: Record<string, string>, capabilities?: object }} options
 * @returns {Promise<{ send: (method: string, params?: object) => Promise<any>, events: Array<any>, on: (listener: (event: object) => void) => void, close: () => Promise<void>, version: string }>}
 */
export async function startSession ({ binary, prefs, args = [], env = process.env, capabilities = {} }) {
  const port = await freePort();
  const websocketPort = await freePort();
  const driver = spawn('geckodriver', ['--port', String(port), '--websocket-port', String(websocketPort), '--allow-system-access'], { stdio: 'ignore', env });
  process.once('exit', () => driver.kill());
  const endpoint = `http://127.0.0.1:${port}`;
  let created = null;
  for (let tries = 0; tries < 50 && !created; tries += 1) {
    created = await fetch(`${endpoint}/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ capabilities: { alwaysMatch: { browserName: 'firefox', webSocketUrl: true, ...capabilities, 'moz:firefoxOptions': { binary, args: ['-headless', ...args], prefs } } } }),
    }).then((response) => response.json()).catch(() => null);
    if (!created) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  if (!created?.value?.capabilities) {
    driver.kill();
    throw new Error(`geckodriver gave no session: ${JSON.stringify(created)}`);
  }
  const socket = new WebSocket(created.value.capabilities.webSocketUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve);
    socket.addEventListener('error', reject);
  });
  const pending = new Map();
  const events = [];
  const listeners = [];
  let nextId = 0;
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    } else if (message.type === 'event') {
      events.push(message);
      listeners.forEach((listener) => listener(message));
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const failure = new Error(method);
    nextId += 1;
    pending.set(nextId, (message) => (message.type === 'error' ? reject(Object.assign(failure, { message: `${method}: ${message.error} ${message.message}` })) : resolve(message.result)));
    socket.send(JSON.stringify({ id: nextId, method, params }));
  });

  return {
    send,
    events,
    on: (listener) => listeners.push(listener),
    version: `${created.value.capabilities.browserName} ${created.value.capabilities.browserVersion}`,
    async close () {
      await fetch(`${endpoint}/session/${created.value.sessionId}`, { method: 'DELETE' }).catch(() => {});
      socket.close();
      driver.kill();
    },
  };
}

/**
 * Bind helpers that act inside one browsing context of a session.
 * @param {(method: string, params?: object) => Promise<any>} send
 * @param {string} context
 * @returns {object}
 */
export function contextOf (send, context) {
  const evaluate = async (func, ...args) => {
    const reply = await send('script.callFunction', {
      functionDeclaration: `async (json) => JSON.stringify(await (${func})(...JSON.parse(json)) ?? null)`,
      arguments: [{ type: 'string', value: JSON.stringify(args) }],
      target: { context },
      awaitPromise: true,
    });
    if (reply.type === 'exception') {
      throw new Error(reply.exceptionDetails.text);
    }

    return JSON.parse(reply.result.value);
  };
  const waitFor = async (func, args = [], timeout = 10000) => {
    const until = Date.now() + timeout;
    let last = null;
    while (Date.now() < until) {
      const value = await evaluate(func, ...args).catch((error) => {
        last = error.message;

        return null;
      });
      if (value) {
        return value;
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    throw new Error(`waited ${timeout}ms for ${func.toString().slice(0, 80)}: last ${JSON.stringify(last)}`);
  };
  const element = async (selector) => {
    await waitFor((query) => {
      const found = document.querySelector(query);
      found?.scrollIntoView({ block: 'center', inline: 'center' });

      return Boolean(found);
    }, [selector]);
    const { nodes } = await send('browsingContext.locateNodes', { context, locator: { type: 'css', value: selector }, maxNodeCount: 1 });

    return nodes[0].sharedId;
  };
  const perform = (actions) => send('input.performActions', { context, actions }).then(() => send('input.releaseActions', { context }));
  const keys = (values) => perform([{ type: 'key', id: 'keyboard', actions: values.flatMap((value) => [{ type: 'keyDown', value }, { type: 'keyUp', value }]) }]);

  return {
    context,
    evaluate,
    waitFor,
    async click (selector) {
      const sharedId = await element(selector);
      await perform([{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pointerMove', x: 0, y: 0, origin: { type: 'element', element: { sharedId } } }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }]);
    },
    async clickAt (x, y) {
      await perform([{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pointerMove', x, y }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }]);
    },
    async setFiles (selector, files) {
      await send('input.setFiles', { context, element: { sharedId: await element(selector) }, files });
    },
    type: (text) => keys([...text]),
    press: (name) => keys([KEYS[name] ?? name]),
  };
}
