const IDLE_MS = 5 * 60 * 1000;
const ANSWER_MS = 1000;

/**
 * @typedef {import('@modelcontextprotocol/client').Client} Client
 * @typedef {{
 *   key: string,
 *   client: Promise<Client>,
 *   connected: boolean,
 *   answered: Promise<void>,
 *   responded: boolean,
 *   users: number,
 *   dropped: boolean,
 *   close: () => void,
 *   idle?: ReturnType<typeof setTimeout>,
 * }} Link
 * @typedef {(options: { signal: AbortSignal, onResponse: () => void }) => Promise<Client>} OpenClient
 */

/** Keys carry headers, so links live only in this panel's memory. @type {Map<string, Link>} */
const links = new Map();
/** The timeout of each server that hung last time. @type {Map<string, Error>} */
const hung = new Map();

/**
 * Settle with a promise, or reject as soon as the signal aborts while the work goes on for later turns.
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
 * Keep a link open while a turn or a call uses it.
 * @param {Link} link
 */
export function holdLink (link) {
  link.users += 1;
  clearTimeout(link.idle);
}

/**
 * Let go of a link: a dropped one closes with its last user, any other after five idle minutes.
 * @param {Link} link
 */
export function releaseLink (link) {
  link.users -= 1;
  if (link.users === 0) {
    if (link.dropped) {
      link.close();
    } else {
      link.idle = setTimeout(() => dropLink(link), IDLE_MS);
    }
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
  link.dropped = true;
  clearTimeout(link.idle);
  if (link.users === 0) {
    link.close();
  }
}

/**
 * Drop every link whose settings no longer hold.
 * @param {Set<string>} keys the keys still in use
 */
export function keepOnlyLinks (keys) {
  for (const link of [...links.values()]) {
    if (!keys.has(link.key)) {
      dropLink(link);
    }
  }
  for (const key of hung.keys()) {
    if (!keys.has(key)) {
      hung.delete(key);
    }
  }
}

/**
 * Start connecting; the attempt belongs to the panel, so stopping a turn does not end it.
 * @param {string} key
 * @param {OpenClient} open
 * @returns {Link}
 */
function startLink (key, open) {
  const controller = new AbortController();
  const { promise: answered, resolve: onResponse } = Promise.withResolvers();
  const link = { key, answered, responded: false, connected: false, users: 0, dropped: false, close: () => controller.abort() };
  answered.then(() => {
    link.responded = true;
  });
  link.client = open({ signal: controller.signal, onResponse });
  link.client.then(() => {
    link.connected = true;
  }, () => dropLink(link));

  return link;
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
 * Wait for a new link's client; a server that hung last time gets a short wait to show that it answers again.
 * @param {Link} link
 * @param {AbortSignal} signal
 * @returns {Promise<Client>}
 */
async function clientOf (link, signal) {
  const lastTimeout = hung.get(link.key);
  if (lastTimeout) {
    const late = new Promise((resolve) => setTimeout(() => resolve(true), ANSWER_MS));
    const settled = link.client.catch(() => {});
    if (await untilAborted(Promise.race([late, link.answered, settled]), signal) === true) {
      throw Object.assign(new Error(lastTimeout.message), { stillConnecting: true });
    }
  }

  return untilAborted(link.client, signal);
}

/**
 * Hold a link to a server and list its tools now, reconnecting once when the kept link no longer works.
 * @param {string} key
 * @param {OpenClient} open
 * @param {{ signal: AbortSignal, timeout?: number, current?: Link }} options `current` is the link the turn already holds
 * @returns {Promise<{ link: Link, client: Client, tools: Array<object> }>}
 */
export async function openLink (key, open, { signal, timeout, current }) {
  const attempt = async (link) => {
    holdLink(link);
    try {
      const client = await clientOf(link, signal);
      const tools = await listServerTools(client, { signal, timeout });
      hung.delete(key);

      return { link, client, tools };
    } catch (error) {
      if (!signal.aborted && !error.stillConnecting) {
        dropLink(link);
        if (error.code === 'REQUEST_TIMEOUT') {
          hung.set(key, error);
        }
      }
      releaseLink(link);
      throw error;
    }
  };
  signal.throwIfAborted();
  const outdated = Boolean(current?.dropped);
  const kept = current ?? links.get(key);
  if (kept?.connected) {
    try {
      return await attempt(kept);
    } catch (error) {
      if (signal.aborted || error.code === 'REQUEST_TIMEOUT') {
        throw error;
      }
    }
  } else if (kept?.responded) {
    return attempt(kept);
  } else if (kept) {
    dropLink(kept);
  }
  const link = startLink(key, open);
  if (outdated) {
    link.dropped = true;
  } else {
    links.set(key, link);
  }

  return attempt(link);
}
