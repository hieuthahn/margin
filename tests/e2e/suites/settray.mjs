import { setup, ok, showAllSkills } from '../harness.mjs';

const names = ['Viết lại toàn bộ đặc tả kỹ thuật cho khách hàng doanh nghiệp lớn trước buổi họp thứ hai tuần sau', 'Supercalifragilisticexpialidocious-requirements-extractor-v2', '要件を整理する 📋', 'A', ...Array.from({ length: 10 }, (_, index) => `Kỹ năng ${index + 1}`)];
const skills = names.map((label, index) => ({ id: `own-${index}`, label, slash: `own${index}`, instruction: 'Do it.', needs: 'page', profile: 'chat', enabled: true, source: 'user' }));
const { context, page, panel, server } = await setup({ storage: { barExpanded: true, role: ['developer'], skills, skillPins: Object.fromEntries(skills.map((skill) => [skill.id, false])) } });
await page.setViewportSize({ width: 900, height: 460 });
await panel.waitForSelector('.preset-open');
await showAllSkills(panel);
await panel.waitForTimeout(400);
await panel.hover('.preset-run[data-preset="own-0"]');

const tray = await panel.evaluate(() => {
  const box = document.querySelector('.preset-tray');
  const rect = box.getBoundingClientRect();
  const rows = [...box.querySelectorAll('.preset-section[aria-label="Của bạn"] .preset-run')];
  const long = rows[0];
  const label = long.querySelector('.preset-label');
  const slash = long.querySelector('.preset-slash').getBoundingClientRect();
  const toggle = document.querySelector('.preset-open').getBoundingClientRect();

  return {
    top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, width: document.documentElement.clientWidth, toggleTop: toggle.top,
    scrolls: box.scrollHeight > box.clientHeight && getComputedStyle(box).overflowY === 'auto',
    truncated: label.scrollWidth > label.clientWidth && getComputedStyle(label).textOverflow === 'ellipsis',
    slashInside: slash.right <= rect.right && slash.left >= rect.left,
    wordInside: rows[1].querySelector('.preset-label').getBoundingClientRect().right <= rect.right,
    sparkles: rows.every((row) => row.querySelector('.preset-icon svg path')),
    count: rows.length,
  };
});
ok('fourteen own skills open under their own heading', tray.count === 14, JSON.stringify(tray));
ok('a popover taller than the room above scrolls and stays inside the window', tray.scrolls && tray.top >= 0 && tray.bottom <= tray.toggleTop && tray.left >= 0 && tray.right <= tray.width, JSON.stringify(tray));
ok('a long skill name ends in an ellipsis and keeps its hovered slash command inside the row', tray.truncated && tray.slashInside, JSON.stringify(tray));
ok('one unbroken word stays inside the popover', tray.wordInside, JSON.stringify(tray));
ok('own skills get the fallback icon', tray.sparkles, JSON.stringify(tray));
const tip = await panel.getAttribute('.preset-run[data-preset="own-0"]', 'title');
ok('a long name keeps its full text and slash command in the run button tooltip', tip === `${names[0]} · /own0`, tip);
await context.close();
server.close();
