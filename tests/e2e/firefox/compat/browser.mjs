import { EventEmitter, once } from 'node:events';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { contextOf, startSession } from '../bidi.mjs';
import { deliverPanelTokens } from '../../panel-token-delivery.mjs';
import { BROWSERS, EXT_ID, UUID, browserName } from '../harness.mjs';
import { DEFAULT_TIMEOUT, Frame, sleep } from './frame.mjs';
import { Download } from './download.mjs';
import { Page } from './page.mjs';
import { Route, requestBody, urlPattern } from './route.mjs';
import { FIREFOX_SCHEME } from './urls.mjs';

const EVENTS = ['browsingContext.contextCreated', 'browsingContext.contextDestroyed', 'browsingContext.navigationStarted', 'browsingContext.fragmentNavigated', 'browsingContext.historyUpdated', 'browsingContext.domContentLoaded', 'browsingContext.load', 'browsingContext.userPromptOpened', 'browsingContext.navigationFailed', 'log.entryAdded'];
const SCHEMES = Object.freeze({ dark: 0, light: 1, 'no-preference': 1 });
const escapeAttribute = (text) => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;');

/**
 * Serve the web pages that frame extension pages, since BiDi refuses to script them as top-level tabs.
 * @returns {Promise<import('node:http').Server>}
 */
function startHostServer () {
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const src = url.pathname === '/sw' ? `${FIREFOX_SCHEME}${UUID}/panel.html?embedded=1&tab=0&token=none` : url.searchParams.get('src') ?? 'about:blank';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><title>host</title><style>html,body{margin:0;height:100%;overflow:hidden}iframe{position:fixed;inset:0;width:100%;height:100%;border:0}</style><iframe src="${escapeAttribute(src)}"></iframe>`);
  });

  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

export class Browser {
  constructor ({ session, server, scale, viewport }) {
    this.session = session;
    this.send = session.send;
    this.server = server;
    this.scale = scale;
    this.viewport = viewport;
    this.bootBase = `http://127.0.0.1:${server.address().port}`;
    this.contexts = new Map();
    this.frames = new Map();
    this.pages = new Map();
    this.hidden = new Set();
    this.creating = Promise.resolve();
    this.context = null;
    this.ui = null;
    this.routes = [];
    this.downloads = new Map();
  }

  async intercepted (event) {
    const route = this.routes.find((candidate) => event.intercepts?.includes(candidate.intercept) && candidate.test(event.request.url));
    if (!route) {
      await this.send('network.continueRequest', { request: event.request.request }).catch(() => {});

      return;
    }
    const body = await requestBody(this.send, event.request.request);
    await route.handler(new Route(this.send, event, body));
  }

  async settled (id) {
    while (Date.now() - (this.contexts.get(id)?.navigatingSince || 0) < 3000) {
      await sleep(50);
    }
  }

  hasContext (id) {
    return this.contexts.has(id);
  }

  urlOf (id) {
    return this.contexts.get(id)?.url ?? '';
  }

  parentOf (id) {
    return this.contexts.get(id)?.parent ?? null;
  }

  childrenOf (id) {
    return [...this.contexts.values()].filter((node) => node.parent === id).map((node) => node.id);
  }

  descendants (id) {
    return this.childrenOf(id).flatMap((child) => [child, ...this.descendants(child)]);
  }

  async waitChild (parent, matches, timeout = DEFAULT_TIMEOUT) {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      const found = this.childrenOf(parent).find((id) => matches(this.urlOf(id)));
      if (found) {
        return found;
      }
      await sleep(50);
    }
    throw new Error(`no frame under ${parent} loaded in ${timeout}ms`);
  }

  topOf (id) {
    let current = id;
    while (this.parentOf(current)) {
      current = this.parentOf(current);
    }

    return current;
  }

  frame (id) {
    if (!this.frames.has(id)) {
      this.frames.set(id, new Frame(this, id));
    }

    return this.frames.get(id);
  }

  pageOf (id) {
    return this.pages.get(this.topOf(id)) ?? null;
  }

  remember ({ context, parent = null, url = '' }) {
    this.contexts.set(context, { id: context, parent, url });
  }

  async loadTree () {
    const { contexts } = await this.send('browsingContext.getTree', {});
    const walk = (node, parent) => {
      this.remember({ context: node.context, parent, url: node.url });
      (node.children ?? []).forEach((child) => walk(child, node.context));
    };
    contexts.forEach((node) => walk(node, null));

    return contexts.map((node) => node.context);
  }

  /**
   * Keep the frame tree and URLs current, and route prompts and logs to their page.
   * @param {{ method: string, params: object }} event
   */
  handle ({ method, params }) {
    if (method === 'browsingContext.contextCreated') {
      this.remember(params);
      if (!params.parent) {
        this.adopt(params.context);
      }
    } else if (method === 'browsingContext.contextDestroyed') {
      [params.context, ...this.descendants(params.context)].forEach((id) => this.contexts.delete(id));
      const page = this.pages.get(params.context);
      if (page && !page.closed) {
        page.closed = true;
        page.emit('close', page);
      }
    } else if (method === 'network.beforeRequestSent') {
      if (params.isBlocked) {
        this.intercepted(params).catch((error) => console.error(`[firefox adapter] route: ${error.stack}`));
      }
    } else if (method === 'browsingContext.downloadWillBegin') {
      this.downloads.set(params.navigation, new Download(params));
      this.pageOf(params.context)?.emit('download', this.downloads.get(params.navigation));
    } else if (method === 'browsingContext.downloadEnd') {
      this.downloads.get(params.navigation)?.finish(params);
    } else if (method === 'log.entryAdded') {
      this.pageOf(params.source?.context)?.log(params);
    } else if (method === 'browsingContext.userPromptOpened') {
      this.pageOf(params.context)?.dialog(params);
    } else if (params.url !== undefined && this.contexts.has(params.context)) {
      const node = this.contexts.get(params.context);
      node.url = params.url;
      if (method === 'browsingContext.navigationStarted') {
        node.navigatingSince = Date.now();
      } else if (method !== 'browsingContext.historyUpdated') {
        node.navigatingSince = 0;
      }
    }
  }

  async adopt (id) {
    await this.creating;
    await sleep(0);
    if (this.pages.has(id) || this.hidden.has(id) || !this.contexts.has(id)) {
      return;
    }
    const page = new Page(this, id);
    this.pages.set(id, page);
    await this.keepTabsAwake().catch(() => {});
    this.context.emit('page', page);
  }

  async create (type, hide = false) {
    let finish;
    const previous = this.creating;
    this.creating = new Promise((resolve) => {
      finish = resolve;
    });
    await previous;
    try {
      const reference = [...this.pages.values()].find((page) => !page.closed)?.top;
      const { context } = await this.send('browsingContext.create', { type, ...(type === 'tab' && reference ? { referenceContext: reference } : {}) })
        .catch((error) => (hide && type === 'window' ? this.send('browsingContext.create', { type: 'tab', background: true }) : Promise.reject(error)));
      this.remember({ context });
      if (hide) {
        this.hidden.add(context);

        return context;
      }
      const page = new Page(this, context);
      this.pages.set(context, page);

      return page;
    } finally {
      finish();
    }
  }

  /**
   * Keep background tabs rendering, since Firefox pauses animation frames there while Chromium under Playwright does not.
   */
  async keepTabsAwake () {
    await this.privileged(() => {
      for (const win of Services.wm.getEnumerator('navigator:browser')) {
        for (const tab of win.gBrowser.tabs) {
          try {
            tab.linkedBrowser.browsingContext.isActive = true;
            tab.linkedBrowser.renderLayers = true;
          } catch {
            // noop
          }
        }
      }
    });
  }

  async prune () {
    const { contexts } = await this.send('browsingContext.getTree', { maxDepth: 0 });
    const live = new Set(contexts.map((node) => node.context));
    for (const [id, page] of this.pages) {
      if (!live.has(id)) {
        page.closed = true;
        this.pages.delete(id);
      }
    }
  }

  async privileged (fn, ...args) {
    return this.ui.evaluate(fn, ...args);
  }

  async setPrefs (prefs) {
    await this.privileged((values) => {
      for (const [name, value] of Object.entries(values)) {
        if (typeof value === 'boolean') {
          Services.prefs.setBoolPref(name, value);
        } else if (typeof value === 'number') {
          Services.prefs.setIntPref(name, value);
        } else {
          Services.prefs.setStringPref(name, value);
        }
      }
    }, prefs);
  }

  async emulateMedia ({ colorScheme, reducedMotion } = {}) {
    await this.setPrefs({
      ...(colorScheme === undefined ? {} : { 'layout.css.prefers-color-scheme.content-override': SCHEMES[colorScheme ?? 'light'] }),
      ...(reducedMotion === undefined ? {} : { 'ui.prefersReducedMotion': reducedMotion === 'reduce' ? 1 : 0 }),
    });
  }
}

export class BrowserContext extends EventEmitter {
  constructor (browser) {
    super();
    this.browser = browser;
    browser.context = this;
    this.worker = null;
  }

  pages () {
    return [...this.browser.pages.values()].filter((page) => !page.closed);
  }

  async newPage () {
    const page = await this.browser.create('tab');
    await page.setViewportSize(this.browser.viewport);
    await page.bringToFront();

    return page;
  }

  serviceWorkers () {
    return [this.worker];
  }

  backgroundPages () {
    return [];
  }

  async waitForEvent (name, options = {}) {
    if (name === 'serviceworker') {
      return this.worker;
    }
    const predicate = typeof options === 'function' ? options : options.predicate;
    const signal = AbortSignal.timeout(options.timeout ?? DEFAULT_TIMEOUT);
    for (;;) {
      const [value] = await once(this, name, { signal });
      if (!predicate || await predicate(value)) {
        return value;
      }
    }
  }

  async addInitScript (script, arg) {
    const source = typeof script === 'function' ? `() => { (${script})(${JSON.stringify(arg)}); }`
      : `() => { ${typeof script === 'string' ? script : script.content ?? await readFile(script.path, 'utf8')} }`;
    await this.browser.send('script.addPreloadScript', { functionDeclaration: source });
  }

  async route (url, handler) {
    const { pattern, test } = urlPattern(url);
    if (!this.browser.routes.length) {
      await this.browser.send('session.subscribe', { events: ['network.beforeRequestSent'] });
      await this.browser.send('network.addDataCollector', { dataTypes: ['request'], maxEncodedDataSize: 10_000_000 }).catch(() => {});
    }
    const { intercept } = await this.browser.send('network.addIntercept', { phases: ['beforeRequestSent'], urlPatterns: [pattern] });
    this.browser.routes.push({ intercept, test, handler });
  }

  async grantPermissions () {}

  async clearCookies () {}

  setDefaultTimeout () {}

  async close () {
    await this.browser.session.close();
    this.browser.server.close();
    this.emit('close', this);
  }
}

/**
 * Give the frame that stands in for the service worker the two calls tests make there and frames lack: getAll, and page scripts passed as copies.
 */
function standInForWorker () {
  const original = chrome.scripting.executeScript;
  const byName = async (injection) => {
    const reply = await chrome.runtime.sendMessage({ type: 'margin:frame-api', path: 'scripting.executeScript', args: [{ ...injection, func: injection.func.name }] });
    if (reply?.error) {
      throw new Error(reply.error);
    }

    return reply?.value;
  };
  const executeScript = (injection) => original(injection).catch((error) => (injection.func?.name && /own page scripts/.test(error.message) ? byName(injection) : Promise.reject(error)));
  const getAll = async () => globalThis.marginGrantedPermissions;
  const real = globalThis.chrome;
  const namespace = (base, extra) => new Proxy({}, { get: (target, key) => (key in extra ? extra[key] : base[key]) });
  const overrides = { scripting: namespace(real.scripting, { executeScript }), permissions: namespace(real.permissions, { getAll }) };
  globalThis.chrome = new Proxy({}, { get: (target, key) => overrides[key] ?? real[key], has: (target, key) => key in real });
}

/**
 * Start Firefox or Zen with Margin, in the shape of Playwright's chromium.launchPersistentContext.
 * @param {string} userDataDir
 * @param {{ viewport?: object, locale?: string, colorScheme?: string, reducedMotion?: string, deviceScaleFactor?: number, env?: object, args?: Array<string> }} [options]
 * @returns {Promise<BrowserContext>}
 */
export async function launchPersistentContext (userDataDir, { viewport = { width: 1280, height: 720 }, locale = 'en-US', colorScheme = 'light', reducedMotion = 'no-preference', deviceScaleFactor, env, args = [] } = {}) {
  const extPath = args.find((arg) => arg.startsWith('--load-extension='))?.split('=')[1] ?? '';
  const { distDir, extDir } = await import('./paths.mjs');
  const grant = extPath !== distDir;
  const server = await startHostServer();
  const downloadDir = await mkdtemp(join(tmpdir(), 'margin-ff-downloads-'));
  const session = await startSession({
    binary: BROWSERS[browserName],
    prefs: {
      'extensions.webextensions.uuids': JSON.stringify({ [EXT_ID]: UUID }),
      'extensions.webextensions.keepUuidOnUninstall': true,
      'extensions.webextensions.keepStorageOnUninstall': true,
      'xpinstall.signatures.required': false,
      'intl.accept_languages': `${locale}, ${locale.split('-')[0]}`,
      'layout.css.prefers-color-scheme.content-override': SCHEMES[colorScheme ?? 'light'],
      'ui.prefersReducedMotion': reducedMotion === 'reduce' ? 1 : 0,
      'layout.throttled_frame_rate': 60,
      'dom.min_background_timeout_value': 4,
      'dom.min_background_timeout_value_without_budget_throttling': 4,
      'dom.timeout.enable_budget_timer_throttling': false,
      'browser.download.dir': downloadDir,
      'browser.download.folderList': 2,
      'browser.download.useDownloadDir': true,
      'browser.download.always_ask_before_handling_new_types': false,
      'browser.download.start_downloads_in_tmp_dir': false,
    },
    env: { ...process.env, ...env },
    args: userDataDir ? ['-profile', userDataDir] : [],
    capabilities: { unhandledPromptBehavior: { default: 'ignore' } },
  });
  const browser = new Browser({ session, server, scale: deviceScaleFactor, viewport });
  const context = new BrowserContext(browser);
  await context.addInitScript(deliverPanelTokens);
  session.on((event) => {
    try {
      browser.handle(event);
    } catch (error) {
      console.error(`[firefox adapter] ${event.method}: ${error.stack}`);
    }
  });
  await session.send('session.subscribe', { events: EVENTS });
  await session.send('session.subscribe', { events: ['browsingContext.downloadWillBegin', 'browsingContext.downloadEnd'] }).catch(() => {});
  const { contexts: [chromeWindow] } = await session.send('browsingContext.getTree', { 'moz:scope': 'chrome' });
  browser.ui = contextOf(session.send, chromeWindow.context);
  await session.send('webExtension.install', { extensionData: { type: 'path', path: grant ? extDir : distDir } });
  if (grant) {
    await browser.privileged(async (id) => {
      const { ExtensionPermissions } = ChromeUtils.importESModule('resource://gre/modules/ExtensionPermissions.sys.mjs');
      const { ExtensionParent } = ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
      const extension = ExtensionParent.GlobalManager.getExtension(id);
      await ExtensionPermissions.add(id, { origins: ['<all_urls>'], permissions: [] }, extension);
      await ExtensionPermissions.add(id, { origins: [], permissions: ['tabGroups'] }, extension).catch(() => {});
    }, EXT_ID);
  }
  const tops = await browser.loadTree();
  tops.forEach((id) => browser.pages.set(id, new Page(browser, id)));
  const swTop = await browser.create('window', true);
  await session.send('browsingContext.navigate', { context: swTop, url: `${browser.bootBase}/sw`, wait: 'complete' });
  const swFrame = browser.frame(await browser.waitChild(swTop, (url) => url.startsWith(FIREFOX_SCHEME)));
  await swFrame.waitForFunction(() => typeof chrome?.tabs?.query === 'function' && typeof chrome?.storage?.local?.get === 'function');
  await swFrame.evaluate(standInForWorker);
  const grantedPermissions = () => browser.privileged((id) => {
    const { ExtensionParent } = ChromeUtils.importESModule('resource://gre/modules/ExtensionParent.sys.mjs');
    const extension = ExtensionParent.GlobalManager.getExtension(id);

    return { permissions: [...extension.permissions].filter((name) => !name.includes(':') && !name.startsWith('<')), origins: extension.allowedOrigins.patterns.map((pattern) => pattern.pattern).filter((origin) => !origin.startsWith('moz-extension:')) };
  }, EXT_ID);
  context.worker = {
    url: () => `chrome-extension://${UUID}/background.js`,
    async evaluate (fn, arg) {
      await swFrame.evaluate((granted) => {
        globalThis.marginGrantedPermissions = granted;
      }, await grantedPermissions());

      return swFrame.evaluate(fn, arg);
    },
    frame: swFrame,
  };
  await browser.prune();
  for (const page of context.pages()) {
    await page.setViewportSize(viewport);
    await page.bringToFront();
  }

  return context;
}
