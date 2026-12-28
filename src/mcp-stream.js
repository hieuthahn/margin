/**
 * Close a request's HTTP exchange once it is answered, cancelled or failed, since a server may leave the reply stream open.
 * A stream that ends unanswered, after the SDK's own reconnects, fails its request at once instead of after 60 seconds.
 * @template {import('@modelcontextprotocol/client').StreamableHTTPClientTransport} T
 * @param {T} transport a transport no client has connected yet
 * @returns {T}
 */
export function failCutRequests (transport) {
  const running = new Map();
  const send = transport.send.bind(transport);
  const finish = (id) => {
    const controller = running.get(String(id));
    running.delete(String(id));
    controller?.abort();

    return Boolean(controller);
  };
  let watched = null;
  // The SDK swaps this handler between its version probe and the session, so each request checks that it is still watched.
  const watchReplies = () => {
    if (transport.onmessage !== watched) {
      const receive = transport.onmessage;
      watched = (message, extra) => {
        receive?.(message, extra);
        if (message.method === undefined) {
          finish(message.id);
        }
      };
      transport.onmessage = watched;
    }
  };
  transport.send = (message, options) => {
    if (message.method === 'notifications/cancelled') {
      finish(message.params.requestId);
    }
    if (message.id === undefined || message.method === undefined) {
      return send(message, options);
    }
    watchReplies();
    const controller = new AbortController();
    running.set(String(message.id), controller);
    options?.requestSignal?.addEventListener('abort', () => finish(message.id), { once: true });

    return send(message, {
      ...options,
      requestSignal: controller.signal,
      onRequestStreamEnd: () => {
        options?.onRequestStreamEnd?.();
        // The SDK reads an error to its version probe as an older server, so a cut probe keeps its own timeout.
        if (finish(message.id) && message.method !== 'server/discover') {
          const mayHaveRun = message.method === 'tools/call' ? ' The tool may still have run.' : '';
          transport.onmessage?.({ jsonrpc: '2.0', id: message.id, error: { code: -32000, message: `The server closed the connection before it answered.${mayHaveRun}` } });
        }
      },
    }).catch((error) => {
      finish(message.id);
      throw error;
    });
  };

  return transport;
}
