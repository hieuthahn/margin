export const MAX_OUTGOING_BYTES = 900_000;

/**
 * Split request content into prompt text and base64 images.
 * @param {string | Array<object>} content
 * @returns {{ text: string, images: Array<{ mediaType: string, data: string }> }}
 */
export function splitContent (content) {
  if (typeof content === 'string') {
    return { text: content, images: [] };
  }

  return {
    text: content.filter((block) => block.type === 'text').map((block) => block.text).join('\n\n'),
    images: content
      .filter((block) => block.type === 'image')
      .map((block) => ({ mediaType: block.source.media_type, data: block.source.data })),
  };
}

/**
 * Prefix a prior transcript so a model without the session still has the context.
 * @param {string} text
 * @param {Array<{ role: string, text: string }>} transcript
 * @returns {string}
 */
export function withTranscript (text, transcript) {
  if (!transcript?.length) {
    return text;
  }
  const lines = transcript.map((message) => `${message.role === 'user' ? 'User' : 'Assistant'}: ${message.text}`);

  return [
    '<previous_conversation note="answered by another model; re-read the page with the browser tools if you need its content">',
    ...lines,
    '</previous_conversation>',
    '',
    text,
  ].join('\n');
}

/**
 * Apply a transform to the text part of request content.
 * @param {string | Array<object>} content
 * @param {(text: string) => string} transform
 * @returns {string | Array<object>}
 */
export function prependText (content, transform) {
  if (typeof content === 'string') {
    return transform(content);
  }
  let applied = false;

  return content.map((block) => {
    if (block.type !== 'text' || applied) {
      return block;
    }
    applied = true;

    return { ...block, text: transform(block.text) };
  });
}

/**
 * Shrink an MCP message that would overflow the browser's message limit, or turn it into an error for its request.
 * @param {object} message
 * @returns {object}
 */
export function capMcpMessage (message) {
  const content = message.result?.content;
  if (Array.isArray(content)) {
    const share = Math.floor(MAX_OUTGOING_BYTES / 2 / Math.max(content.length, 1));
    const capped = { ...message, result: { ...message.result, content: content.map((part) => (part.type === 'text'
      ? { type: 'text', text: part.text.length > share ? `${part.text.slice(0, share)}\n[cut to fit Margin's message limit]` : part.text }
      : { type: 'text', text: `[${part.type} left out: too large for Margin's message limit]` })) } };
    if (Buffer.byteLength(JSON.stringify(capped)) < MAX_OUTGOING_BYTES) {
      return capped;
    }
  }

  return { jsonrpc: '2.0', id: message.id, error: { code: -32000, message: 'The tool result was too large for Margin to pass on.' } };
}
