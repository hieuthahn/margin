const waiting = new Map();
let nextId = 0;

const DENIED = 'The user declined this call. Do not retry it unless the user asks.';

/**
 * Find the browser tool and action behind a CLI tool name, or null when the name is no action of a tool this turn started.
 * @param {Array<{ name: string, label: string, actions: Array<string> }>} tools
 * @param {string} toolName
 * @returns {string | null}
 */
export function actionLabel (tools, toolName) {
  const owner = tools.find((tool) => tool.actions.some((action) => toolName === `mcp__${tool.name}__${action}`));

  return owner ? `${owner.label} · ${toolName.slice(`mcp__${owner.name}__`.length)}` : null;
}

/**
 * Ask the browser to approve one tool call with its exact input, resolving true only on Allow.
 * @param {(message: object) => void} send
 * @param {string} name
 * @param {object} input
 * @returns {Promise<boolean>}
 */
export function askBrowser (send, name, input) {
  const id = ++nextId;

  return new Promise((resolve) => {
    waiting.set(id, resolve);
    send({ type: 'confirm-tool', id, name, input });
  });
}

/**
 * Settle the approval the browser answered.
 * @param {{ id: unknown, allowed: unknown }} message
 */
export function answerTool ({ id, allowed }) {
  waiting.get(id)?.(allowed === true);
  waiting.delete(id);
}

/**
 * Answer a Claude Code permission request: only an action of a started tool may run, and only once the browser allows it.
 * @param {{ request_id: string, request: { subtype: string, tool_name?: string, input?: object } }} event
 * @param {Array<{ name: string, label: string, actions: Array<string> }>} tools
 * @param {(message: object) => void} send
 * @returns {Promise<object>}
 */
export async function answerClaudeControl ({ request_id: requestId, request }, tools, send) {
  if (request?.subtype !== 'can_use_tool') {
    return { type: 'control_response', response: { subtype: 'error', request_id: requestId, error: 'Unsupported request.' } };
  }
  const label = actionLabel(tools, String(request.tool_name ?? ''));
  const input = request.input ?? {};
  const allowed = label !== null && await askBrowser(send, label, input);

  return {
    type: 'control_response',
    response: { subtype: 'success', request_id: requestId, response: allowed ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: DENIED } },
  };
}
