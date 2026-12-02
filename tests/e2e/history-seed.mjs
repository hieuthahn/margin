export const HOUR = 3600e3;
export const DAY = 24 * HOUR;
export const startOfToday = () => new Date().setHours(0, 0, 0, 0);
let counter = 0;
export const conv = ({ title, url = '', at = Date.now(), question = `Question for ${title}`, pinned, extra = [] }) => ({
  id: `seed-${++counter}`,
  title,
  url,
  preset: 'chat',
  sessions: {},
  createdAt: at,
  updatedAt: at,
  ...(pinned ? { pinned: true } : {}),
  messages: [{ role: 'user', text: question }, { role: 'assistant', text: 'A short reply.' }, ...extra],
});
export const seed = (sw, list) => sw.evaluate((conversations) => chrome.storage.local.set({ conversations }), list);
export const openHistory = async (panel) => {
  await panel.click('#toggle-history');
  await panel.waitForSelector('#history-list .history-row, #history-list .history-empty');
};
