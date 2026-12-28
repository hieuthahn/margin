import { ok } from '../harness.mjs';

const URL_A = 'https://site.test/a.txt';
const listing = (urls, extra = {}) => ({ url: 'https://site.test/', origin: 'https://site.test', loadingOrigin: '', images: [], files: urls.map((href) => ({ href, text: 'File', ext: 'txt' })), ...extra });
const page = { id: 1, url: 'https://site.test/' };
const fake = { read: null, getTab: null, reads: [] };
globalThis.location = new URL('https://panel.test/panel.html');
globalThis.chrome = {
  runtime: { id: 'test', getURL: (path) => path, getManifest: () => ({}) },
  storage: { onChanged: { addListener () {} }, local: { get: async () => ({}) } },
  tabs: { query: async () => [page], get: () => fake.getTab() },
  scripting: {
    executeScript: (injection) => {
      if (injection.func.name === 'fetchPageResource') {
        return Promise.resolve([{ frameId: 0, result: { dataUrl: 'data:text/plain,CONTENT', type: 'text/plain' } }]);
      }
      fake.reads.push(injection.target);

      return fake.read(injection.target);
    },
  },
};
const { openPageAttachments } = await import('../../../src/page-attachments.js');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const open = (read) => {
  Object.assign(fake, { read, getTab: async () => page, reads: [] });
  const controller = new AbortController();

  return { controller, opened: openPageAttachments(controller.signal) };
};

let every = Promise.withResolvers();
let { opened } = open((target) => (target.allFrames ? every.promise : Promise.resolve([{ frameId: 0, result: listing([URL_A]) }])));
let tools = await opened;
every.resolve([{ frameId: 0, result: listing([]) }]);
await wait(10);
let result = await tools.call({ url: URL_A });
ok('a late answer never replaces a newer one of the same frame', result.text.includes('CONTENT'), result.text);

every = Promise.withResolvers();
({ opened } = open((target) => {
  if (target.allFrames) {
    return every.promise;
  }

  return Promise.resolve([{ frameId: target.frameIds[0], result: listing(target.frameIds[0] === 5 ? [URL_A] : []) }]);
}));
tools = await opened;
const calling = tools.call({ url: URL_A });
await wait(50);
every.resolve([{ frameId: 0, result: listing([]) }, { frameId: 5, result: listing([], { loadingOrigin: 'https://site.test' }) }]);
result = await calling;
ok('a loading frame that shows up during a call is read too', result.text.includes('CONTENT'), result.text);

const SHARED = 'https://frame.test/shared.txt';
every = Promise.withResolvers();
({ opened } = open((target) => (target.allFrames ? every.promise : Promise.resolve([{ frameId: 0, result: listing([SHARED]) }]))));
tools = await opened;
const sharedCall = tools.call({ url: SHARED });
await wait(50);
every.resolve([{ frameId: 0, result: listing([SHARED]) }, { frameId: 5, result: listing([SHARED], { origin: 'https://frame.test' }) }]);
result = await sharedCall;
ok('a file the page links to is read through the frame of its own site that answers during the call', result.text.includes('CONTENT'), result.text);

let controller;
({ controller, opened } = open((target) => (target.allFrames ? Promise.resolve([{ frameId: 0, result: listing([URL_A], { loadingOrigin: 'https://site.test' }) }]) : new Promise(() => {}))));
tools = await opened;
const tab = Promise.withResolvers();
fake.getTab = () => tab.promise;
const stoppedAt = Date.now();
const ended = tools.call({ url: 'https://site.test/b.txt' }).then(() => {}, () => {}).then(() => Date.now() - stoppedAt);
controller.abort();
await wait(20);
tab.resolve(page);
const took = await ended;
ok('Stop pressed while the tab is looked up ends the call at once', took < 1000, took);

({ controller, opened } = open(() => new Promise(() => {})));
opened.catch(() => {});
await wait(20);
controller.abort();
await wait(1300);
ok('nothing reads the page after Stop', fake.reads.length === 1, JSON.stringify(fake.reads));
process.exit(0);
