/**
 * Fail a request as soon as its reply stream ends for good without an answer, instead of when the SDK's 60 second timer fires.
 * The SDK reports the end only after its own reconnects, so a server that can resume still gets them.
 * @template {import('@modelcontextprotocol/client').StreamableHTTPClientTransport} T
 * @param {T} transport a transport no client has connected yet
 * @returns {T}
 */
export function failCutRequests (transport) {
  const unanswered = new Set();
  const send = transport.send.bind(transport);
  transport.onmessage = ({ id, method }) => {
    if (method === undefined) {
      unanswered.delete(Number(id));
    }
  };
  transport.send = (message, options) => {
    // The SDK reads an error to its version probe as an older server, so a cut probe keeps its own timeout.
    if (message.id === undefined || message.method === undefined || message.method === 'server/discover') {
      return send(message, options);
    }
    unanswered.add(message.id);

    return send(message, {
      ...options,
      onRequestStreamEnd: () => {
        options?.onRequestStreamEnd?.();
        if (unanswered.delete(message.id)) {
          const mayHaveRun = message.method === 'tools/call' ? ' The tool may still have run.' : '';
          transport.onmessage?.({ jsonrpc: '2.0', id: message.id, error: { code: -32000, message: `The server closed the connection before it answered.${mayHaveRun}` } });
        }
      },
    });
  };

  return transport;
}
