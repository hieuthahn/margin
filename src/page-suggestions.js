const RULES = Object.freeze([
  { skill: 'summary', pattern: /^https:\/\/(www\.|m\.)?youtube\.com\/(watch|live\/|shorts\/)/ },
  { skill: 'requirements', pattern: /^https:\/\/(github\.com\/[^/]+\/[^/]+\/(issues|pull)\/\d+|[^/]+\.atlassian\.net\/(browse|jira|wiki)\/|linear\.app\/[^/]+\/issue\/|docs\.google\.com\/document\/|(www\.)?notion\.so\/|trello\.com\/c\/)/ },
  { skill: 'design', pattern: /^https:\/\/(www\.)?(dribbble\.com|behance\.net|awwwards\.com)\// },
]);

/**
 * Name the built-in skill that fits a page, such as requirements for a GitHub issue, or null when none stands out.
 * @param {string | undefined} url
 * @returns {string | null}
 */
export function suggestedSkill (url) {
  return RULES.find((rule) => rule.pattern.test(url ?? ''))?.skill ?? null;
}
