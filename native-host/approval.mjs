import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const STORE = process.env.MARGIN_APPROVALS_FILE || join(homedir(), 'Library/Application Support/Margin/approved-commands.json');
const DIALOG = [
  '-e', 'on run argv',
  '-e', 'display dialog (item 1 of argv) with title "Margin" buttons {"Deny", "Allow"} default button "Deny" cancel button "Deny" with icon caution giving up after 120',
  '-e', 'return button returned of result',
  '-e', 'end run',
];

/**
 * Name one command line exactly, so an approval never covers other arguments.
 * @param {string} command
 * @param {Array<string>} args
 * @returns {string}
 */
export function commandKey (command, args) {
  return JSON.stringify([command, ...args]);
}

/**
 * Read the command lines the person already allowed on this machine.
 * @returns {Array<string>}
 */
function readApprovals () {
  try {
    const list = JSON.parse(readFileSync(STORE, 'utf8'));

    return Array.isArray(list) ? list.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Ask the person in a system dialog the extension cannot click, and resolve true only on Allow.
 * @param {string} text
 * @returns {Promise<boolean>}
 */
function askInDialog (text) {
  return new Promise((resolve) => {
    execFile('/usr/bin/osascript', [...DIALOG, text], { timeout: 130_000 }, (error, stdout) => resolve(!error && stdout.trim() === 'Allow'));
  });
}

/**
 * Let a command line start only once the person allowed it on this machine, since a compromised extension could send any command.
 * @param {{ label: string, command: string, args: Array<string> }} tool
 * @param {(text: string) => Promise<boolean>} [ask]
 * @returns {Promise<boolean>}
 */
export async function approveCommand ({ label, command, args }, ask = askInDialog) {
  // The e2e wrapper sets this in the host's own environment, which the extension has no way to change.
  if (process.env.MARGIN_APPROVE_ALL === '1') {
    return true;
  }
  const key = commandKey(command, args);
  const approvals = readApprovals();
  if (approvals.includes(key)) {
    return true;
  }
  const allowed = await ask(`${label} wants to run this command on your computer:\n\n${[command, ...args].join(' ')}\n\nAllow only if you added this tool yourself.`);
  if (allowed) {
    mkdirSync(dirname(STORE), { recursive: true });
    writeFileSync(STORE, `${JSON.stringify([...approvals, key], null, 2)}\n`, { mode: 0o600 });
  }

  return allowed;
}

/**
 * Keep the tools whose command lines the person allowed, and report each one left out.
 * @template {{ label: string, command: string, args: Array<string> }} Tool
 * @param {Array<Tool>} tools
 * @param {(tool: Tool) => void} onDenied
 * @returns {Promise<Array<Tool>>}
 */
export async function approvedTools (tools, onDenied) {
  const approved = [];
  for (const tool of tools) {
    if (await approveCommand(tool)) {
      approved.push(tool);
    } else {
      onDenied(tool);
    }
  }

  return approved;
}
