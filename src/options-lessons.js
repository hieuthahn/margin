import { t } from './i18n.js';
import { loadLessons, saveLessons } from './feedback-lessons.js';
import { loadSkills, skillLabel } from './skills.js';
import { taskLabel } from './settings.js';

/**
 * List the rules Margin learned from rated replies, by task, with a delete button per rule and one to clear them all.
 * @returns {Promise<void>}
 */
export async function mountLessonList () {
  const list = document.getElementById('lesson-list');
  const clear = document.getElementById('clear-lessons');
  const skills = await loadSkills();
  const nameOf = (task) => {
    const skill = skills.find((item) => item.id === task);

    return skill ? skillLabel(skill) : taskLabel(task);
  };

  const render = async () => {
    const lessons = await loadLessons();
    const tasks = Object.keys(lessons);
    clear.hidden = tasks.length === 0;
    if (tasks.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'hint lesson-empty';
      empty.textContent = t('options.lessonsEmpty');
      list.replaceChildren(empty);

      return;
    }
    list.replaceChildren(...tasks.map((task) => {
      const group = document.createElement('section');
      group.className = 'lesson-task';
      group.dataset.task = task;
      const title = document.createElement('h3');
      title.textContent = nameOf(task);
      const rules = document.createElement('ul');
      rules.append(...lessons[task].rules.map((rule, index) => {
        const item = document.createElement('li');
        const text = document.createElement('span');
        text.textContent = rule;
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'reset lesson-remove';
        remove.textContent = t('options.removeLesson');
        remove.addEventListener('click', async () => {
          const current = await loadLessons();
          current[task].rules.splice(index, 1);
          await saveLessons(current);
          render();
        });
        item.append(text, remove);

        return item;
      }));
      group.append(title, rules);

      return group;
    }));
  };

  clear.addEventListener('click', async () => {
    await saveLessons({});
    render();
  });
  await render();
}
