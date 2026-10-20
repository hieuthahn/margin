import { setup, ok } from '../harness.mjs';

const { context, panel, server, chats } = await setup();
const sent = async (label) => {
  await panel.click(`.preset:has-text("${label}")`);
  await panel.waitForFunction(() => document.querySelectorAll('.message.assistant .reply-actions').length === 1, null, { timeout: 15000 });
  const user = JSON.stringify(chats().at(-1).json.messages.at(-1).content);
  await panel.click('#new-chat');
  await panel.waitForSelector('.preset');
  return user;
};
const requirements = await sent('Yêu cầu khách hàng');
ok('requirements lead with the goal and keep the client details', requirements.includes('Lead with what the client wants built') && requirements.includes('numbers with their units, dates, budgets'));
ok('requirements group by feature area and mark inferences', requirements.includes('Group requirements by feature area') && requirements.includes('never present a guess as stated'));
ok('requirements headings follow the answer language', requirements.includes('Mục tiêu, Yêu cầu chức năng') && requirements.includes('leaving out any part the material does not cover'));
ok('requirements make the diagram conditional', requirements.includes('only when the material describes a flow of 4 or more steps'));
const tasks = await sent('Chia việc');
ok('tasks lead with the outcome and keep names verbatim', tasks.includes('Lead with the outcome') && tasks.includes('Keep names exactly as the material gives them'));
ok('tasks headings follow the answer language', tasks.includes('Mục tiêu, Việc cần làm, Kiểm tra and Rủi ro và câu hỏi mở'));
await context.close(); server.close();
