import { t } from './i18n.js';

const TIMESTAMP_PATTERN = /\[((?:\d{1,2}:)?\d{1,2}:\d{2})\]/g;
const SKIP_PARENTS = 'a, code, pre, button';

/**
 * Return the YouTube video id of a watch, live or shorts URL.
 * @param {string} url
 * @returns {string | null}
 */
export function youTubeVideoId (url) {
  try {
    const parsed = new URL(url);
    if (!/(^|\.)youtube\.com$/.test(parsed.hostname)) {
      return null;
    }

    return parsed.searchParams.get('v') ?? parsed.pathname.match(/^\/(?:live|shorts)\/([\w-]+)/)?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * Convert "h:mm:ss" or "m:ss" to seconds.
 * @param {string} label
 * @returns {number}
 */
function toSeconds (label) {
  return label.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

/**
 * Wrap timestamps in text nodes with buttons that seek the video.
 * @param {DocumentFragment | HTMLElement} root
 */
export function linkifyTimestamps (root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (node.parentElement?.closest(SKIP_PARENTS) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const textNodes = [];
  while (walker.nextNode()) {
    if (TIMESTAMP_PATTERN.test(walker.currentNode.nodeValue)) {
      textNodes.push(walker.currentNode);
    }
    TIMESTAMP_PATTERN.lastIndex = 0;
  }

  for (const node of textNodes) {
    const fragment = document.createDocumentFragment();
    let cursor = 0;
    for (const match of node.nodeValue.matchAll(TIMESTAMP_PATTERN)) {
      fragment.append(node.nodeValue.slice(cursor, match.index));
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'timestamp';
      button.dataset.seconds = String(toSeconds(match[1]));
      button.textContent = match[1];
      button.title = t('chat.playFrom', { time: match[1] });
      fragment.append(button);
      cursor = match.index + match[0].length;
    }
    fragment.append(node.nodeValue.slice(cursor));
    node.replaceWith(fragment);
  }
}

/**
 * Jump the YouTube tab playing this video to a time, opening it if needed.
 * @param {string} videoUrl
 * @param {number} seconds
 * @returns {Promise<void>}
 */
export async function seekVideo (videoUrl, seconds) {
  const videoId = youTubeVideoId(videoUrl);
  if (!videoId) {
    return;
  }

  const tabs = await chrome.tabs.query({ url: ['*://*.youtube.com/*'] });
  const tab = tabs.find((candidate) => youTubeVideoId(candidate.url ?? '') === videoId);
  if (!tab) {
    await chrome.tabs.create({ url: `https://www.youtube.com/watch?v=${videoId}&t=${seconds}s` });

    return;
  }

  await chrome.tabs.update(tab.id, { active: true });
  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    world: 'MAIN',
    args: [seconds],
    func: (targetSeconds) => {
      const player = document.querySelector('#movie_player');
      if (typeof player?.seekTo === 'function') {
        player.seekTo(targetSeconds, true);
        player.playVideo?.();

        return;
      }
      const video = document.querySelector('video');
      if (video) {
        video.currentTime = targetSeconds;
        video.play();
      }
    },
  });
}
