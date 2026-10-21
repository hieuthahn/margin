import { GRANT_RESULT, GRANT_SPEC } from './frame-protocol.js';
import { applyI18n, initI18n, t } from './i18n.js';

const ALL_SITES = Object.freeze(['http://*/*', 'https://*/*']);
const PERMISSION_KEYS = Object.freeze({ nativeMessaging: 'grant.native', tabGroups: 'grant.tabGroups' });
const id = new URLSearchParams(location.search).get('id');

/**
 * Describe each requested origin and permission in words a person can judge.
 * @param {{ origins: Array<string>, permissions: Array<string> }} spec
 * @returns {Array<string>}
 */
function describeRequest ({ origins, permissions }) {
  const everySite = ALL_SITES.every((pattern) => origins.includes(pattern));
  const sites = everySite ? [t('grant.allSites')] : origins.map((pattern) => t('grant.site', { host: pattern.replace(/^\w+:\/\//, '').replace(/\/\*$/, '') }));

  return [...sites, ...permissions.map((name) => (PERMISSION_KEYS[name] ? t(PERMISSION_KEYS[name]) : t('grant.other', { name })))];
}

await initI18n();
applyI18n();
const spec = await chrome.runtime.sendMessage({ type: GRANT_SPEC, id });
if (!spec) {
  window.close();
} else {
  document.getElementById('grant-list').replaceChildren(...describeRequest(spec).map((line) => Object.assign(document.createElement('li'), { textContent: line })));
  document.getElementById('grant-allow').focus();
}
const answer = (granted) => chrome.runtime.sendMessage({ type: GRANT_RESULT, id, granted });
document.getElementById('grant-allow').addEventListener('click', () => {
  chrome.permissions.request(spec).then(answer, () => answer(false));
});
document.getElementById('grant-cancel').addEventListener('click', () => answer(false));
