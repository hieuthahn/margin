import { t } from './i18n.js';
import { DEFAULT_ROLE, ROLES } from './prompts.js';

/**
 * Mount one toggle per role, keeping at least one on, and expose the picked ids in role order.
 * @param {HTMLElement} slot
 * @returns {{ value: Array<string> }}
 */
export function mountRolePicker (slot) {
  const group = document.createElement('div');
  group.className = 'role-options';
  group.id = 'role';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', t('options.role'));
  for (const role of ROLES) {
    const option = document.createElement('label');
    option.className = 'role-option';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = role.id;
    box.checked = role.id === DEFAULT_ROLE;
    option.append(box, Object.assign(document.createElement('span'), { textContent: t(role.labelKey) }));
    group.append(option);
  }
  group.addEventListener('change', (event) => {
    if (!group.querySelector('input:checked')) {
      event.target.checked = true;
    }
  });
  slot.append(group);
  const boxes = [...group.querySelectorAll('input')];

  return {
    get value () {
      return boxes.filter((box) => box.checked).map((box) => box.value);
    },
    set value (ids) {
      for (const box of boxes) {
        box.checked = ids.includes(box.value);
      }
    },
  };
}
