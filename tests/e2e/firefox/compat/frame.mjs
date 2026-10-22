import { writeFile } from 'node:fs/promises';
import { ENGINE } from './engine.mjs';
import { fromFirefox, toFirefox } from './urls.mjs';

export const DEFAULT_TIMEOUT = 30_000;
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Turn a Playwright text matcher into one the page can rebuild.
 * @param {string | RegExp} text
 * @returns {object}
 */
const matcher = (text) => (text instanceof RegExp ? { re: text.source, flags: text.flags } : { s: String(text) });

/**
 * Turn locator options into resolution steps.
 * @param {object} [options]
 * @returns {Array<object>}
 */
function filterSteps ({ hasText, hasNotText, has, visible } = {}) {
  return [
    ...(hasText === undefined ? [] : [{ hasText: matcher(hasText) }]),
    ...(hasNotText === undefined ? [] : [{ hasNotText: matcher(hasNotText) }]),
    ...(has ? [{ has: has.spec }] : []),
    ...(visible === undefined ? [] : [{ visible }]),
  ];
}

/**
 * Match two Chromium habits tests lean on: synthetic paste and drop events keep their data, and API members can be stubbed.
 */
function matchChromium () {
  if (location.protocol === 'moz-extension:') {
    for (const root of [globalThis.chrome, globalThis.browser].filter(Boolean)) {
      for (const key of Object.keys(root)) {
        const value = root[key];
        if (value && typeof value === 'object' && Object.isFrozen(value) && Object.getOwnPropertyDescriptor(root, key)?.configurable) {
          Object.defineProperty(root, key, { value: { ...value }, configurable: true, enumerable: true, writable: true });
        }
      }
    }
  }
  if (window.__marginKeepsEventData) {
    return;
  }
  window.__marginKeepsEventData = true;
  for (const [name, key] of [['ClipboardEvent', 'clipboardData'], ['DragEvent', 'dataTransfer']]) {
    const Native = window[name];
    const Kept = function (type, init = {}) {
      const event = new Native(type, init);
      if (init[key]) {
        Object.defineProperty(event, key, { value: init[key] });
      }

      return event;
    };
    Kept.prototype = Native.prototype;
    window[name] = Kept;
  }
}

/**
 * Wrap a function or an expression so the page runs it with the engine and returns JSON.
 * @param {Function | string | null} user
 * @returns {string}
 */
function declaration (user) {
  const source = user === null ? 'null' : (typeof user === 'function' ? toFirefox(user.toString()) : `(() => (${toFirefox(user)}))`);
  const expression = typeof user === 'string';

  return `async (json, base) => {
    (${matchChromium})();
    const request = JSON.parse(json);
    const engine = (${ENGINE})();
    const user = ${source};
    const value = ${expression ? 'await user()' : 'await engine.run(request, base, user)'};
    return request.raw ? value : JSON.stringify({ v: value });
  }`;
}

export class Frame {
  constructor (browser, id) {
    this.browser = browser;
    this.id = id;
  }

  /** get: url */
  url () {
    return fromFirefox(this.browser.urlOf(this.id));
  }

  /** get: name */
  name () {
    return '';
  }

  /** get: page */
  page () {
    return this.browser.pageOf(this.id);
  }

  /** get: parentFrame */
  parentFrame () {
    const parent = this.browser.parentOf(this.id);

    return parent ? this.browser.frame(parent) : null;
  }

  /** get: childFrames */
  childFrames () {
    return this.browser.childrenOf(this.id).map((id) => this.browser.frame(id));
  }

  /** get: isDetached */
  isDetached () {
    return !this.browser.hasContext(this.id);
  }

  /**
   * Run one engine request in this frame and decode its JSON result.
   * @param {object} request
   * @param {{ user?: Function | string | null, base?: string | null }} [options]
   * @returns {Promise<any>}
   */
  async run (request, { user = null, base = null } = {}) {
    const reply = await this.call(request, { user, base });

    return fromFirefox(JSON.parse(reply.value).v);
  }

  /**
   * Run one engine request in this frame and return the remote value as BiDi gives it.
   * @param {object} request
   * @param {{ user?: Function | string | null, base?: string | null }} [options]
   * @returns {Promise<object>}
   */
  async raw (request, { user = null, base = null } = {}) {
    return this.call({ ...request, raw: true }, { user, base });
  }

  /**
   * Call the wrapped request through script.callFunction.
   * @param {object} request
   * @param {{ user: Function | string | null, base: string | null }} options
   * @returns {Promise<object>}
   */
  async call (request, { user, base }) {
    await this.browser.settled(this.id);
    if (this.browser.front && this.browser.topOf(this.id) !== this.browser.front && this.browser.pages.has(this.browser.topOf(this.id))) {
      await this.browser.keepTabsAwake();
    }
    const reply = await this.browser.send('script.callFunction', {
      functionDeclaration: declaration(user),
      arguments: [{ type: 'string', value: JSON.stringify(toFirefox(request)) }, base ? { sharedId: base } : { type: 'undefined' }],
      target: { context: this.id },
      awaitPromise: true,
      serializationOptions: { maxDomDepth: 0, maxObjectDepth: 1 },
    });
    if (reply.type === 'exception') {
      throw new Error(fromFirefox(reply.exceptionDetails.text));
    }

    return reply.result;
  }

  evaluate (fn, arg) {
    return this.run({ action: 'evalPage', arg }, { user: fn });
  }

  async evaluateHandle (fn, arg) {
    return { jsonValue: async () => this.evaluate(fn, arg), dispose: async () => {} };
  }

  locator (selector, options) {
    return new Locator(this, [{ css: selector }, ...filterSteps(options)]);
  }

  frameLocator (selector) {
    return new FrameLocator(this.locator(selector));
  }

  async $ (selector) {
    const node = await this.raw({ action: 'pick', spec: [{ css: selector }], state: 'attached' });

    return node.type === 'node' ? new ElementHandle(this, node.sharedId) : null;
  }

  async $$ (selector) {
    const nodes = await this.raw({ action: 'all', spec: [{ css: selector }] });

    return nodes.value.map((node) => new ElementHandle(this, node.sharedId));
  }

  $eval (selector, fn, arg) {
    return this.run({ action: 'evalFirst', spec: [{ css: selector }], selector, arg }, { user: fn });
  }

  $$eval (selector, fn, arg) {
    return this.run({ action: 'evalAll', spec: [{ css: selector }], arg }, { user: fn });
  }

  async waitForSelector (selector, { state = 'visible', timeout = DEFAULT_TIMEOUT } = {}) {
    return this.locator(selector).waitFor({ state, timeout, handle: true });
  }

  async waitForFunction (fn, arg, { timeout = DEFAULT_TIMEOUT, polling = 100 } = {}) {
    const until = Date.now() + timeout;
    let last = null;
    while (Date.now() < until) {
      const value = await this.evaluate(fn, arg).catch((error) => {
        last = error;

        return null;
      });
      if (value) {
        return { jsonValue: async () => value, dispose: async () => {} };
      }
      await sleep(typeof polling === 'number' ? polling : 100);
    }
    throw new Error(`Timeout ${timeout}ms exceeded waiting for function${last ? ` (last error: ${last.message})` : ''}`);
  }

  waitForTimeout (ms) {
    return sleep(ms);
  }

  async waitForLoadState () {
    await this.waitForFunction(() => document.readyState === 'complete', undefined, { timeout: DEFAULT_TIMEOUT });
  }

  content () {
    return this.evaluate(() => document.documentElement.outerHTML);
  }

  title () {
    return this.evaluate(() => document.title);
  }

  async setContent (html) {
    await this.evaluate((markup) => {
      document.open();
      document.write(markup);
      document.close();
    }, html);
  }
}

for (const name of ['click', 'dblclick', 'hover', 'fill', 'press', 'type', 'check', 'uncheck', 'focus', 'textContent', 'innerText', 'innerHTML', 'getAttribute', 'inputValue', 'isVisible', 'isHidden', 'isChecked', 'isDisabled', 'isEnabled', 'dispatchEvent', 'selectOption', 'setInputFiles']) {
  Frame.prototype[name] = function (selector, ...rest) {
    return this.locator(selector)[name](...rest);
  };
}

export class Locator {
  constructor (frame, spec, base = null, frameSource = null) {
    this.frame = frame;
    this.spec = spec;
    this.base = base;
    this.frameSource = frameSource;
  }

  derive (spec) {
    return new Locator(this.frame, spec, this.base, this.frameSource);
  }

  async ready () {
    if (!this.frame) {
      this.frame = await this.frameSource();
    }

    return this.frame;
  }

  /** get: description */
  get description () {
    return this.spec.map((step) => step.css ?? JSON.stringify(step)).join(' / ');
  }

  locator (selector, options) {
    return this.derive([...this.spec, { css: selector }, ...filterSteps(options)]);
  }

  filter (options) {
    return this.derive([...this.spec, ...filterSteps(options)]);
  }

  first () {
    return this.nth(0);
  }

  last () {
    return this.nth(-1);
  }

  nth (index) {
    return this.derive([...this.spec, { nth: index }]);
  }

  page () {
    return this.frame.page();
  }

  /**
   * Wait until the locator reaches a state, and return its element id for the element states.
   * @param {{ state?: string, timeout?: number }} [options]
   * @returns {Promise<string | boolean>}
   */
  async element ({ state = 'visible', timeout = DEFAULT_TIMEOUT } = {}) {
    await this.ready();
    const until = Date.now() + timeout;
    let lastError = null;
    while (Date.now() < until) {
      const reply = await this.frame.raw({ action: 'pick', spec: this.spec, state }, { base: this.base }).catch((error) => {
        lastError = error;

        return null;
      });
      if (reply?.type === 'node') {
        return reply.sharedId;
      }
      if (reply?.type === 'boolean' && reply.value) {
        return true;
      }
      await sleep(100);
    }
    throw new Error(`Timeout ${timeout}ms exceeded waiting for locator('${this.description}') to be ${state}${lastError ? `: ${lastError.message}` : ''}`);
  }

  async waitFor ({ state = 'visible', timeout = DEFAULT_TIMEOUT, handle = false } = {}) {
    const found = await this.element({ state, timeout });

    return handle && typeof found === 'string' ? new ElementHandle(this.frame, found) : null;
  }

  async act (action, arg, { state = 'attached', timeout = DEFAULT_TIMEOUT, user = null } = {}) {
    const id = await this.element({ state, timeout });
    if (['focus', 'fill', 'selectText'].includes(action)) {
      this.frame.page().focusFrame = this.frame.id;
    }

    return this.frame.run({ action, arg }, { base: id, user });
  }

  /**
   * Wait until the element can take a pointer action, then return its id.
   * @param {{ timeout?: number, force?: boolean, trial?: boolean }} [options]
   * @returns {Promise<string>}
   */
  async actionable ({ timeout = DEFAULT_TIMEOUT, force = false, enabled = true } = {}) {
    const until = Date.now() + timeout;
    const ALIGNS = [null, 'end', 'center', 'start'];
    let reason = '';
    for (let attempt = 0; Date.now() < until; attempt += 1) {
      const id = await this.element({ state: force ? 'attached' : 'visible', timeout: Math.max(until - Date.now(), 1) });
      const align = reason.startsWith('intercepted') ? ALIGNS[attempt % ALIGNS.length] : null;
      const check = await this.frame.run({ action: 'prepare', arg: { enabled: enabled && !force, hit: !force, align } }, { base: id }).catch((error) => ({ ready: false, reason: error.message }));
      if (check.ready || force) {
        return id;
      }
      reason = check.reason;
      await sleep(100);
    }
    throw new Error(`Timeout ${timeout}ms exceeded clicking locator('${this.description}'): ${reason}`);
  }

  async click (options = {}) {
    const id = await this.actionable(options);
    await this.frame.page().pointerOn(this.frame.id, id, { clicks: options.clickCount ?? 1, button: options.button, position: options.position, modifiers: options.modifiers });
  }

  async dblclick (options = {}) {
    await this.click({ ...options, clickCount: 2 });
  }

  async hover (options = {}) {
    const id = await this.actionable({ ...options, enabled: false });
    await this.frame.page().pointerOn(this.frame.id, id, { clicks: 0, position: options.position });
  }

  async fill (value, options = {}) {
    await this.act('fill', String(value), { state: 'visible', ...options });
  }

  async clear (options) {
    await this.fill('', options);
  }

  async focus (options) {
    await this.act('focus', null, options);
  }

  async blur (options) {
    await this.act('blur', null, options);
  }

  async press (key, options) {
    await this.act('focus', null, options);
    await this.frame.page().keyboard.press(key);
  }

  async type (text, options = {}) {
    await this.act('focus', null, options);
    await this.frame.page().keyboard.type(text, options);
  }

  async pressSequentially (text, options) {
    await this.type(text, options);
  }

  async check (options) {
    if (!await this.isChecked()) {
      await this.click(options);
    }
  }

  async uncheck (options) {
    if (await this.isChecked()) {
      await this.click(options);
    }
  }

  async setChecked (checked, options) {
    await (checked ? this.check(options) : this.uncheck(options));
  }

  textContent (options) {
    return this.act('text', null, options);
  }

  innerText (options) {
    return this.act('innerText', null, options);
  }

  innerHTML (options) {
    return this.act('innerHTML', null, options);
  }

  getAttribute (name, options) {
    return this.act('attr', name, options);
  }

  inputValue (options) {
    return this.act('value', null, options);
  }

  isChecked (options) {
    return this.act('checked', null, options);
  }

  isDisabled (options) {
    return this.act('disabled', null, options);
  }

  async isEnabled (options) {
    return !await this.isDisabled(options);
  }

  async isVisible () {
    await this.ready();
    if (this.base && !this.spec.length) {
      return this.frame.run({ action: 'visible' }, { base: this.base });
    }

    return this.frame.run({ action: 'anyVisible', spec: [...this.spec, { nth: 0 }] }, { base: this.base });
  }

  async isHidden () {
    return !await this.isVisible();
  }

  async count () {
    await this.ready();

    return this.frame.run({ action: 'count', spec: this.spec }, { base: this.base });
  }

  async all () {
    const total = await this.count();

    return Array.from({ length: total }, (unused, index) => this.nth(index));
  }

  async allTextContents () {
    return this.evaluateAll((elements) => elements.map((element) => element.textContent));
  }

  evaluate (fn, arg, options) {
    return this.act('eval', arg, { ...options, user: fn });
  }

  async evaluateAll (fn, arg) {
    await this.ready();

    return this.frame.run({ action: 'evalAll', spec: this.spec, arg }, { base: this.base, user: fn });
  }

  async dispatchEvent (type, init = {}, options) {
    await this.act('dispatch', { type, init }, options);
  }

  selectOption (values, options) {
    return this.act('select', values, options);
  }

  async scrollIntoViewIfNeeded (options) {
    await this.act('scroll', null, options);
  }

  async selectText (options) {
    await this.act('selectText', null, options);
  }

  async boundingBox (options) {
    const id = await this.element({ state: 'attached', ...options });
    const rect = await this.frame.run({ action: 'rect' }, { base: id });
    if (!rect.width && !rect.height) {
      return null;
    }
    const offset = await this.frame.page().frameOffset(this.frame.id);

    return { x: rect.x + offset.x, y: rect.y + offset.y, width: rect.width, height: rect.height };
  }

  async screenshot (options = {}) {
    await this.scrollIntoViewIfNeeded();
    const box = await this.boundingBox();

    return this.frame.page().screenshot({ ...options, clip: box });
  }

  async setInputFiles (files, options) {
    const id = await this.element({ state: 'attached', ...options });
    await this.frame.page().setFiles(this.frame.id, id, files);
  }

  async elementHandle (options) {
    return new ElementHandle(this.frame, await this.element({ state: 'attached', ...options }));
  }

  async contentFrame () {
    return (await this.elementHandle()).contentFrame();
  }
}

export class ElementHandle extends Locator {
  constructor (frame, sharedId) {
    super(frame, [], sharedId);
  }

  /** get: description */
  get description () {
    return `element ${this.base}`;
  }

  async element ({ state = 'attached', timeout = DEFAULT_TIMEOUT } = {}) {
    if (state === 'attached') {
      return this.base;
    }

    return super.element({ state, timeout });
  }

  asElement () {
    return this;
  }

  ownerFrame () {
    return this.frame;
  }

  async contentFrame () {
    const reply = await this.frame.raw({ action: 'window' }, { base: this.base });

    return reply.type === 'window' ? this.frame.browser.frame(reply.value.context) : null;
  }

  async $ (selector) {
    const node = await this.frame.raw({ action: 'pick', spec: [{ css: selector }], state: 'attached' }, { base: this.base });

    return node.type === 'node' ? new ElementHandle(this.frame, node.sharedId) : null;
  }

  async $$ (selector) {
    const nodes = await this.frame.raw({ action: 'all', spec: [{ css: selector }] }, { base: this.base });

    return nodes.value.map((node) => new ElementHandle(this.frame, node.sharedId));
  }

  $eval (selector, fn, arg) {
    return this.frame.run({ action: 'evalFirst', spec: [{ css: selector }], selector, arg }, { base: this.base, user: fn });
  }

  $$eval (selector, fn, arg) {
    return this.frame.run({ action: 'evalAll', spec: [{ css: selector }], arg }, { base: this.base, user: fn });
  }

  async waitForSelector (selector, { state = 'visible', timeout = DEFAULT_TIMEOUT } = {}) {
    return new Locator(this.frame, [{ css: selector }], this.base).waitFor({ state, timeout, handle: true });
  }

  async dispose () {}

  async jsonValue () {
    return {};
  }
}

export class FrameLocator {
  constructor (owner) {
    this.owner = owner;
  }

  locator (selector, options) {
    return new Locator(null, [{ css: selector }, ...filterSteps(options)], null, () => this.owner.contentFrame());
  }
}

/**
 * Save a screenshot buffer where Playwright would, relative to the working folder.
 * @param {string | undefined} path
 * @param {Buffer} buffer
 * @returns {Promise<Buffer>}
 */
export async function saveShot (path, buffer) {
  if (path) {
    await writeFile(path, buffer);
  }

  return buffer;
}
