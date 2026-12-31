import { canHostOverlay } from './overlay-hosts.js';

export function tabPanelSource (url) {
  const panel = new URL(chrome.runtime.getURL('panel.html'));
  const parsed = URL.canParse(url ?? '') ? new URL(url) : null;
  const source = parsed?.origin === panel.origin && parsed.pathname === panel.pathname ? parsed.searchParams.get('source') : null;

  return source && Number.isInteger(Number(source)) ? Number(source) : null;
}

const readTab = (id) => chrome.tabs.get(id).catch(() => undefined);

function sameChat (tab, sourceId) {
  return tabPanelSource(tab?.url) === sourceId && (!tab.pendingUrl || tab.pendingUrl === tab.url);
}

/**
 * Keep the originating chat until its destination opens and both tabs still belong to this return.
 * @param {number} chatId
 * @param {number} sourceId
 * @param {{ sidebar: boolean, prepare: Function, openNative: Function, openOverlay: Function }} actions
 */
export async function returnChat (chatId, sourceId, actions) {
  const [chat, source] = await Promise.all([readTab(chatId), readTab(sourceId)]);
  if (!chat?.active || !sameChat(chat, sourceId) || !source || sourceId === chatId) {
    return;
  }
  const native = actions.sidebar || !canHostOverlay(source.url);
  if (native) {
    actions.prepare(source);
  }
  const activated = await chrome.tabs.update(sourceId, { active: true }).catch(() => undefined);
  if (!activated?.active || activated.windowId !== source.windowId) {
    return;
  }
  const opened = await (native ? actions.openNative(activated) : actions.openOverlay(sourceId)).catch(() => false);
  const [current, original] = await Promise.all([readTab(sourceId), readTab(chatId)]);
  if (!current?.active || current.windowId !== source.windowId || !sameChat(original, sourceId) || original.windowId !== chat.windowId) {
    return;
  }
  if (chat.windowId !== source.windowId && !original.active) {
    return;
  }
  if (opened) {
    await chrome.tabs.remove(chatId);
  } else if (chat.windowId === source.windowId) {
    await chrome.tabs.update(chatId, { active: true });
  }
}
