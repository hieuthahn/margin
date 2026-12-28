const IDLE_MS = 5 * 60 * 1000;
const CONNECT_REQUESTS = 4;

/**
 * @typedef {import('@modelcontextprotocol/client').Client} Client
 * @typedef {{ key: string, users: number, close: () => void, client?: Client, idle?: ReturnType<typeof setTimeout> }} Link
 * @typedef {{ link: Link, tools: Array<object> }} OpenedLink
 * @typedef {(options: { signal: AbortSignal, timeout: number }) => Promise<Client>} OpenClient
 */

/** Links that listed their tools once; keys carry headers, so they live only in this panel's memory. @type {Map<string, Link>} */
const links = new Map();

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
    link.idle = setTimeout(() => dropLink(link), IDLE_MS);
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
 * Drop every link whose settings no longer hold.
 * @param {Set<string>} keys the keys still in use
 */
export function keepOnlyLinks (keys) {
  [...links.values()].filter((link) => !keys.has(link.key)).forEach(dropLink);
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
 * Connect for a turn, which ends the attempt when it stops, and keep the link once it listed its tools.
 * @param {string} key
 * @param {OpenClient} open
 * @param {{ signal: AbortSignal, timeout: number, onKept: () => void }} options
 * @returns {Promise<OpenedLink>}
 */
async function connectLink (key, open, { signal, timeout, onKept }) {
  const controller = new AbortController();
  const link = { key, users: 1, close: () => controller.abort() };
  const stop = () => controller.abort(signal.reason);
  signal.addEventListener('abort', stop, { once: true });
  // The SDK sets no timeout on the last message of the handshake, so the whole attempt gets one.
  const limit = setTimeout(() => controller.abort(new Error('Request timed out')), CONNECT_REQUESTS * timeout);
  try {
    link.client = await open({ signal: controller.signal, timeout });
    const tools = await listServerTools(link.client, { signal: controller.signal, timeout });
    controller.signal.throwIfAborted();
    links.set(key, link);
    onKept();

    return { link, tools };
  } catch (error) {
    const failure = controller.signal.aborted ? controller.signal.reason : error;
    link.close();
    throw failure;
  } finally {
    clearTimeout(limit);
    signal.removeEventListener('abort', stop);
  }
}

/**
 * Hold a link to a server and list its tools now, connecting again when the kept link no longer works.
 * @param {string} key
 * @param {OpenClient} open
 * @param {{ signal: AbortSignal, timeout: number, onKept: () => void, current?: Link, mayReconnect?: (client: Client, error: Error) => boolean | Promise<boolean> }} options `current` is the link the turn already holds
 * @returns {Promise<OpenedLink>}
 */
export async function openLink (key, open, { signal, timeout, onKept, current, mayReconnect = () => true }) {
  signal.throwIfAborted();
  const link = current ?? links.get(key);
  if (link) {
    holdLink(link);
    try {
      return { link, tools: await listServerTools(link.client, { signal, timeout }) };
    } catch (error) {
      if (!signal.aborted) {
        dropLink(link);
      }
      releaseLink(link);
      if (signal.aborted || error.code === 'REQUEST_TIMEOUT' || !await mayReconnect(link.client, error)) {
        throw error;
      }
    }
  }

  return connectLink(key, open, { signal, timeout, onKept });
}
