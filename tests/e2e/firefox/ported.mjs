import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { repoDir } from '../paths.mjs';
import { BROWSERS, UUID } from './harness.mjs';
import { prepareExtension } from './prepare.mjs';

const e2eDir = `${repoDir}/tests/e2e`;
const portedDir = new URL('./.ported/', import.meta.url).pathname;
const outDir = `${portedDir}out/`;
const args = process.argv.slice(2);
const names = args.filter((arg) => !arg.startsWith('--'));
const option = (name) => args.find((arg) => arg.startsWith(`--${name}=`))?.split('=')[1];
const browser = option('browser') ?? 'deved';
const jobs = Number(option('jobs') ?? 3);
const timeout = 240_000;
const CHROME_ID = 'ddagmfenmpnjdoaaanejonjeafdoflka';
const SKIPPED = Object.freeze({
  'attach-slow-frame': 'needs a Chrome profile that carries its own native host',
  bridge: 'needs a Chrome profile that carries its own native host',
  local: 'needs a Chrome profile that carries its own native host',
  'switch-silent-cli': 'needs a Chrome profile that carries its own native host',
  'switch-old-host': 'needs a Chrome profile that carries its own native host',
  'cli-action-once': 'needs a Chrome profile that carries its own native host',
  'import-local-skills': 'needs a Chrome profile that carries its own native host',
  'codex-images': 'needs a Chrome profile that carries its own native host',
  tools: 'needs a Chrome profile that carries its own native host',
  framerelay: 'Chrome only: it strips Chrome APIs to stand in for Firefox, which the Firefox suites cover directly',
  'history-during-restore': 'slows the claim of a chat with a preload script, whose changes do not reach the reloaded panel on Firefox',
  pushmode: 'Chrome only: it drives the native chrome.sidePanel through a raw DevTools client, while the Firefox suite pushmode covers sidebarAction',
  'sidepanel-hidden-reopen': 'Chrome only: it drives the native chrome.sidePanel through a raw DevTools client',
  'sidepanel-hidden-mode': 'Chrome only: it drives the native chrome.sidePanel through a raw DevTools client',
  'floating-after-sidebar': 'Chrome only: it drives the native chrome.sidePanel through a raw DevTools client',
  'sidepanel-floating-sync': 'Chrome only: it drives the native chrome.sidePanel through a raw DevTools client',
  'sidepanel-browser-close': 'Chrome only: it drives the native chrome.sidePanel through a raw DevTools client',
  'sidepanel-slow-reload': 'Chrome only: it drives the native chrome.sidePanel through a raw DevTools client',
  'sidepanel-closed-loading': 'Chrome only: it drives the native chrome.sidePanel through a raw DevTools client',
  'sidepanel-long-loading': 'Chrome only: it drives the native chrome.sidePanel through a raw DevTools client',
  'sidepanel-reopen-during-sync': 'Chrome only: it drives the native chrome.sidePanel through a raw DevTools client',
  'sidepanel-two-windows': 'Chrome only: it drives the native chrome.sidePanel through a raw DevTools client',
  'sidepanel-per-tab': 'Chrome only: it drives the native chrome.sidePanel through a raw DevTools client',
  'sidepanel-mode-during-sync': 'Chrome only: it drives the native chrome.sidePanel through a raw DevTools client',
  'restored-focus': 'Chrome only: it starts Chrome itself, because leaving a tab moves the focus only without focus emulation',
  backgroundtab: 'Chrome only: it starts Chrome itself, because a hidden tab needs raw CDP without focus emulation',
  commentgroups: 'Chrome only: it launches a plain browser page, which the compat layer does not offer',
  'overlay-restore': 'it drives and inspects Chrome\'s service worker, and Firefox restores the panel only once the page has loaded, which its own suite overlay-restore covers',
  'overlay-restore-late-token': 'it sends events to Chrome\'s service worker, which the Firefox layer does not offer',
  'overlay-move-focus': 'Firefox restores the panel only once the page has loaded, so its frame never moves',
  'overlay-slow-panel': 'it dispatches chrome.action.onClicked and swaps the panel address in the content script, which the Firefox layer does not offer',
  'overlay-paint-wait': 'Firefox restores the panel only once the page has loaded, so nothing waits for the first paint',
  heal: 'Chrome only: it reloads the extension through chrome://extensions',
  'heal-errors': 'Chrome only: it reloads the extension through chrome://extensions',
  streamopenblock: 'Chrome only: it launches a plain browser page, which the compat layer does not offer',
});

const EXPECTED = Object.freeze({
  onboard: 'stubs Chrome\'s built-in LanguageModel with an init script, and BiDi preload scripts skip extension frames',
  onboardstatus: 'stubs Chrome\'s built-in LanguageModel with an init script, and BiDi preload scripts skip extension frames',
  shortcutrec: 'stubs the shortcut API with an init script, and BiDi preload scripts skip extension frames',
  context: 'builds a tab group with chrome.tabs.group, which the frame relay does not offer',
  mentionicons: 'builds a tab group with chrome.tabs.group, which the frame relay does not offer',
  errorcards: 'checks a settings tab Margin opens at the top level, which BiDi cannot script',
  faviconleak: 'expects Chrome\'s /_favicon/ address, while Firefox hands the tab icon as data:',
  bar: 'expects a microphone, and Firefox has no Web Speech recognition',
  polish2: 'expects Chrome\'s shortcut text and page, while Firefox reports Alt+M and Margin records the key itself',
  perms: 'expects no host_permissions, and Firefox\'s getManifest fills in an empty list',
  'read-slow-frame': 'steps in between two page reads through exposeFunction, which the BiDi layer lacks',
  'native-opt': 'expects identity to be optional, and the Firefox build declares it required',
  e2e: 'expects a native host error, and the Firefox run withholds nativeMessaging to keep the installed host out',
  tasks: 'expects a native host error, and the Firefox run withholds nativeMessaging to keep the installed host out',
  newtab: 'dispatches chrome.action.onClicked in a stand-in background frame that has no chrome.action, and BiDi cannot see top-level moz-extension tabs',
});

const FLAKY = Object.freeze({
  tips: 'reads the @ menu right after the click, and on Firefox the menu waits for a tabs.query round trip through the background',
});

/**
 * Point imports from the repository root at absolute paths, since the copies sit at another depth, and swap Chrome's extension id for Firefox's.
 * @param {string} source
 * @returns {string}
 */
const rebase = (source) => source.replaceAll("'../../../", `'${repoDir}/`).replaceAll(CHROME_ID, UUID);

/**
 * Copy the Chrome suites and their helpers next to the Firefox adapter's paths module.
 */
async function portSuites () {
  await rm(portedDir, { recursive: true, force: true });
  await mkdir(`${portedDir}suites`, { recursive: true });
  await mkdir(outDir, { recursive: true });
  await writeFile(`${portedDir}paths.mjs`, "export * from '../compat/paths.mjs';\n");
  await writeFile(`${portedDir}mock.mjs`, `export * from '${e2eDir}/mock.mjs';\n`);
  const harness = await readFile(`${e2eDir}/harness.mjs`, 'utf8');
  await writeFile(`${portedDir}harness.mjs`, rebase(harness));
  const files = (await readdir(`${e2eDir}/suites`)).filter((file) => file.endsWith('.mjs'));
  const helpers = new Set();
  for (const file of files) {
    const source = await readFile(`${e2eDir}/suites/${file}`, 'utf8');
    await writeFile(`${portedDir}suites/${file}`, rebase(source));
    for (const [, helper] of source.matchAll(/'\.\.\/([\w-]+\.mjs)'/g)) {
      helpers.add(helper);
    }
  }
  for (const helper of helpers) {
    if (!existsSync(`${portedDir}${helper}`)) {
      await writeFile(`${portedDir}${helper}`, rebase(await readFile(`${e2eDir}/${helper}`, 'utf8')));
    }
  }

  return files.sort();
}

/**
 * Run one ported suite and count its PASS and FAIL lines.
 * @param {string} file
 * @returns {Promise<{ file: string, pass: number, fail: number, exit: string, output: string }>}
 */
function runSuite (file) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [`${portedDir}suites/${file}`], { cwd: outDir, env: { ...process.env, MARGIN_FIREFOX: browser } });
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += chunk;
    });
    child.stderr.on('data', (chunk) => {
      output += chunk;
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeout);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const lines = output.split('\n');
      resolve({
        file,
        pass: lines.filter((line) => line.startsWith('PASS')).length,
        fail: lines.filter((line) => line.startsWith('FAIL')).length,
        exit: signal === 'SIGKILL' ? 'timeout' : String(code),
        output,
      });
    });
  });
}

if (!existsSync(BROWSERS[browser])) {
  console.error(`${browser} is not installed at ${BROWSERS[browser]}`);
  process.exit(1);
}
await prepareExtension({ build: !args.includes('--no-build') });
const files = (await portSuites()).filter((file) => !names.length || names.includes(file.replace(/\.mjs$/, '')));
const queue = files.filter((file) => !SKIPPED[file.replace(/\.mjs$/, '')]);
const results = [];
await Promise.all(Array.from({ length: jobs }, async () => {
  while (queue.length) {
    const result = await runSuite(queue.shift());
    results.push(result);
    console.log(`${browser} ${result.file} pass=${result.pass} fail=${result.fail} exit=${result.exit}`);
    if (result.fail || result.exit !== '0' || !result.pass) {
      console.log(result.output.split('\n').filter((line) => !line.startsWith('PASS')).slice(-12).join('\n'));
    }
  }
}));
const skipped = files.filter((file) => SKIPPED[file.replace(/\.mjs$/, '')]);
skipped.forEach((file) => console.log(`${browser} ${file} skipped: ${SKIPPED[file.replace(/\.mjs$/, '')]}`));
const failing = results.filter((result) => result.fail || result.exit !== '0' || !result.pass).map((result) => result.file).sort();
const known = failing.filter((file) => EXPECTED[file.replace(/\.mjs$/, '')]);
const flaky = failing.filter((file) => FLAKY[file.replace(/\.mjs$/, '')]);
const failed = failing.filter((file) => !known.includes(file) && !flaky.includes(file));
const fixed = results.map((result) => result.file).filter((file) => EXPECTED[file.replace(/\.mjs$/, '')] && !failing.includes(file));
known.forEach((file) => console.log(`${browser} ${file} known: ${EXPECTED[file.replace(/\.mjs$/, '')]}`));
flaky.forEach((file) => console.log(`${browser} ${file} flaky: ${FLAKY[file.replace(/\.mjs$/, '')]}`));
fixed.forEach((file) => console.log(`${browser} ${file} passed although listed as known; drop it from EXPECTED`));
await writeFile(`${portedDir}results-${browser}.json`, JSON.stringify(results.sort((a, b) => a.file.localeCompare(b.file)), null, 2));
console.log(`${results.length - failing.length} of ${files.length} suites passed on ${browser}, ${known.length} known failures, ${flaky.length} flaky, ${skipped.length} skipped${failed.length ? `, failed: ${failed.join(', ')}` : ''}`);
process.exit(failed.length ? 1 : 0);
