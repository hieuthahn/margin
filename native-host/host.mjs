import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { capMcpMessage, MAX_OUTGOING_BYTES, prependText, splitContent, withTranscript } from './content.mjs';
import { inspectDesignMd } from './design-md.mjs';
import { listLocalSkills, readLocalSkill } from './skills.mjs';
import { resolveBrowserTools, stringList, toolActivity, userCodexServerOverrides, withToolInstructions } from './turn-tools.mjs';

const CLAUDE_BIN = process.env.MARGIN_CLAUDE_BIN || process.env.CREST_AI_CLAUDE_BIN || join(homedir(), '.local/bin/claude');
const CODEX_BIN = process.env.MARGIN_CODEX_BIN || process.env.CREST_AI_CODEX_BIN || 'codex';
const LEGACY_WORK_DIR = join(homedir(), 'Library/Application Support/CrestAISidebar/sessions');
// Claude Code files sessions by working folder, so keep the pre-rename folder while it exists or old chats stop resuming.
const WORK_DIR = existsSync(LEGACY_WORK_DIR) ? LEGACY_WORK_DIR : join(homedir(), 'Library/Application Support/Margin/sessions');

let child = null;
let aborted = false;
let pending = Buffer.alloc(0);

/**
 * Write one length-prefixed JSON message to the browser.
 * @param {object} message
 */
function send (message) {
  const body = Buffer.from(JSON.stringify(message));
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length, 0);
  process.stdout.write(Buffer.concat([header, body]));
}

/**
 * Spawn a CLI, feed it stdin, and hand each stdout JSON line to onEvent.
 * @param {string} command
 * @param {Array<string>} args
 * @param {string} input
 * @param {(event: object) => void} onEvent
 * @returns {Promise<{ code: number | null, stderr: string }>}
 */
function runCli (command, args, input, onEvent) {
  return new Promise((resolve) => {
    child = spawn(command, args, { cwd: WORK_DIR, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdoutBuffer = '';
    let stderr = '';

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdoutBuffer += chunk;
      const lines = stdoutBuffer.split('\n');
      stdoutBuffer = lines.pop();
      for (const line of lines) {
        try {
          onEvent(JSON.parse(line));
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
    child.stdin.end(input);
  });
}

/**
 * Start Codex app-server and return a minimal JSON-RPC client for it.
 * @param {Array<string>} args
 * @param {(message: object) => void} onNotification
 * @returns {{ request: (method: string, params: object) => Promise<object>, notify: (method: string) => void, closed: Promise<string> }}
 */
function startAppServer (args, onNotification) {
  child = spawn(CODEX_BIN, args, { cwd: WORK_DIR, stdio: ['pipe', 'pipe', 'pipe'] });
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

const CLAUDE_ALIASES = [
  { id: 'haiku', displayName: 'Haiku', efforts: ['low', 'medium', 'high', 'xhigh'] },
  { id: 'sonnet', displayName: 'Sonnet', efforts: ['low', 'medium', 'high', 'xhigh'] },
  { id: 'opus', displayName: 'Opus', efforts: ['low', 'medium', 'high', 'xhigh'] },
];

/**
 * Ask Codex which ChatGPT models this account can use, with their reasoning efforts.
 * @returns {Promise<Array<{ id: string, displayName: string, description: string, efforts: Array<string>, defaultEffort: string, isDefault: boolean, images: boolean }>>}
 */
async function listCodexModels () {
  mkdirSync(WORK_DIR, { recursive: true });
  const server = startAppServer(['app-server', '--disable', 'hooks', '--disable', 'plugins', '--disable', 'apps'], () => {});
  try {
    const initialized = await server.request('initialize', { clientInfo: { name: 'margin', version: '0.1.0' } });
    if (initialized.error) {
      throw new Error(initialized.error.message);
    }
    server.notify('initialized');
    const models = [];
    let cursor = null;
    do {
      const page = await server.request('model/list', { cursor, limit: 100 });
      if (page.error) {
        throw new Error(page.error.message);
      }
      models.push(...(page.result?.data ?? []));
      cursor = page.result?.nextCursor ?? null;
    } while (cursor);

    return models.filter((model) => !model.hidden).map((model) => ({
      id: model.model ?? model.id,
      displayName: model.displayName ?? model.model,
      description: model.description ?? '',
      efforts: (model.supportedReasoningEfforts ?? []).map((option) => option.reasoningEffort ?? option).filter((effort) => typeof effort === 'string'),
      defaultEffort: model.defaultReasoningEffort ?? '',
      isDefault: Boolean(model.isDefault),
      images: (model.inputModalities ?? ['text', 'image']).includes('image'),
    }));
  } finally {
    child?.kill('SIGTERM');
  }
}

/**
 * List the models of both CLIs; a CLI that fails reports its error instead of a list.
 * @returns {Promise<object>}
 */
async function listCliModels () {
  const chatgpt = await listCodexModels().then((models) => ({ models }), (error) => ({ error: error.message }));

  return { type: 'models', chatgpt, claude: { models: CLAUDE_ALIASES } };
}

/**
 * Run one turn on ChatGPT through Codex app-server, streaming the answer as it is written.
 * @param {object} request
 * @param {{ model: string, effort: string }} step
 * @returns {Promise<{ ok: boolean, text: string, sessionId: string | null, reason: string }>}
 */
async function runChatGpt (request, step) {
  const sessionId = request.sessions?.chatgpt ?? null;
  const { text, images } = splitContent(request.content);
  const imagePaths = images.map((image, index) => {
    const path = join(WORK_DIR, `image-${process.pid}-${index}.${image.mediaType.split('/')[1]}`);
    writeFileSync(path, Buffer.from(image.data, 'base64'));

    return path;
  });
  const { tools } = request.resolvedTools;
  const toolConfig = tools.flatMap((tool) => [
    '-c', `mcp_servers.${tool.name}.command=${JSON.stringify(tool.command)}`,
    '-c', `mcp_servers.${tool.name}.args=${JSON.stringify(tool.args)}`,
    ...(tool.allowed ? ['-c', `mcp_servers.${tool.name}.enabled_tools=${JSON.stringify(tool.allowed)}`] : []),
    ...(tool.blocked.length ? ['-c', `mcp_servers.${tool.name}.disabled_tools=${JSON.stringify(tool.blocked)}`] : []),
    '-c', `mcp_servers.${tool.name}.default_tools_approval_mode="approve"`,
  ]);
  const args = ['app-server', '--disable', 'hooks', '--disable', 'plugins', '--disable', 'apps', ...userCodexServerOverrides(tools.map((tool) => tool.name)), ...toolConfig];

  let reply = '';
  let failure = '';
  const commentaryItems = new Set();
  let finishTurn;
  const turnFinished = new Promise((resolve) => {
    finishTurn = resolve;
  });

  const server = startAppServer(args, ({ method, params }) => {
    if (method === 'item/agentMessage/delta' && !commentaryItems.has(params.itemId)) {
      reply += params.delta;
      send({ type: 'delta', text: params.delta });
    } else if (method === 'item/started' && params.item?.type === 'agentMessage' && params.item.phase === 'commentary') {
      commentaryItems.add(params.item.id);
    } else if (method === 'item/started' && params.item?.type === 'mcpToolCall') {
      send({ type: 'activity', label: toolActivity(tools, params.item.server, params.item.tool) });
    } else if (method === 'item/completed' && commentaryItems.has(params.item?.id) && params.item.text) {
      send({ type: 'activity', label: params.item.text.split('\n')[0].slice(0, 90) });
    } else if (method === 'error' && !params.willRetry) {
      failure = params.error?.message ?? 'Codex reported an error.';
    } else if (method === 'thread/tokenUsage/updated' && params.tokenUsage?.last) {
      send({ type: 'usage', input: params.tokenUsage.last.inputTokens ?? 0, output: params.tokenUsage.last.outputTokens ?? 0, contextWindow: params.tokenUsage.modelContextWindow ?? null });
    } else if (method === 'turn/completed') {
      if (params.turn?.status !== 'completed') {
        failure ||= params.turn?.error?.message ?? `turn ${params.turn?.status}`;
      }
      finishTurn();
    }
  });
  server.closed.then(finishTurn);

  const threadParams = { model: step.model, cwd: WORK_DIR, sandbox: 'read-only', approvalPolicy: 'never', baseInstructions: request.system };
  let threadId = sessionId;
  const initialized = await server.request('initialize', { clientInfo: { name: 'margin', version: '0.1.0' } });
  if (initialized.error) {
    failure = initialized.error.message;
  } else {
    server.notify('initialized');
    const opened = sessionId
      ? await server.request('thread/resume', { ...threadParams, threadId: sessionId })
      : await server.request('thread/start', threadParams);
    threadId = opened.result?.thread?.id ?? null;
    if (!threadId) {
      failure = opened.error?.message ?? 'Codex could not open a session.';
    } else {
      const prompt = sessionId ? text : withTranscript(text, request.transcript);
      const started = await server.request('turn/start', {
        threadId,
        model: step.model,
        effort: step.effort,
        input: [{ type: 'text', text: prompt }, ...imagePaths.map((path) => ({ type: 'localImage', path }))],
      });
      if (started.error) {
        failure = started.error.message;
      } else {
        await turnFinished;
      }
    }
  }
  child?.kill('SIGTERM');
  for (const path of imagePaths) {
    rmSync(path, { force: true });
  }

  return { ok: Boolean(reply) && !failure, text: reply, sessionId: threadId, reason: failure || (await server.closed).trim().slice(-600) || 'Codex did not answer.' };
}

/**
 * Run one turn on Claude through Claude Code.
 * @param {object} request
 * @param {{ model: string, effort: string }} step
 * @returns {Promise<{ ok: boolean, text: string, sessionId: string | null, reason: string }>}
 */
async function runClaude (request, step) {
  const sessionId = request.sessions?.claude ?? null;
  const { tools } = request.resolvedTools;
  const allowed = tools.flatMap((tool) => (tool.allowed ? tool.allowed.map((name) => `mcp__${tool.name}__${name}`) : [`mcp__${tool.name}`]));
  const blocked = tools.flatMap((tool) => tool.blocked.map((name) => `mcp__${tool.name}__${name}`));
  const mcpConfig = { mcpServers: Object.fromEntries(tools.map((tool) => [tool.name, { command: tool.command, args: tool.args }])) };
  const args = [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--setting-sources', '',
    '--tools', '',
    '--strict-mcp-config',
    '--mcp-config', JSON.stringify(mcpConfig),
    ...(allowed.length ? ['--allowedTools', ...allowed] : []),
    ...(blocked.length ? ['--disallowedTools', ...blocked] : []),
    '--disable-slash-commands',
    '--system-prompt', request.system,
    '--model', step.model,
    '--effort', step.effort,
    ...(sessionId ? ['--resume', sessionId] : []),
  ];

  const content = sessionId ? request.content : prependText(request.content, (text) => withTranscript(text, request.transcript));
  const input = `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`;

  let reply = '';
  let resultEvent = null;
  const { stderr } = await runCli(CLAUDE_BIN, args, input, (event) => {
    if (event.type === 'stream_event') {
      const delta = event.event?.delta;
      if (event.event?.type === 'content_block_delta' && delta?.type === 'text_delta') {
        reply += delta.text;
        send({ type: 'delta', text: delta.text });
      }
    } else if (event.type === 'assistant') {
      for (const block of event.message?.content ?? []) {
        if (block.type === 'tool_use') {
          const owner = tools.find((tool) => block.name.startsWith(`mcp__${tool.name}__`));
          send({ type: 'activity', label: toolActivity(tools, owner?.name ?? '', owner ? block.name.slice(`mcp__${owner.name}__`.length) : block.name) });
        }
      }
    } else if (event.type === 'result') {
      resultEvent = event;
    }
  });

  const resolved = Object.keys(resultEvent?.modelUsage ?? {}).find((name) => name.includes(step.model)) ?? Object.keys(resultEvent?.modelUsage ?? {})[0];
  if (resolved) {
    send({ type: 'model-version', provider: 'claude', model: step.model, version: resolved });
  }
  const usage = resultEvent?.usage;
  if (usage) {
    send({
      type: 'usage',
      input: (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
      output: usage.output_tokens ?? 0,
    });
  }
  if (resultEvent && !resultEvent.is_error) {
    if (!reply && resultEvent.result) {
      reply = String(resultEvent.result).slice(0, MAX_OUTGOING_BYTES);
      send({ type: 'delta', text: reply });
    }

    return { ok: true, text: reply, sessionId: resultEvent.session_id, reason: '' };
  }

  return {
    ok: Boolean(reply),
    text: reply,
    sessionId: resultEvent?.session_id ?? sessionId,
    reason: String(resultEvent?.result ?? '').slice(0, 600) || stderr.trim().slice(-600) || 'Claude Code reported an error.',
  };
}

/**
 * Run one MCP server and relay its newline-delimited JSON-RPC between its stdio and the browser.
 * @param {{ command?: string, args?: Array<string> }} request
 */
function relayMcp (request) {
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
  child = spawn(command, stringList(request.args), { cwd: homedir(), stdio: ['pipe', 'pipe', 'pipe'] });
  let buffer = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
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
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderr = `${stderr}${chunk}`.slice(-2000);
  });
  child.on('error', (error) => finish(error.message));
  child.on('close', (code) => finish(stderr.trim().split('\n').at(-1) || `The server stopped with code ${code}.`));
}

const RUNNERS = { chatgpt: runChatGpt, claude: runClaude };
const PROVIDER_NAMES = { chatgpt: 'ChatGPT', claude: 'Claude' };

/**
 * Try each provider in the chain until one answers, falling back on failure.
 * @param {object} request
 * @returns {Promise<void>}
 */
async function runChain (request) {
  request.resolvedTools = resolveBrowserTools(request);
  request.system = withToolInstructions(request.system, request.resolvedTools.tools);
  for (const label of request.resolvedTools.missing) {
    send({ type: 'notice', code: 'tool-missing', label });
  }
  mkdirSync(WORK_DIR, { recursive: true });
  const failures = [];

  for (const [index, step] of request.chain.entries()) {
    send({ type: 'provider', provider: step.provider, model: step.model, effort: step.effort });
    const result = await RUNNERS[step.provider](request, step);
    if (aborted) {
      return;
    }
    if (result.ok) {
      send({ type: 'done', provider: step.provider, model: step.model, sessionId: result.sessionId });

      return;
    }

    failures.push(`${PROVIDER_NAMES[step.provider]}: ${result.reason}`);
    const next = request.chain[index + 1];
    if (next) {
      send({ type: 'fallback', from: step.provider, to: next.provider, reason: result.reason });
    }
  }

  send({ type: 'error', message: failures.join('\n') });
}

process.stdin.on('data', (chunk) => {
  pending = Buffer.concat([pending, chunk]);
  while (pending.length >= 4) {
    const length = pending.readUInt32LE(0);
    if (pending.length < 4 + length) {
      return;
    }
    const message = JSON.parse(pending.subarray(4, 4 + length).toString('utf8'));
    pending = pending.subarray(4 + length);

    if (message.type === 'ping') {
      send({ type: 'pong' });
    } else if (message.type === 'list-models') {
      listCliModels()
        .then(send, (error) => send({ type: 'error', message: error.message }))
        .finally(() => process.stdout.write('', () => process.exit(0)));
    } else if (message.type === 'list-skills') {
      send({ type: 'skills', skills: listLocalSkills() });
    } else if (message.type === 'read-skill') {
      try {
        send({ type: 'skill', text: readLocalSkill(String(message.path)) });
      } catch (error) {
        send({ type: 'error', message: error.message });
      }
    } else if (message.type === 'designmd') {
      inspectDesignMd(message.markdown)
        .then(send)
        .catch((error) => send({ type: 'error', message: `Could not lint DESIGN.md: ${error.message}` }))
        .finally(() => process.stdout.write('', () => process.exit(0)));
    } else if (message.type === 'mcp-stdio' && !child) {
      relayMcp(message);
    } else if (message.type === 'mcp' && child) {
      child.stdin.write(`${JSON.stringify(message.message)}\n`);
    } else if (message.type === 'run' && !child) {
      runChain(message).finally(() => process.exit(0));
    }
  }
});

process.stdin.on('end', () => {
  aborted = true;
  child?.kill('SIGTERM');
  process.exit(0);
});
