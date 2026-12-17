/**
 * Read the YouTube player response and fetch the best caption track. Runs in the page MAIN world.
 * @returns {Promise<{ title: string, channel: string, description: string, transcript: string | null, source: string }>}
 */
export async function readYouTubeFromPlayer () {
  const player = document.querySelector('#movie_player');
  const response = player?.getPlayerResponse?.() ?? window.ytInitialPlayerResponse ?? null;
  const details = response?.videoDetails ?? {};
  const tracks = response?.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
  const meta = {
    title: details.title ?? document.title,
    channel: details.author ?? '',
    description: details.shortDescription ?? '',
  };

  const languagePreference = ['vi', 'en'];
  const rankTrack = (track) => {
    const languageRank = languagePreference.indexOf(track.languageCode.split('-')[0]);
    const manualBonus = track.kind === 'asr' ? 0 : 10;

    return manualBonus + (languageRank === -1 ? 0 : 5 - languageRank);
  };
  const track = [...tracks].sort((left, right) => rankTrack(right) - rankTrack(left))[0];
  if (!track) {
    return { ...meta, transcript: null, source: 'none' };
  }

  try {
    const body = await fetch(`${track.baseUrl}&fmt=json3`, { credentials: 'include' }).then((result) => result.text());
    if (!body) {
      return { ...meta, transcript: null, source: 'empty-caption-body' };
    }

    const formatTime = (ms) => {
      const totalSeconds = Math.floor(ms / 1000);
      const minutes = Math.floor(totalSeconds / 60);
      const seconds = String(totalSeconds % 60).padStart(2, '0');

      return `${minutes}:${seconds}`;
    };
    const lines = (JSON.parse(body).events ?? [])
      .filter((event) => event.segs)
      .map((event) => {
        const text = event.segs.map((segment) => segment.utf8).join('').replace(/\s+/g, ' ').trim();

        return text ? `[${formatTime(event.tStartMs ?? 0)}] ${text}` : '';
      })
      .filter(Boolean);

    return { ...meta, transcript: lines.join('\n'), source: `captions:${track.languageCode}` };
  } catch (error) {
    return { ...meta, transcript: null, source: `caption-error:${String(error)}` };
  }
}

/**
 * Open the transcript panel and read its segments from the DOM. Runs in the page MAIN world.
 * @returns {Promise<string | null>}
 */
export async function readYouTubeFromTranscriptPanel () {
  const panelSelector = 'ytd-engagement-panel-section-list-renderer[target-id*="transcript"]';
  const segmentSelector = 'ytd-transcript-segment-renderer, transcript-segment-view-model';
  const readSegments = () => [...document.querySelectorAll(segmentSelector)]
    .map((segment) => segment.innerText.replace(/\s+/g, ' ').trim().replace(/^((?:\d{1,2}:)?\d{1,2}:\d{2})\s*/, '[$1] '))
    .filter(Boolean);

  const panelWasOpen = [...document.querySelectorAll(panelSelector)]
    .some((panel) => panel.getAttribute('visibility') === 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED');
  const hider = document.createElement('style');
  if (!panelWasOpen) {
    hider.textContent = `${panelSelector} { opacity: 0 !important; pointer-events: none !important; }`;
    document.head.append(hider);
  }

  try {
    if (readSegments().length === 0) {
      const button = document.querySelector('ytd-video-description-transcript-section-renderer button')
        ?? [...document.querySelectorAll('button')].find((candidate) => /transcript|bản chép lời/i.test(candidate.innerText));
      button?.click();
    }

    for (let attempt = 0; attempt < 40; attempt += 1) {
      const segments = readSegments();
      if (segments.length > 0) {
        return segments.join('\n');
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }

    return null;
  } finally {
    if (!panelWasOpen) {
      for (const panel of document.querySelectorAll(panelSelector)) {
        panel.setAttribute('visibility', 'ENGAGEMENT_PANEL_VISIBILITY_HIDDEN');
      }
      setTimeout(() => hider.remove(), 300);
    }
  }
}

/**
 * Collect CSS custom properties and a computed-style histogram of visible elements. Runs in the page.
 * @returns {object}
 */
export function collectDesignSignals () {
  const MAX_ELEMENTS = 2500;
  const TOP = 24;
  const tally = () => new Map();
  const bump = (map, key) => {
    if (key) {
      map.set(key, (map.get(key) ?? 0) + 1);
    }
  };
  const top = (map, limit = TOP) => [...map.entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, limit)
    .map(([value, count]) => ({ value, count }));
  const isTransparent = (color) => !color || color === 'transparent' || /rgba\([^)]*,\s*0\)$/.test(color);

  const customProperties = new Map();
  const collectRules = (rules) => {
    for (const rule of rules) {
      if (rule.cssRules) {
        collectRules(rule.cssRules);
      }
      if (!rule.style) {
        continue;
      }
      for (const name of rule.style) {
        if (name.startsWith('--') && !customProperties.has(name)) {
          customProperties.set(name, rule.style.getPropertyValue(name).trim());
        }
      }
    }
  };
  for (const sheet of document.styleSheets) {
    try {
      collectRules(sheet.cssRules);
    } catch {
      // noop
    }
  }
  const rootStyle = getComputedStyle(document.documentElement);
  for (const name of rootStyle) {
    if (name.startsWith('--') && !customProperties.has(name)) {
      customProperties.set(name, '');
    }
  }
  const variables = [...customProperties.entries()].slice(0, 800).map(([name, declared]) => ({
    name,
    declared,
    resolved: rootStyle.getPropertyValue(name).trim(),
  }));

  const textColors = tally();
  const backgrounds = tally();
  const borders = tally();
  const families = tally();
  const radii = tally();
  const shadows = tally();
  const spacing = tally();
  const typeByTag = new Map();

  const elements = [...document.body.querySelectorAll('*')].slice(0, MAX_ELEMENTS * 3);
  let sampled = 0;
  for (const element of elements) {
    if (sampled >= MAX_ELEMENTS) {
      break;
    }
    const box = element.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) {
      continue;
    }
    sampled += 1;
    const style = getComputedStyle(element);
    const hasOwnText = [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim());

    if (hasOwnText) {
      if (!isTransparent(style.color)) {
        bump(textColors, style.color);
      }
      bump(families, style.fontFamily);
      const tag = element.tagName.toLowerCase();
      const typeKey = `${style.fontSize} / ${style.lineHeight} / ${style.fontWeight} / ${style.letterSpacing}`;
      if (!typeByTag.has(tag)) {
        typeByTag.set(tag, tally());
      }
      bump(typeByTag.get(tag), typeKey);
    }
    if (!isTransparent(style.backgroundColor)) {
      bump(backgrounds, style.backgroundColor);
    }
    if (parseFloat(style.borderTopWidth) > 0 && !isTransparent(style.borderTopColor)) {
      bump(borders, `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`);
    }
    if (style.borderRadius !== '0px') {
      bump(radii, style.borderRadius);
    }
    if (style.boxShadow !== 'none') {
      bump(shadows, style.boxShadow);
    }
    for (const value of [style.paddingTop, style.paddingLeft, style.marginTop, style.gap]) {
      if (value && value !== '0px' && value !== 'normal') {
        bump(spacing, value);
      }
    }
  }

  const typography = [...typeByTag.entries()]
    .filter(([tag]) => /^(h[1-6]|p|a|button|li|span|label|input|small|strong)$/.test(tag))
    .map(([tag, counts]) => ({ tag, styles: top(counts, 4) }));

  const describeControl = (element) => {
    const style = getComputedStyle(element);

    return {
      text: element.innerText?.trim().slice(0, 40) ?? '',
      color: style.color,
      background: style.backgroundColor,
      border: `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`,
      radius: style.borderRadius,
      padding: `${style.paddingTop} ${style.paddingRight} ${style.paddingBottom} ${style.paddingLeft}`,
      font: `${style.fontWeight} ${style.fontSize}/${style.lineHeight} ${style.fontFamily}`,
      shadow: style.boxShadow,
    };
  };
  const controls = {
    buttons: [...document.querySelectorAll('button, a[role="button"], .btn, [class*="button"]')].slice(0, 8).map(describeControl),
    inputs: [...document.querySelectorAll('input:not([type="hidden"]), textarea, select')].slice(0, 5).map(describeControl),
  };

  return {
    url: location.href,
    title: document.title,
    fontLinks: [...document.querySelectorAll('link[href*="fonts"]')].map((link) => link.href).slice(0, 10),
    bodyBackground: getComputedStyle(document.body).backgroundColor,
    sampledElements: sampled,
    variables,
    textColors: top(textColors),
    backgrounds: top(backgrounds),
    borders: top(borders, 12),
    fontFamilies: top(families, 8),
    typography,
    radii: top(radii, 12),
    shadows: top(shadows, 10),
    spacing: top(spacing, 20),
    controls,
  };
}

/**
 * Return the selected text and the page's main content as Markdown, falling back to the whole visible page.
 * @returns {{ title: string, url: string, byline: string, selection: string, text: string, source: string, area: number }}
 */
export function readArticle () {
  const selection = String(window.getSelection?.() ?? '').trim();
  const area = innerWidth * innerHeight;
  // An unrendered frame's innerText falls back to textContent, which includes the source of its scripts.
  const visible = area > 0 ? document.body?.innerText ?? '' : '';
  const countWords = (text) => text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
  const base = { title: document.title, url: location.href, byline: '', selection, area };
  const wholePage = () => {
    const markdown = visible && typeof window.__marginPageMarkdown === 'function' ? window.__marginPageMarkdown(document) : '';

    return { ...base, text: markdown || visible, source: markdown ? 'page' : 'body' };
  };

  if (typeof window.__marginReadability !== 'function') {
    return wholePage();
  }

  try {
    const article = window.__marginReadability(document);
    if (!article?.textContent?.trim()) {
      return wholePage();
    }
    const content = new DOMParser().parseFromString(article.content ?? '', 'text/html').body;
    const text = window.__marginMarkdown(content) || article.textContent.trim();
    const words = countWords(text);
    // Readability keeps one teaser of a home or feed page; .MD this page uses the same 150-word, 3x rule.
    // Search results are a grid: 8+ headings that Readability mostly drops. The 3x rule then applies at any length.
    const headings = [...document.querySelectorAll('h2, h3')].filter((heading) => heading.checkVisibility() && heading.innerText.trim() && !heading.closest('aside, nav, header, footer')).length;
    const grid = headings >= 8 && content.querySelectorAll('h2, h3').length < headings / 2 && window.__marginReaderable?.(document) === false;
    if ((words < 150 || grid) && countWords(visible) > words * 3) {
      const page = wholePage();
      if (countWords(page.text) > words) {
        return page;
      }
    }

    return { ...base, title: article.title || document.title, byline: article.byline ?? '', text, source: 'readability' };
  } catch {
    return wholePage();
  }
}
