import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { allSitesDir, chromePath, requireExtension } from './paths.mjs';
import { connectSocket } from './sidepanel.mjs';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Resolve to `fallback` when a promise takes longer than `ms`, so a hang becomes a value a check can fail on.
 * @param {Promise<any>} promise work that may never settle
 * @param {number} ms
 * @param {any} [fallback] value standing for a hang
 * @returns {Promise<any>}
 */
export function within (promise, ms, fallback) {
  let timer;

  return Promise.race([promise, new Promise((resolve) => { timer = setTimeout(() => resolve(fallback), ms); })]).finally(() => clearTimeout(timer));
}

/**
 * Start Chrome over raw CDP, because Playwright emulates focus and so keeps every tab "visible".
 * @returns {Promise<{ endpoint: string, send: Function, attach: Function, run: Function, close: () => Promise<void> }>}
 */
export async function startRawChrome () {
  requireExtension([`--load-extension=${allSitesDir}`]);
  const profile = await mkdtemp(join(tmpdir(), 'margin-raw-'));
  const chrome = spawn(chromePath, ['--headless=new', '--no-sandbox', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--lang=vi-VN', '--window-size=1200,900', `--disable-extensions-except=${allSitesDir}`, `--load-extension=${allSitesDir}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const exited = new Promise((resolve) => { chrome.once('exit', resolve); });
  const close = async () => {
    chrome.kill();
    await within(exited, 5000);
    chrome.kill('SIGKILL');
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  const address = await within(new Promise((resolve) => {
    let output = '';
    chrome.stderr.on('data', (chunk) => {
      output += chunk;
      const found = output.match(/DevTools listening on (ws:\S+)/);
      if (found) {
        resolve(found[1]);
      }
    });
  }), 30000);
  if (!address) {
    await close();
    throw new Error('Chrome opened no DevTools port within 30 s');
  }
  const { send } = await connectSocket(address).catch(async (error) => {
    await close();
    throw error;
  });
  const attach = async (matches) => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const { targetInfos } = await send('Target.getTargets', { filter: [{}] });
      const target = targetInfos.find(matches);
      if (target) {
        return (await send('Target.attachToTarget', { targetId: target.targetId, flatten: true })).sessionId;
      }
      await sleep(100);
    }
    throw new Error('no matching target within 10 s');
  };
  const run = async (sessionId, expression) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    }

    return result.value;
  };

  return { endpoint: address, send, attach, run, close };
}
