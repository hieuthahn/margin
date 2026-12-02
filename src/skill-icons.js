const PATHS = Object.freeze({
  summary: '<path d="M4 6h16"/><path d="M4 12h10"/><path d="M4 18h14"/>',
  requirements: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M9 12h6"/><path d="M9 16h6"/>',
  design: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><circle cx="17.5" cy="17.5" r="3.5"/>',
  tasks: '<path d="M10 6h10"/><path d="M10 12h10"/><path d="M10 18h10"/><path d="m3 6 1.5 1.5L7 5"/><path d="m3 12 1.5 1.5L7 11"/><path d="m3 18 1.5 1.5L7 17"/>',
  explain: '<path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.1V17h6v-.2c0-.8.4-1.6 1-2.1A7 7 0 0 0 12 2z"/>',
  factcheck: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
  review: '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M6 8.5v7"/><path d="M18 15.5V9a3 3 0 0 0-3-3h-4"/><path d="m13 4-2 2 2 2"/>',
  debug: '<rect x="7" y="8" width="10" height="12" rx="5"/><path d="M12 8V5"/><path d="M4 12h3"/><path d="M17 12h3"/><path d="m5 18 2-1"/><path d="m19 18-2-1"/><path d="m5 6 2 2"/><path d="m19 6-2 2"/>',
  cheatsheet: '<path d="m8 7-5 5 5 5"/><path d="m16 7 5 5-5 5"/>',
  stories: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  meeting: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  competitors: '<path d="M3 21h18"/><path d="M7 17v-7"/><path d="M12 17V5"/><path d="M17 17v-4"/>',
  uxaudit: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  copy: '<path d="M4 7V5h16v2"/><path d="M9 19h6"/><path d="M12 5v14"/>',
  a11y: '<circle cx="12" cy="4.5" r="1.5"/><path d="m5 8 7 1.5L19 8"/><path d="M12 9.5V14l-3 7"/><path d="m12 14 3 7"/>',
  estimate: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  reply: '<path d="m9 14-5-5 5-5"/><path d="M4 9h10a6 6 0 0 1 6 6v5"/>',
  redflags: '<path d="M4 22V4"/><path d="M4 4h13l-2 4 2 4H4"/>',
});
const FALLBACK = '<path d="M12 3c.8 4 2.3 6.2 8 9-5.7 2.8-7.2 5-8 9-.8-4-2.3-6.2-8-9 5.7-2.8 7.2-5 8-9z"/>';

/**
 * Return the icon of a built-in skill, or a sparkle for the user's own skills.
 * @param {{ id: string }} skill
 * @returns {string}
 */
export function skillIcon (skill) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${PATHS[skill.id] ?? FALLBACK}</svg>`;
}
