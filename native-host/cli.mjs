import { spawn } from 'node:child_process';
import { accessSync, constants, existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, resolve } from 'node:path';

export const CLAUDE_BIN = process.env.MARGIN_CLAUDE_BIN || process.env.CREST_AI_CLAUDE_BIN || join(homedir(), '.local/bin/claude');
const CODEX_BIN = process.env.MARGIN_CODEX_BIN || process.env.CREST_AI_CODEX_BIN || 'codex';
const LEGACY_WORK_DIR = join(homedir(), 'Library/Application Support/CrestAISidebar/sessions');
// Claude Code files sessions by working folder, so keep the pre-rename folder while it exists or old chats stop resuming.
export const WORK_DIR = existsSync(LEGACY_WORK_DIR) ? LEGACY_WORK_DIR : join(homedir(), 'Library/Application Support/Margin/sessions');

export let child = null;

export function cliAvailable (provider) {
  return executable(provider === 'claude' ? CLAUDE_BIN : CODEX_BIN);
}

export function installedApps () {
  return { antigravity: Boolean(agyBinary()) };
}

export function agyBinary () {
  const folders = [join(homedir(), '.local/bin'), ...(process.env.PATH ?? '/usr/bin:/bin').split(delimiter)];

  return folders.filter(isAbsolute).map((folder) => join(folder, 'agy')).find(executable);
}

function executable (command) {
  const folders = command.includes('/') ? [''] : (process.env.PATH ?? '/usr/bin:/bin').split(delimiter);

  return folders.some((folder) => {
    const path = resolve(WORK_DIR, folder, command);
    try {
      accessSync(path, constants.X_OK);
      return statSync(path).isFile();
    } catch {
      return false;
    }
  });
}

/**
 * Spawn a CLI, feed it stdin, and hand each stdout JSON line to onEvent; with holdInput, stdin stays open until onEvent ends it.
 * @param {string} command
 * @param {Array<string>} args
 * @param {string} input
 * @param {(event: object, stdin: { write: (message: object) => void, end: () => void }) => void} onEvent
 * @param {object} [env]
 * @param {{ holdInput?: boolean }} [options]
 * @returns {Promise<{ code: number | null, stderr: string }>}
 */
export function runCli (command, args, input, onEvent, env = process.env, { holdInput = false } = {}) {
  return new Promise((resolve) => {
    child = spawn(command, args, { cwd: WORK_DIR, env, stdio: ['pipe', 'pipe', 'pipe'] });
    const running = child;
    const stdin = {
      write: (message) => {
        if (running.stdin.writable) {
          running.stdin.write(`${JSON.stringify(message)}\n`);
        }
      },
      end: () => running.stdin.end(),
    };
    running.stdin.on('error', () => {});
    let stdoutBuffer = '';
    let stderr = '';

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdoutBuffer += chunk;
      const lines = stdoutBuffer.split('\n');
      stdoutBuffer = lines.pop();
      for (const line of lines) {
        try {
          onEvent(JSON.parse(line), stdin);
        } catch {
          stderr += `${line}\n`;
        }
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (error) => resolve({ code: -1, stderr: error.message }));
    child.on('close', (code) => resolve({ code, stderr }));
    if (holdInput) {
      running.stdin.write(input);
    } else {
      running.stdin.end(input);
    }
  });
}

/**
 * Start Codex app-server and return a minimal JSON-RPC client for it.
 * @param {Array<string>} args
 * @param {(message: object) => void} onNotification
 * @param {object} [env]
 * @returns {{ request: (method: string, params: object) => Promise<object>, notify: (method: string) => void, closed: Promise<string> }}
 */
export function startAppServer (args, onNotification, env = process.env) {
  child = spawn(CODEX_BIN, args, { cwd: WORK_DIR, env, stdio: ['pipe', 'pipe', 'pipe'] });
  const waiting = new Map();
  let nextId = 0;
  let stdoutBuffer = '';
  let stderr = '';
  const write = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    stdoutBuffer += chunk;
    const lines = stdoutBuffer.split('\n');
    stdoutBuffer = lines.pop();
    for (const line of lines) {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      if (message.method && message.id !== undefined) {
        write({ id: message.id, result: message.method === 'mcpServer/elicitation/request' ? { action: 'decline' } : { decision: 'decline' } });
      } else if (message.id !== undefined && waiting.has(message.id)) {
        waiting.get(message.id)(message);
        waiting.delete(message.id);
      } else if (message.method) {
        onNotification(message);
      }
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderr = (stderr + chunk).slice(-4000);
  });
  const closed = new Promise((resolve) => {
    child.on('error', (error) => resolve(error.message));
    child.on('close', () => resolve(stderr));
  });
  closed.then((reason) => {
    for (const resolve of waiting.values()) {
      resolve({ error: { message: reason.trim().slice(-600) || 'Codex exited.' } });
    }
    waiting.clear();
  });

  return {
    request: (method, params) => new Promise((resolve) => {
      const id = ++nextId;
      waiting.set(id, resolve);
      write({ id, method, params });
    }),
    notify: (method) => write({ method }),
    closed,
  };
}
