const KEEP_MS = 5 * 60 * 1000;
const SHORT_WAIT_MS = 1000;
const CONNECT_REQUESTS = 4;

/**
 * @typedef {import('@modelcontextprotocol/client').Client} Client
 * @typedef {{ key: string, users: number, close: () => void, client?: Client, idle?: ReturnType<typeof setTimeout> }} Link
 * @typedef {{ link: Link, tools: Array<object> }} OpenedLink
 * @typedef {(options: { signal: AbortSignal, timeout: number }) => Promise<Client>} OpenClient
 */

/** Links that listed their tools once; keys carry headers, so they live only in this panel's memory. @type {Map<string, Link>} */
const links = new Map();
/** The last timeout of each server that timed out in the past minutes. @type {Map<string, { error: Error, expiry: ReturnType<typeof setTimeout> }>} */
const timedOut = new Map();

/**
 * Settle with a promise, or reject as soon as the signal aborts.
 * @template T
 * @param {Promise<T>} promise
 * @param {AbortSignal} signal
 * @returns {Promise<T>}
 */
function untilAborted (promise, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) {
      abort();
    }
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

/**
 * Remember a server that timed out for a few minutes, or forget it after any other outcome.
 * @param {string} key
 * @param {Error & { code?: string }} [error]
 */
function noteOutcome (key, error) {
  clearTimeout(timedOut.get(key)?.expiry);
  timedOut.delete(key);
  if (error?.code === 'REQUEST_TIMEOUT') {
    timedOut.set(key, { error, expiry: setTimeout(() => timedOut.delete(key), KEEP_MS) });
  }
}

/**
 * Keep a link open while a turn or a call uses it.
 * @param {Link} link
 */
export function holdLink (link) {
  link.users += 1;
  clearTimeout(link.idle);
}

/**
 * Let go of a link: a kept one closes after five idle minutes, any other with its last user.
 * @param {Link} link
 */
export function releaseLink (link) {
  link.users -= 1;
  if (link.users > 0) {
    return;
  }
  if (links.get(link.key) === link) {
    link.idle = setTimeout(() => dropLink(link), KEEP_MS);
  } else {
    link.close();
  }
}

/**
 * Take a link away from later turns and close it once nothing uses it.
 * @param {Link} link
 */
function dropLink (link) {
  if (links.get(link.key) === link) {
    links.delete(link.key);
  }
  clearTimeout(link.idle);
  if (link.users === 0) {
    link.close();
  }
}

/**
 * Drop every link and timeout whose settings no longer hold.
 * @param {Set<string>} keys the keys still in use
 */
export function keepOnlyLinks (keys) {
  [...links.values()].filter((link) => !keys.has(link.key)).forEach(dropLink);
  [...timedOut.keys()].filter((key) => !keys.has(key)).forEach((key) => noteOutcome(key));
}

/**
 * Ask a client for the server's current tools, past any lifetime the server gave its last list.
 * @param {Client} client
 * @param {{ signal: AbortSignal, timeout?: number }} options
 * @returns {Promise<Array<object>>}
 */
export async function listServerTools (client, options) {
  return (await client.listTools(undefined, { ...options, cacheMode: 'refresh' })).tools;
}

/**
 * Connect and list the tools, then keep the link for later turns; closing the link ends the attempt.
 * @param {string} key
 * @param {OpenClient} open
 * @param {{ timeout: number, onKept: () => void }} options
 * @returns {{ link: Link, opened: Promise<OpenedLink> }}
 */
function startLink (key, open, { timeout, onKept }) {
  const controller = new AbortController();
  const { signal } = controller;
  const link = { key, users: 0, close: () => controller.abort() };
  const connect = async () => {
    link.client = await open({ signal, timeout });
    const tools = await listServerTools(link.client, { signal, timeout });
    signal.throwIfAborted();
    noteOutcome(key);
    if (links.has(key)) {
      dropLink(links.get(key));
    }
    links.set(key, link);
    onKept();

    return { link, tools };
  };
  // The SDK sets no timeout on the last message of the handshake, so the whole attempt gets one.
  const limit = setTimeout(() => controller.abort(Object.assign(new Error('Request timed out'), { code: 'REQUEST_TIMEOUT' })), CONNECT_REQUESTS * timeout);
  const opened = untilAborted(connect(), signal).finally(() => clearTimeout(limit));
  opened.catch((error) => {
    if (!signal.aborted || error.code === 'REQUEST_TIMEOUT') {
      noteOutcome(key, error);
    }
  });

  return { link, opened };
}

/**
 * Open a new link for a turn. After a recent timeout the turn waits a second at most, while the attempt goes on for later turns.
 * @param {string} key
 * @param {OpenClient} open
 * @param {{ signal: AbortSignal, timeout: number, onKept: () => void }} options
 * @returns {Promise<OpenedLink>}
 */
async function openNewLink (key, open, { signal, timeout, onKept }) {
  const last = timedOut.get(key);
  const { link, opened } = startLink(key, open, { timeout, onKept });
  holdLink(link);
  let timer;
  const waits = last ? [opened, new Promise((resolve) => { timer = setTimeout(resolve, SHORT_WAIT_MS); })] : [opened];
  try {
    const result = await untilAborted(Promise.race(waits), signal);
    if (result) {
      return result;
    }
  } catch (error) {
    releaseLink(link);
    throw error;
  } finally {
    clearTimeout(timer);
  }
  opened.catch(() => {}).finally(() => releaseLink(link));
  throw last.error;
}

/**
 * Hold a link to a server and list its tools now, connecting again when the kept link no longer works.
 * @param {string} key
 * @param {OpenClient} open
 * @param {{ signal: AbortSignal, timeout: number, onKept: () => void, current?: Link }} options `current` is the link the turn already holds
 * @returns {Promise<OpenedLink>}
 */
export async function openLink (key, open, { signal, timeout, onKept, current }) {
  signal.throwIfAborted();
  const link = current ?? links.get(key);
  if (link) {
    holdLink(link);
    try {
      return { link, tools: await listServerTools(link.client, { signal, timeout }) };
    } catch (error) {
      if (!signal.aborted) {
        dropLink(link);
        noteOutcome(key, error);
      }
      releaseLink(link);
      if (signal.aborted || error.code === 'REQUEST_TIMEOUT') {
        throw error;
      }
    }
  }

  return openNewLink(key, open, { signal, timeout, onKept });
}
