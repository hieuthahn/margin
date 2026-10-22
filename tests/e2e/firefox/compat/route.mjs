const STATUS_TEXT = Object.freeze({ 200: 'OK', 201: 'Created', 204: 'No Content', 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 429: 'Too Many Requests', 500: 'Internal Server Error' });

/**
 * Turn a Playwright URL glob into a BiDi URL pattern and a matcher for the events it blocks.
 * @param {string | RegExp} url
 * @returns {{ pattern: object, test: (href: string) => boolean }}
 */
export function urlPattern (url) {
  if (url instanceof RegExp) {
    return { pattern: { type: 'pattern' }, test: (href) => url.test(href) };
  }
  if (!url.includes('*')) {
    return { pattern: { type: 'string', pattern: url }, test: (href) => href === url };
  }
  const parsed = new URL(url.replaceAll('**', 'x').replaceAll('*', 'x'));
  const regex = new RegExp(`^${url.split('**').map((part) => part.split('*').map((piece) => piece.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*')}$`);

  return { pattern: { type: 'pattern', protocol: parsed.protocol.replace(':', ''), hostname: parsed.hostname }, test: (href) => regex.test(href) };
}

class Request {
  constructor (event, body) {
    this.event = event;
    this.body = body;
  }

  url () {
    return this.event.request.url;
  }

  method () {
    return this.event.request.method;
  }

  headers () {
    return Object.fromEntries(this.event.request.headers.map(({ name, value }) => [name.toLowerCase(), value.value]));
  }

  postData () {
    return this.body;
  }

  postDataJSON () {
    return this.body ? JSON.parse(this.body) : null;
  }
}

export class Route {
  constructor (send, event, body) {
    this.send = send;
    this.id = event.request.request;
    this.req = new Request(event, body);
  }

  request () {
    return this.req;
  }

  async fulfill ({ status = 200, headers = {}, contentType, body = '', json } = {}) {
    const text = json === undefined ? (Buffer.isBuffer(body) ? body.toString('utf8') : String(body)) : JSON.stringify(json);
    const merged = { ...headers, ...(contentType ? { 'content-type': contentType } : {}), ...(json === undefined ? {} : { 'content-type': 'application/json' }) };
    await this.send('network.provideResponse', {
      request: this.id,
      statusCode: status,
      reasonPhrase: STATUS_TEXT[status] ?? 'OK',
      headers: Object.entries(merged).map(([name, value]) => ({ name, value: { type: 'string', value: String(value) } })),
      body: { type: 'string', value: text },
    });
  }

  async continue () {
    await this.send('network.continueRequest', { request: this.id });
  }

  async fallback () {
    await this.continue();
  }

  async abort () {
    await this.send('network.failRequest', { request: this.id });
  }
}

/**
 * Read a blocked request's body when Firefox collects it, or give null.
 * @param {Function} send
 * @param {string} request
 * @returns {Promise<string | null>}
 */
export async function requestBody (send, request) {
  try {
    const { bytes } = await send('network.getData', { dataType: 'request', request });

    return bytes.type === 'base64' ? Buffer.from(bytes.value, 'base64').toString('utf8') : bytes.value;
  } catch {
    return null;
  }
}
