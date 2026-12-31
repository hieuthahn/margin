import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { chromium, requireExtension } from './paths.mjs';

const START_TIMEOUT_MS = 20000;
const POLL_MS = 200;

/**
 * Pick a free local port for Ardia's DevTools server.
 * @returns {Promise<number>}
 */
function freePort () {
  return new Promise((resolve, reject) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    }).on('error', reject);
  });
}

/**
 * Start Ardia on a scratch data directory with the extension loaded, and attach Playwright over CDP.
 * Playwright cannot launch Ardia itself, because Ardia's launcher rejects the switches it passes before `--`.
 * @param {string} binary
 * @param {string} dataDir
 * @param {Array<string>} engineArgs
 * @returns {Promise<{ context: import('playwright-core').BrowserContext, endpoint: string, close: () => Promise<void> }>}
 */
export async function launchArdia (binary, dataDir, engineArgs) {
  requireExtension(engineArgs);
  const port = await freePort();
  const child = spawn(binary, ['--data-dir', dataDir, '--background', '--no-onboarding', '--no-ipc', '--remote-debugging-port', String(port), '--', '--lang=vi-VN', ...engineArgs], { stdio: 'ignore' });
  const end = Date.now() + START_TIMEOUT_MS;
  let endpoint;
  while (!endpoint && Date.now() < end) {
    endpoint = await fetch(`http://127.0.0.1:${port}/json/version`).then((reply) => reply.json()).then((info) => info.webSocketDebuggerUrl, () => undefined);
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  if (!endpoint) {
    child.kill();
    throw new Error('Ardia did not open its DevTools port');
  }
  const browser = await chromium.connectOverCDP(endpoint);

  return {
    context: browser.contexts()[0],
    endpoint,
    close: async () => {
      await browser.close().catch(() => {});
      child.kill();
    },
  };
}
