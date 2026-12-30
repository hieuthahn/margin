import { EventEmitter, once } from 'node:events';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { sendPanelToken } from '../../panel-token-delivery.mjs';
import { DEFAULT_TIMEOUT, Frame, saveShot, sleep } from './frame.mjs';
import { FIREFOX_SCHEME, toFirefox } from './urls.mjs';

const KEYS = Object.freeze({
  Enter: '',
  Escape: '',
  Backspace: '',
  Tab: '',
  Delete: '',
  ArrowUp: '',
  ArrowDown: '',
  ArrowLeft: '',
  ArrowRight: '',
  End: '',
  Home: '',
  PageUp: '',
  PageDown: '',
  Shift: '',
  Control: '',
  Alt: '',
  Meta: '',
  ControlOrMeta: '',
  Space: ' ',
});
const BUTTONS = Object.freeze({ left: 0, middle: 1, right: 2 });

/**
 * Turn a Playwright key name into the WebDriver key value.
 * @param {string} name
 * @returns {string}
 */
function keyValue (name) {
  if (KEYS[name]) {
    return KEYS[name];
  }
  const code = /^(?:Key([A-Z])|Digit(\d))$/.exec(name);
  if (code) {
    return (code[1] ?? code[2]).toLowerCase();
  }

  return name;
}

/**
 * Split a Playwright chord such as Meta+Shift+a into its keys.
 * @param {string} chord
 * @returns {Array<string>}
 */
const chordKeys = (chord) => (chord.length > 1 && chord.endsWith('+') ? [...chord.slice(0, -2).split('+'), '+'] : chord.split('+')).map(keyValue);

class Keyboard {
  constructor (page) {
    this.page = page;
  }

  async perform (actions) {
    await this.page.browser.send('input.performActions', { context: this.page.inputFrame(), actions: [{ type: 'key', id: 'keyboard', actions }] }).catch((error) => {
      if (!/no such frame|Discarded/.test(error.message)) {
        throw error;
      }
    });
  }

  async press (chord, { delay = 0 } = {}) {
    const keys = chordKeys(chord);
    const pause = delay ? [{ type: 'pause', duration: delay }] : [];
    await this.perform([...keys.map((value) => ({ type: 'keyDown', value })), ...pause, ...[...keys].reverse().map((value) => ({ type: 'keyUp', value }))]);
  }

  async type (text, { delay = 0 } = {}) {
    const pause = delay ? [{ type: 'pause', duration: delay }] : [];
    const actions = [...text].flatMap((char) => {
      const value = char === '\n' ? KEYS.Enter : char;

      return [{ type: 'keyDown', value }, { type: 'keyUp', value }, ...pause];
    });
    if (actions.length) {
      await this.perform(actions);
    }
  }

  async down (key) {
    await this.perform([{ type: 'keyDown', value: keyValue(key) }]);
  }

  async up (key) {
    await this.perform([{ type: 'keyUp', value: keyValue(key) }]);
  }

  async insertText (text) {
    await this.page.browser.frame(this.page.inputFrame()).evaluate((value) => document.execCommand('insertText', false, value), text);
  }
}

class Mouse {
  constructor (page) {
    this.page = page;
    this.x = 0;
    this.y = 0;
  }

  perform (actions) {
    return this.page.browser.send('input.performActions', { context: this.page.top, actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions }] });
  }

  async move (x, y, { steps = 1 } = {}) {
    const fromX = this.x;
    const fromY = this.y;
    const moves = Array.from({ length: Math.max(1, steps) }, (unused, index) => {
      const share = (index + 1) / Math.max(1, steps);

      return { type: 'pointerMove', x: Math.round(fromX + (x - fromX) * share), y: Math.round(fromY + (y - fromY) * share), origin: 'viewport' };
    });
    await this.perform(moves);
    this.x = x;
    this.y = y;
  }

  async down ({ button = 'left' } = {}) {
    await this.perform([{ type: 'pointerDown', button: BUTTONS[button] }]);
  }

  async up ({ button = 'left' } = {}) {
    await this.perform([{ type: 'pointerUp', button: BUTTONS[button] }]);
  }

  async click (x, y, { button = 'left', clickCount = 1, delay = 0 } = {}) {
    await this.move(x, y);
    const press = [{ type: 'pointerDown', button: BUTTONS[button] }, ...(delay ? [{ type: 'pause', duration: delay }] : []), { type: 'pointerUp', button: BUTTONS[button] }];
    await this.perform(Array.from({ length: clickCount }, () => press).flat());
  }

  async dblclick (x, y, options = {}) {
    await this.click(x, y, { ...options, clickCount: 2 });
  }

  async wheel (deltaX, deltaY) {
    await this.page.browser.send('input.performActions', { context: this.page.top, actions: [{ type: 'wheel', id: 'wheel', actions: [{ type: 'scroll', x: Math.round(this.x), y: Math.round(this.y), deltaX, deltaY, origin: 'viewport' }] }] });
  }
}

class Dialog {
  constructor (page, event) {
    this.page = page;
    this.event = event;
  }

  message () {
    return this.event.message;
  }

  type () {
    return this.event.type;
  }

  defaultValue () {
    return this.event.defaultValue ?? '';
  }

  accept (promptText) {
    return this.page.browser.send('browsingContext.handleUserPrompt', { context: this.event.context, accept: true, ...(promptText === undefined ? {} : { userText: promptText }) });
  }

  dismiss () {
    return this.page.browser.send('browsingContext.handleUserPrompt', { context: this.event.context, accept: false });
  }
}

class ConsoleMessage {
  constructor (entry) {
    this.entry = entry;
  }

  type () {
    return { warn: 'warning' }[this.entry.method] ?? this.entry.method ?? this.entry.level;
  }

  text () {
    return this.entry.text ?? '';
  }

  args () {
    return [];
  }

  location () {
    const frame = this.entry.stackTrace?.callFrames?.[0];

    return { url: frame?.url ?? '', lineNumber: frame?.lineNumber ?? 0, columnNumber: frame?.columnNumber ?? 0 };
  }
}

export class Page extends EventEmitter {
  constructor (browser, top) {
    super();
    this.browser = browser;
    this.top = top;
    this.main = top;
    this.focusFrame = null;
    this.closed = false;
    this.viewport = null;
    this.keyboard = new Keyboard(this);
    this.mouse = new Mouse(this);
  }

  context () {
    return this.browser.context;
  }

  mainFrame () {
    return this.browser.frame(this.main);
  }

  frames () {
    return [this.main, ...this.browser.descendants(this.main)].map((id) => this.browser.frame(id));
  }

  url () {
    return this.mainFrame().url();
  }

  isClosed () {
    return this.closed;
  }

  inputFrame () {
    return this.focusFrame && this.browser.hasContext(this.focusFrame) ? this.focusFrame : this.main;
  }

  /**
   * Open a URL, framing extension pages inside a web page because WebDriver BiDi refuses to script them at the top level.
   * @param {string} url
   * @returns {Promise<null>}
   */
  async goto (url) {
    const target = await this.withPanelToken(toFirefox(url));
    this.focusFrame = null;
    if (!target.startsWith(FIREFOX_SCHEME)) {
      await this.browser.send('browsingContext.navigate', { context: this.top, url: target, wait: 'complete' });
      this.main = this.top;

      return null;
    }
    const direct = new URL(target).pathname === '/panel.html' && new URL(target).searchParams.has('embedded');
    const host = direct ? target : `${FIREFOX_SCHEME}${new URL(target).host}/panel.html?embedded=1&tab=0&token=none`;
    await this.browser.send('browsingContext.navigate', { context: this.top, url: `${this.browser.bootBase}/host?src=${encodeURIComponent(host)}`, wait: 'complete' });
    const hostFrame = await this.browser.waitChild(this.top, (url) => url.startsWith(FIREFOX_SCHEME));
    await this.browser.frame(this.top).evaluate(() => document.querySelector('iframe').focus());
    if (direct) {
      this.main = hostFrame;
    } else {
      await this.browser.frame(hostFrame).waitForFunction(() => location.protocol === 'moz-extension:' && document.readyState === 'complete');
      await this.browser.frame(hostFrame).evaluate(`(() => {
        ${sendPanelToken}
        const frame = document.createElement('iframe');
        frame.addEventListener('load', () => sendPanelToken(frame));
        frame.src = ${JSON.stringify(target)};
        frame.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;border:0;z-index:2147483647;background:Canvas';
        document.documentElement.append(frame);
        frame.focus();
      })()`);
      this.main = await this.browser.waitChild(hostFrame, (url) => url.startsWith(FIREFOX_SCHEME));
    }
    await this.mainFrame().waitForFunction(() => location.protocol === 'moz-extension:' && document.readyState === 'complete');

    return null;
  }

  /**
   * Arm a token for a panel opened as a page, since Firefox can show it only framed and a framed panel needs one.
   * @param {string} url
   * @returns {Promise<string>}
   */
  async withPanelToken (url) {
    if (!url.startsWith(FIREFOX_SCHEME) || new URL(url).pathname !== '/panel.html' || new URL(url).searchParams.has('token')) {
      return url;
    }
    const address = new URL(url);
    const token = `adapter-${Date.now()}`;
    await this.browser.context.worker.evaluate(({ key, tab }) => chrome.storage.session.set({ [key]: { tab, at: Date.now() } }), { key: `panelToken:${token}`, tab: Number(address.searchParams.get('tab')) });
    address.searchParams.set('token', token);

    return address.href;
  }

  async reload () {
    if (this.main === this.top) {
      await this.browser.send('browsingContext.reload', { context: this.top, wait: 'complete' });

      return null;
    }
    const before = await this.mainFrame().evaluate(() => performance.timeOrigin);
    await this.mainFrame().evaluate(() => setTimeout(() => location.reload(), 0));
    await this.mainFrame().waitForFunction((origin) => performance.timeOrigin !== origin && document.readyState === 'complete', before);

    return null;
  }

  async addInitScript (script, arg) {
    const source = typeof script === 'function' ? `() => { (${script})(${JSON.stringify(arg)}); }` : `() => { ${script.content ?? script} }`;
    await this.browser.send('script.addPreloadScript', { functionDeclaration: source, contexts: [this.top] });
  }

  async bringToFront () {
    await this.browser.send('browsingContext.activate', { context: this.top });
    this.browser.front = this.top;
    await this.browser.keepTabsAwake();
  }

  async close () {
    if (!this.closed) {
      this.closed = true;
      await this.browser.send('browsingContext.close', { context: this.top }).catch(() => {});
      this.emit('close', this);
    }
  }

  async setViewportSize (size) {
    this.viewport = size;
    await this.browser.send('browsingContext.setViewport', { context: this.top, viewport: size, ...(this.browser.scale ? { devicePixelRatio: this.browser.scale } : {}) });
  }

  viewportSize () {
    return this.viewport;
  }

  async emulateMedia (options) {
    await this.browser.emulateMedia(options);
  }

  waitForTimeout (ms) {
    return sleep(ms);
  }

  async waitForEvent (name, options = {}) {
    const predicate = typeof options === 'function' ? options : options.predicate;
    const timeout = options.timeout ?? DEFAULT_TIMEOUT;
    const signal = AbortSignal.timeout(timeout);
    for (;;) {
      const [value] = await once(this, name, { signal });
      if (!predicate || await predicate(value)) {
        return value;
      }
    }
  }

  async screenshot ({ path, clip, fullPage } = {}) {
    const box = clip ? { type: 'box', x: clip.x, y: clip.y, width: clip.width, height: clip.height } : undefined;
    const shot = await this.browser.send('browsingContext.captureScreenshot', { context: this.top, origin: fullPage ? 'document' : 'viewport', ...(box ? { clip: box } : {}) });

    return saveShot(path, Buffer.from(shot.data, 'base64'));
  }

  /**
   * Move the pointer onto an element and press it the way a person does, through WebDriver input.
   * @param {string} frameId
   * @param {string} sharedId
   * @param {{ clicks?: number, button?: string, position?: { x: number, y: number }, modifiers?: Array<string> }} options
   * @returns {Promise<void>}
   */
  async pointerOn (frameId, sharedId, { clicks = 1, button = 'left', position, modifiers = [] } = {}) {
    this.focusFrame = frameId;
    let x = 0;
    let y = 0;
    if (position) {
      const rect = await this.browser.frame(frameId).run({ action: 'rect' }, { base: sharedId });
      x = Math.round(position.x - rect.width / 2);
      y = Math.round(position.y - rect.height / 2);
    }
    const press = [{ type: 'pointerDown', button: BUTTONS[button ?? 'left'] }, { type: 'pointerUp', button: BUTTONS[button ?? 'left'] }];
    const pointer = { type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pointerMove', x, y, origin: { type: 'element', element: { sharedId } } }, ...Array.from({ length: clicks }, () => press).flat()] };
    const keys = modifiers.map(keyValue);
    for (const value of keys) {
      await this.browser.send('input.performActions', { context: frameId, actions: [{ type: 'key', id: 'keyboard', actions: [{ type: 'keyDown', value }] }] });
    }
    await this.browser.send('input.performActions', { context: frameId, actions: [pointer] });
    for (const value of keys.reverse()) {
      await this.browser.send('input.performActions', { context: frameId, actions: [{ type: 'key', id: 'keyboard', actions: [{ type: 'keyUp', value }] }] });
    }
  }

  /**
   * Find where a frame sits in the page viewport, so boxes match Playwright's page coordinates.
   * @param {string} frameId
   * @returns {Promise<{ x: number, y: number }>}
   */
  async frameOffset (frameId) {
    const parent = this.browser.parentOf(frameId);
    if (!parent || frameId === this.main) {
      return { x: 0, y: 0 };
    }
    const owner = this.browser.frame(parent);
    const url = this.browser.urlOf(frameId);
    const rect = await owner.evaluate((src) => {
      const frames = [...document.querySelectorAll('iframe, frame')];
      const found = frames.find((frame) => frame.src === src) ?? frames.find((frame) => src.startsWith(frame.src.split('#')[0])) ?? frames[0];
      const box = found?.getBoundingClientRect();

      return box ? { x: box.x + found.clientLeft, y: box.y + found.clientTop } : { x: 0, y: 0 };
    }, url);
    const above = await this.frameOffset(parent);

    return { x: rect.x + above.x, y: rect.y + above.y };
  }

  async setFiles (frameId, sharedId, files) {
    const list = [files].flat();
    const dir = list.some((file) => typeof file !== 'string') ? await mkdtemp(join(tmpdir(), 'margin-ff-files-')) : '';
    const paths = await Promise.all(list.map(async (file) => {
      if (typeof file === 'string') {
        return resolve(file);
      }
      const path = join(dir, file.name);
      await writeFile(path, file.buffer);

      return path;
    }));
    await this.browser.send('input.setFiles', { context: frameId, element: { sharedId }, files: paths });
  }

  dialog (event) {
    const dialog = new Dialog(this, event);
    if (this.listenerCount('dialog')) {
      this.emit('dialog', dialog);
    } else {
      dialog.dismiss().catch(() => {});
    }
  }

  log (entry) {
    if (entry.type === 'javascript') {
      const error = new Error(entry.text?.replace(/^(Uncaught )?(\w*Error): /, '') ?? '');
      error.stack = entry.text;
      this.emit('pageerror', error);
      this.browser.context.emit('weberror', { page: () => this, error: () => error });
    } else {
      this.emit('console', new ConsoleMessage(entry));
    }
  }
}

for (const name of ['evaluate', 'evaluateHandle', 'locator', 'frameLocator', '$', '$$', '$eval', '$$eval', 'waitForSelector', 'waitForFunction', 'waitForLoadState', 'content', 'title', 'setContent', 'click', 'dblclick', 'hover', 'fill', 'press', 'type', 'check', 'uncheck', 'focus', 'textContent', 'innerText', 'innerHTML', 'getAttribute', 'inputValue', 'isVisible', 'isHidden', 'isChecked', 'isDisabled', 'isEnabled', 'dispatchEvent', 'selectOption', 'setInputFiles']) {
  Page.prototype[name] = function (...args) {
    return Frame.prototype[name].apply(this.mainFrame(), args);
  };
}
