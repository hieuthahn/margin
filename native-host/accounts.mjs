import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { WORK_DIR } from './cli.mjs';

const HOME = process.env.MARGIN_ACCOUNTS_HOME || homedir();
const STATE_FILE = join(WORK_DIR, 'accounts.json');
const SPENT = 0.9;
const MAX_OWNERS = 500;
const CONFIG_VARS = Object.freeze({ claude: 'CLAUDE_CONFIG_DIR', chatgpt: 'CODEX_HOME' });

/**
 * Read a JSON file, or null when it is missing or broken.
 * @param {string} path
 * @returns {object | null}
 */
function readJson (path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * List the folders in a parent whose names start with a prefix.
 * @param {string} parent
 * @param {string} prefix
 * @returns {Array<string>}
 */
function foldersStartingWith (parent, prefix) {
  try {
    return readdirSync(parent, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith(prefix))
      .map((entry) => join(parent, entry.name))
      .sort();
  } catch {
    return [];
  }
}

/**
 * Return the email of a Claude Code login, or null when the file holds no login.
 * @param {string} path
 * @returns {string | null}
 */
function claudeEmail (path) {
  return readJson(path)?.oauthAccount?.emailAddress ?? null;
}

/**
 * Return the email of a Codex login, its folder name for an API key login, or null when there is none.
 * @param {string} dir
 * @returns {string | null}
 */
function codexEmail (dir) {
  const auth = readJson(join(dir, 'auth.json'));
  if (!auth) {
    return null;
  }
  try {
    return JSON.parse(Buffer.from(auth.tokens.id_token.split('.')[1], 'base64url').toString('utf8')).email || basename(dir);
  } catch {
    return basename(dir);
  }
}

/**
 * Find the logged-in accounts of a provider, the default config folder first and each email once.
 * @param {string} provider
 * @returns {Array<{ key: string, label: string, dir: string | null }>}
 */
export function scanAccounts (provider) {
  const found = provider === 'claude'
    ? [
        { dir: null, email: claudeEmail(join(HOME, '.claude.json')) },
        ...foldersStartingWith(HOME, '.claude-').map((dir) => ({ dir, email: claudeEmail(join(dir, '.claude.json')) })),
      ]
    : [
        { dir: null, email: codexEmail(join(HOME, '.codex')) },
        ...[...foldersStartingWith(HOME, '.codex-'), ...foldersStartingWith(join(HOME, '.codex-t3'), '')].map((dir) => ({ dir, email: codexEmail(dir) })),
      ];
  const seen = new Set();

  return found.filter(({ dir, email }) => {
    if (dir && !email) {
      return false;
    }
    if (email && seen.has(email)) {
      return false;
    }
    seen.add(email);

    return true;
  }).map(({ dir, email }) => ({ key: email ?? 'default', label: email ?? 'default', dir }));
}

/**
 * Load the remembered usage per account and the account each session lives in.
 * @returns {{ usage: Record<string, { used: number, resetsAt: number }>, owners: Record<string, string> }}
 */
function loadState () {
  const state = readJson(STATE_FILE);

  return { usage: state?.usage ?? {}, owners: state?.owners ?? {} };
}

/**
 * Save the remembered usage and owners, keeping only the newest owners.
 * @param {{ usage: object, owners: Record<string, string> }} state
 */
function saveState (state) {
  const owners = Object.fromEntries(Object.entries(state.owners).slice(-MAX_OWNERS));
  try {
    writeFileSync(STATE_FILE, JSON.stringify({ usage: state.usage, owners }));
  } catch {
    // noop
  }
}

/**
 * Tell whether a usage reading is at the switch threshold and its window has not reset yet.
 * @param {{ used: number, resetsAt: number } | undefined} usage
 * @returns {boolean}
 */
export function isSpent (usage) {
  return Boolean(usage) && usage.used >= SPENT && usage.resetsAt > Date.now();
}

/**
 * Order a provider's accounts for one turn and give each the env and session it runs with.
 * The session's own account goes first while it has room, so a chat keeps its session; the rest follow the user's order.
 * Accounts the user turned off are left out.
 * @param {string} provider
 * @param {string | null} sessionId
 * @param {{ order?: Array<string>, off?: Array<string> }} [preferences]
 * @returns {Array<{ key: string, label: string, env: object, sessionId: string | null, last: boolean }>}
 */
export function accountQueue (provider, sessionId, { order = [], off = [] } = {}) {
  const { usage, owners } = loadState();
  const all = scanAccounts(provider);
  const owner = sessionId ? owners[sessionId] ?? all[0]?.key : null;
  const scanned = all.filter((account) => !off.includes(account.key));
  const keys = scanned.map((account) => account.key);
  const priority = [...order.filter((key) => keys.includes(key)), ...keys.filter((key) => !order.includes(key))];
  const rank = (account) => {
    const current = usage[`${provider}|${account.key}`];
    if (isSpent(current)) {
      return priority.length + current.resetsAt / 1e15;
    }

    return account.key === owner ? -1 : priority.indexOf(account.key);
  };
  const accounts = scanned.sort((first, second) => rank(first) - rank(second));

  return accounts.map((account, index) => {
    const env = { ...process.env };
    delete env[CONFIG_VARS[provider]];
    if (account.dir) {
      env[CONFIG_VARS[provider]] = account.dir;
    }

    return { key: account.key, label: account.label, env, sessionId: account.key === owner ? sessionId : null, last: index === accounts.length - 1 };
  });
}

/**
 * Run a turn on each account in order until one is not out of quota, remembering usage and the session's account.
 * @param {string} provider
 * @param {string | null} sessionId
 * @param {{ order?: Array<string>, off?: Array<string> }} preferences
 * @param {(account: object) => Promise<{ ok: boolean, sessionId: string | null, limited?: boolean, usage?: { used: number, resetsAt: number } }>} run
 * @param {(label: string) => void} onSwitch
 * @returns {Promise<object>}
 */
export async function runOnAccounts (provider, sessionId, preferences, run, onSwitch) {
  let result = { ok: false, sessionId, reason: 'Every account is turned off in Settings → Providers → Accounts.' };
  for (const [index, account] of accountQueue(provider, sessionId, preferences).entries()) {
    if (index > 0 || (sessionId && !account.sessionId)) {
      onSwitch(account.label);
    }
    result = await run(account);
    const state = loadState();
    if (result.usage) {
      state.usage[`${provider}|${account.key}`] = result.usage;
    }
    if (result.ok && result.sessionId) {
      delete state.owners[result.sessionId];
      state.owners[result.sessionId] = account.key;
    }
    saveState(state);
    if (!result.limited) {
      return result;
    }
  }

  return result;
}

/**
 * Read the fullest window of a Codex rate limit snapshot, or null when it has none.
 * @param {{ primary?: { usedPercent: number, resetsAt: number }, secondary?: { usedPercent: number, resetsAt: number } } | null | undefined} limits
 * @returns {{ used: number, resetsAt: number } | null}
 */
export function codexUsage (limits) {
  const windows = [limits?.primary, limits?.secondary].filter(Boolean);
  if (!windows.length) {
    return null;
  }
  const fullest = windows.reduce((first, second) => (second.usedPercent > first.usedPercent ? second : first));

  return { used: fullest.usedPercent / 100, resetsAt: fullest.resetsAt * 1000 };
}

/**
 * Read the fullest window of a Claude Code rate_limit_event, or null when it has none.
 * @param {{ status?: string, resetsAt?: number, unifiedWindows?: Record<string, { utilization: number, resetsAt: number }> } | undefined} info
 * @returns {{ used: number, resetsAt: number } | null}
 */
export function claudeUsage (info) {
  const windows = Object.values(info?.unifiedWindows ?? {});
  if (!windows.length) {
    return info?.status === 'rejected' ? { used: 1, resetsAt: (info.resetsAt ?? 0) * 1000 } : null;
  }
  const fullest = windows.reduce((first, second) => (second.utilization > first.utilization ? second : first));

  return { used: info.status === 'rejected' ? 1 : fullest.utilization, resetsAt: fullest.resetsAt * 1000 };
}

/**
 * List a provider's accounts in scan order with the usage last read for each, or null when none is current.
 * @param {string} provider
 * @returns {Array<{ key: string, label: string, used: number | null, resetsAt: number | null }>}
 */
export function describeAccounts (provider) {
  const { usage } = loadState();

  return scanAccounts(provider).map(({ key, label }) => {
    const current = usage[`${provider}|${key}`];
    const fresh = current?.resetsAt > Date.now();

    return { key, label, used: fresh ? current.used : null, resetsAt: fresh ? current.resetsAt : null };
  });
}
