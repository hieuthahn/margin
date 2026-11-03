const EDITORS = {
  document: { kind: 'Google Docs', path: 'export?format=md' },
  spreadsheets: { kind: 'Google Sheets', path: 'export?format=csv' },
  presentation: { kind: 'Google Slides', path: 'export/txt' },
};

/**
 * Return the export address that gives a Google Docs, Sheets or Slides file as text, or null for any other page.
 * Google draws these editors on a canvas, so the page itself holds little of the file.
 * @param {string} pageUrl
 * @returns {{ url: string, kind: string } | null}
 */
export function googleExport (pageUrl) {
  const url = new URL(pageUrl);
  const match = url.hostname === 'docs.google.com' && url.pathname.match(/^(?:\/a\/[^/]+)?\/(document|spreadsheets|presentation)(?:\/u\/\d+)?\/d\/[\w-]+\//);
  if (!match) {
    return null;
  }
  const editor = EDITORS[match[1]];
  const gid = match[1] === 'spreadsheets' ? `${url.hash}&${url.search}`.match(/[#&?]gid=(\d+)/)?.[1] : '';

  return { url: `${url.origin}${match[0]}${editor.path}${gid ? `&gid=${gid}` : ''}`, kind: editor.kind };
}

/**
 * Fetch a text export from the page's own origin and return its text, or an error when the answer is not text. Runs in the page.
 * The export redirects to googleusercontent.com, which allows any origin only for requests without credentials.
 * @param {string} url
 * @param {number} [timeoutMs]
 * @returns {Promise<{ text?: string, error?: string }>}
 */
export async function fetchTextExport (url, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    const type = response.headers.get('content-type') ?? '';
    if (!response.ok || !/^text\/(?!html)/.test(type)) {
      return { error: `HTTP ${response.status} ${type}` };
    }

    return { text: (await response.text()).replace(/^\uFEFF/, '') };
  } catch (error) {
    return { error: String(error?.message ?? error) };
  } finally {
    clearTimeout(timer);
  }
}
