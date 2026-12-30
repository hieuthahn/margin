import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { accountQueue, claudeUsage, codexUsage, describeAccounts, isSpent, runOnAccounts } from './accounts.mjs';
import { runAgy } from './agy.mjs';
import { approvedTools } from './approval.mjs';
import { child, CLAUDE_BIN, installedApps, runCli, startAppServer, WORK_DIR } from './cli.mjs';
import { forwardMcp, relaying, relayMcp, stopRelay } from './mcp-relay.mjs';
import { MAX_OUTGOING_BYTES, prependText, splitContent, withTranscript } from './content.mjs';
import { inspectDesignMd } from './design-md.mjs';
import { listLocalSkills, readLocalSkill } from './skills.mjs';
import { answerClaudeControl, answerTool } from './tool-gate.mjs';
import { resolveBrowserTools, toolActivity, userCodexServerOverrides, withToolInstructions } from './turn-tools.mjs';

let aborted = false;
let agy = null;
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
 * Make a function that tells the browser once that the model is thinking, without the thought itself.
 * @returns {() => void}
 */
function thinkingNotice () {
  let sent = false;

  return () => {
    if (!sent) {
      sent = true;
      send({ type: 'thinking' });
    }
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
 * @param {{ env: object, sessionId: string | null, last: boolean }} account
 * @returns {Promise<{ ok: boolean, text: string, sessionId: string | null, reason: string, limited: boolean, usage: object | null }>}
 */
async function runChatGpt (request, step, account) {
  const { sessionId } = account;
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
    '-c', `mcp_servers.${tool.name}.enabled_tools=${JSON.stringify(tool.allowed.filter((name) => !tool.actions.includes(name)))}`,
    ...(tool.blocked.length + tool.actions.length ? ['-c', `mcp_servers.${tool.name}.disabled_tools=${JSON.stringify([...tool.actions, ...tool.blocked])}`] : []),
    '-c', `mcp_servers.${tool.name}.default_tools_approval_mode="approve"`,
  ]);
  const args = ['app-server', '--disable', 'hooks', '--disable', 'plugins', '--disable', 'apps', ...userCodexServerOverrides(tools.map((tool) => tool.name), account.env.CODEX_HOME), ...toolConfig];

  let reply = '';
  let failure = '';
  let limited = false;
  let usage = null;
  const commentaryItems = new Set();
  const noteThinking = thinkingNotice();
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
    } else if (method === 'item/started' && params.item?.type === 'reasoning') {
      noteThinking();
    } else if (method === 'item/started' && params.item?.type === 'mcpToolCall') {
      send({ type: 'activity', label: toolActivity(tools, params.item.server, params.item.tool) });
    } else if (method === 'item/completed' && commentaryItems.has(params.item?.id) && params.item.text) {
      send({ type: 'activity', label: params.item.text.split('\n')[0].slice(0, 90) });
    } else if (method === 'error' && !params.willRetry) {
      failure = params.error?.message ?? 'Codex reported an error.';
      limited = params.error?.codexErrorInfo === 'usageLimitExceeded' && !reply;
    } else if (method === 'account/rateLimits/updated') {
      usage = codexUsage(params.rateLimits) ?? usage;
    } else if (method === 'thread/tokenUsage/updated' && params.tokenUsage?.last) {
      send({ type: 'usage', input: params.tokenUsage.last.inputTokens ?? 0, output: params.tokenUsage.last.outputTokens ?? 0, contextWindow: params.tokenUsage.modelContextWindow ?? null });
    } else if (method === 'turn/completed') {
      if (params.turn?.status !== 'completed') {
        failure ||= params.turn?.error?.message ?? `turn ${params.turn?.status}`;
      }
      finishTurn();
    }
  }, account.env);
  server.closed.then(finishTurn);

  const threadParams = { model: step.model, cwd: WORK_DIR, sandbox: 'read-only', approvalPolicy: 'never', baseInstructions: request.system };
  let threadId = sessionId;
  const initialized = await server.request('initialize', { clientInfo: { name: 'margin', version: '0.1.0' } });
  if (initialized.error) {
    failure = initialized.error.message;
  } else {
    server.notify('initialized');
    const limits = await server.request('account/rateLimits/read');
    usage = codexUsage(limits.result?.rateLimits);
    limited = !account.last && (limits.result?.ordinaryUsageAllowed === false || isSpent(usage));
  }
  if (limited) {
    failure = 'This account is near its usage limit.';
  } else if (!initialized.error) {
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

  return { ok: Boolean(reply) && !failure, text: reply, sessionId: threadId, reason: failure || (await server.closed).trim().slice(-600) || 'Codex did not answer.', limited, usage };
}

/**
 * Run one turn on Claude through Claude Code.
 * @param {object} request
 * @param {{ model: string, effort: string }} step
 * @param {{ env: object, sessionId: string | null }} account
 * @returns {Promise<{ ok: boolean, text: string, sessionId: string | null, reason: string, limited: boolean, usage: object | null }>}
 */
async function runClaude (request, step, account) {
  const { sessionId } = account;
  const { tools } = request.resolvedTools;
  const allowed = tools.flatMap((tool) => tool.allowed.filter((name) => !tool.actions.includes(name)).map((name) => `mcp__${tool.name}__${name}`));
  const gated = tools.some((tool) => tool.actions.length > 0);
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
    ...(gated ? ['--permission-prompt-tool', 'stdio'] : []),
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
  const noteThinking = thinkingNotice();
  let rateLimit = null;
  const { stderr } = await runCli(CLAUDE_BIN, args, input, (event, stdin) => {
    if (event.type === 'control_request') {
      answerClaudeControl(event, tools, send).then(stdin.write);
    } else if (event.type === 'stream_event') {
      const delta = event.event?.delta;
      if (event.event?.type === 'content_block_delta' && delta?.type === 'text_delta') {
        reply += delta.text;
        send({ type: 'delta', text: delta.text });
      } else if (event.event?.content_block?.type === 'thinking' || delta?.type === 'thinking_delta') {
        noteThinking();
      }
    } else if (event.type === 'assistant') {
      for (const block of event.message?.content ?? []) {
        if (block.type === 'tool_use') {
          const owner = tools.find((tool) => block.name.startsWith(`mcp__${tool.name}__`));
          send({ type: 'activity', label: toolActivity(tools, owner?.name ?? '', owner ? block.name.slice(`mcp__${owner.name}__`.length) : block.name) });
        }
      }
    } else if (event.type === 'rate_limit_event') {
      rateLimit = event.rate_limit_info;
    } else if (event.type === 'result') {
      resultEvent = event;
      stdin.end();
    }
  }, account.env, { holdInput: gated });
  const usage = claudeUsage(rateLimit);

  const resolved = Object.keys(resultEvent?.modelUsage ?? {}).find((name) => name.includes(step.model)) ?? Object.keys(resultEvent?.modelUsage ?? {})[0];
  if (resolved) {
    // A gateway such as magpie names models with a routing prefix, as in claude/claude-haiku-5-5.
    send({ type: 'model-version', provider: 'claude', model: step.model, version: resolved.split('/').at(-1) });
  }
  const tokens = resultEvent?.usage;
  if (tokens) {
    send({
      type: 'usage',
      input: (tokens.input_tokens ?? 0) + (tokens.cache_read_input_tokens ?? 0) + (tokens.cache_creation_input_tokens ?? 0),
      output: tokens.output_tokens ?? 0,
    });
  }
  if (resultEvent && !resultEvent.is_error) {
    if (!reply && resultEvent.result) {
      reply = String(resultEvent.result).slice(0, MAX_OUTGOING_BYTES);
      send({ type: 'delta', text: reply });
    }

    return { ok: true, text: reply, sessionId: resultEvent.session_id, reason: '', limited: false, usage };
  }
  const reason = String(resultEvent?.result ?? '').slice(0, 600) || stderr.trim().slice(-600) || 'Claude Code reported an error.';

  return {
    ok: Boolean(reply),
    text: reply,
    sessionId: resultEvent?.session_id ?? sessionId,
    reason,
    limited: !reply && (rateLimit?.status === 'rejected' || /usage limit|hit your (?:\w+ )?limit/i.test(reason)),
    usage,
  };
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
  request.resolvedTools.tools = await approvedTools(request.resolvedTools.tools, (tool) => send({ type: 'notice', code: 'tool-denied', label: tool.label }));
  request.system = withToolInstructions(request.system, request.resolvedTools.tools);
  for (const label of request.resolvedTools.missing) {
    send({ type: 'notice', code: 'tool-missing', label });
  }
  mkdirSync(WORK_DIR, { recursive: true });
  const failures = [];

  for (const [index, step] of request.chain.entries()) {
    send({ type: 'provider', provider: step.provider, model: step.model, effort: step.effort });
    const result = await runOnAccounts(
      step.provider,
      request.sessions?.[step.provider] ?? null,
      { order: request.accountOrder?.[step.provider] ?? [], off: request.accountsOff?.[step.provider] ?? [], selected: request.accountSelection?.[step.provider] },
      (account) => RUNNERS[step.provider](request, step, account),
      (label) => send({ type: 'notice', code: 'account-switched', label }),
    );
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

    if (agy) continue;
    if (message.type === 'ping') {
      send({ type: 'pong', accountSelection: true, agy: true });
    } else if ((message.type === 'agy-usage' || message.type === 'agy-run') && !child && !relaying()) {
      agy = new AbortController();
      process.once('SIGTERM', () => agy.abort());
      runAgy(message, agy.signal).then((result) => {
        if (!agy.signal.aborted) send({ type: 'agy', ...result });
        process.stdout.write('', () => process.exit(0));
      });
    } else if (message.type === 'list-models') {
      listCliModels()
        .then(send, (error) => send({ type: 'error', message: error.message }))
        .finally(() => process.stdout.write('', () => process.exit(0)));
    } else if (message.type === 'list-accounts') {
      const next = (provider) => accountQueue(provider, message.sessions?.[provider] ?? null, { order: message.accountOrder?.[provider] ?? [], off: message.accountsOff?.[provider] ?? [], selected: message.accountSelection?.[provider] })[0]?.key ?? null;
      send({ type: 'accounts', installed: installedApps(), claude: describeAccounts('claude'), chatgpt: describeAccounts('chatgpt'), next: { claude: next('claude'), chatgpt: next('chatgpt') } });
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
    } else if (message.type === 'mcp-stdio' && !child && !relaying()) {
      relayMcp(message, send);
    } else if (message.type === 'tool-answer') {
      answerTool(message);
    } else if (message.type === 'mcp' && relaying()) {
      forwardMcp(message.message);
    } else if (message.type === 'run' && !child && !relaying()) {
      // Only a panel that answers confirm-tool sends askActions; an older panel's allowActions would leave each action call waiting.
      runChain({ ...message, allowActions: message.askActions === true }).finally(() => process.exit(0));
    }
  }
});

process.stdin.on('end', () => {
  aborted = true;
  if (agy) return agy.abort();
  child?.kill('SIGTERM');
  stopRelay();
  process.exit(0);
});
