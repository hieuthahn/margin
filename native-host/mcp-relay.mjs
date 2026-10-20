import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { approveCommand } from './approval.mjs';
import { capMcpMessage, MAX_OUTGOING_BYTES } from './content.mjs';
import { stringList } from './turn-tools.mjs';

let server = null;
let early = null;

/**
 * Tell whether this host already serves an MCP relay.
 * @returns {boolean}
 */
export function relaying () {
  return early !== null;
}

/**
 * Pass one JSON-RPC message to the MCP server, holding it while the server waits for approval.
 * @param {object} message
 */
export function forwardMcp (message) {
  if (server) {
    server.stdin.write(`${JSON.stringify(message)}\n`);
  } else {
    early?.push(message);
  }
}

/**
 * Stop the MCP server when the browser side goes away.
 */
export function stopRelay () {
  server?.kill('SIGTERM');
}

/**
 * Run one MCP server and relay its newline-delimited JSON-RPC between its stdio and the browser.
 * @param {{ label?: string, command?: string, args?: Array<string> }} request
 * @param {(message: object) => void} send
 */
export async function relayMcp (request, send) {
  early = [];
  const command = String(request.command ?? '').trim();
  let finished = false;
  const finish = (reason) => {
    if (finished) {
      return;
    }
    finished = true;
    send({ type: 'mcp-exit', message: reason });
    process.stdout.write('', () => process.exit(0));
  };
  if (!command || (command.startsWith('/') && !existsSync(command))) {
    finish(`${command || 'The command'} is not installed on this computer.`);

    return;
  }
  if (!(await approveCommand({ label: String(request.label || command), command, args: stringList(request.args) }))) {
    finish(`${command} is not allowed on this computer. Margin asked first and the request was denied.`);

    return;
  }
  server = spawn(command, stringList(request.args), { cwd: homedir(), stdio: ['pipe', 'pipe', 'pipe'] });
  for (const message of early.splice(0)) {
    server.stdin.write(`${JSON.stringify(message)}\n`);
  }
  let buffer = '';
  let stderr = '';
  server.stdout.setEncoding('utf8');
  server.stdout.on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      send({ type: 'mcp', message: Buffer.byteLength(line) < MAX_OUTGOING_BYTES ? message : capMcpMessage(message) });
    }
  });
  server.stderr.setEncoding('utf8');
  server.stderr.on('data', (chunk) => {
    stderr = `${stderr}${chunk}`.slice(-2000);
  });
  server.on('error', (error) => finish(error.message));
  server.on('close', (code) => finish(stderr.trim().split('\n').at(-1) || `The server stopped with code ${code}.`));
}
