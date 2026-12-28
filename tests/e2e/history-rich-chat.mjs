const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
export const BROKEN_MARKDOWN = `${'>'.repeat(20000)} a`;
export const SENT_AT = Date.UTC(2026, 11, 1, 3, 4);

export const storedChat = (id, messages, extra = {}) => ({
  id,
  title: `Chat ${id}`,
  url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  preset: 'chat',
  sessions: {},
  createdAt: SENT_AT,
  updatedAt: SENT_AT,
  messages: messages.map(([role, text, fields], index) => ({ id: `${id}-${index}`, role, text, ...(role === 'user' ? { sentAt: SENT_AT + index * 60000 } : {}), ...fields })),
  ...extra,
});

export const richMessages = [
  ['user', 'Plain question'],
  ['assistant', '# Title\n\nText with `#1A1C1E`, `code`, [a link](https://example.com) and 1:23.\n\n```js\nconst value = 1;\n```\n', { provider: 'DeepSeek · m-a', usage: { input: 1200, output: 340 }, suggestions: ['Old suggestion'], feedback: 'up' }],
  ['user', 'Read `code` and **bold**\nsecond line', { context: [{ kind: 'file', name: 'brief.txt', size: 12 }, { kind: 'image', name: 'shot.png', thumb: PIXEL }, { kind: 'tab', name: 'Example', url: 'https://example.com/' }] }],
  ['assistant', '| A | B |\n| --- | --- |\n| 1 | **2** |\n\n- [ ] first\n- [x] second\n', { provider: 'DeepSeek · m-a' }],
  ['meta', 'Stopped'],
  ['user', 'Draw it', { context: [{ kind: 'file', name: 'plain.txt', size: 3 }] }],
  ['assistant', '```mermaid\nflowchart TD\n  A[Start] --> B[End]\n```\n\n```mermaid\nnot a diagram ((\n```\n', { provider: 'DeepSeek · m-a' }],
  ['user', '/summarize\nmissing skill', { preset: 'no-such-skill' }],
  ['assistant', `${'A long paragraph that wraps in the panel. '.repeat(30)}\n\n${Array.from({ length: 30 }, (_, line) => `${line + 1}. Point`).join('\n')}`, { provider: 'DeepSeek · m-a', suggestions: ['Next one?', 'Another?'] }],
];

export const sentMarkdown = [
  ['user', '```mermaid\nflowchart TD\n  A[Mine] --> B[End]\n```\n\n```mermaid\nnot a diagram ((\n```\n'],
  ['assistant', '```mermaid\nflowchart TD\n  A[Start] --> B[End]\n```\n\n- [ ] reply task\n'],
  ['user', '- [ ] milk\n- [x] bread'],
  ['assistant', 'Noted'],
];

export const longMessages = (count) => Array.from({ length: count }, (_, index) => (index % 2 ? ['assistant', `Reply ${index}\n\n- [ ] task`] : ['user', `Question **${index}**`]));
