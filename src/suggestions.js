export const SUGGESTIONS_MARKER = '[[suggestions]]';

const PARTIAL_MARKER = /\n?\[\[?s?u?g?g?e?s?t?i?o?n?s?\]?$/;

/**
 * Return the part of a streamed reply that should be shown, hiding the suggestions block.
 * @param {string} raw
 * @returns {string}
 */
export function visibleReply (raw) {
  const markerIndex = raw.indexOf(SUGGESTIONS_MARKER);
  const visible = markerIndex === -1 ? raw.replace(PARTIAL_MARKER, '') : raw.slice(0, markerIndex);

  return visible.replace(/\n-{3,}\s*$/, '').trimEnd();
}

/**
 * Parse the follow-up suggestions written after the marker.
 * @param {string} raw
 * @returns {Array<string>}
 */
export function parseSuggestions (raw) {
  const markerIndex = raw.indexOf(SUGGESTIONS_MARKER);
  if (markerIndex === -1) {
    return [];
  }

  return raw
    .slice(markerIndex + SUGGESTIONS_MARKER.length)
    .split('\n')
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').replaceAll('`', '').replaceAll('**', '').trim())
    .filter((line) => line.length > 3)
    .slice(0, 3);
}
