export function element (tag, className, text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;

  return node;
}

export function step (number, ...content) {
  const row = element('li', 'onboard-step');
  const badge = element('span', 'onboard-step-n', String(number));
  badge.setAttribute('aria-hidden', 'true');
  const body = element('div', 'onboard-step-body');
  body.append(...content);
  row.append(badge, body);

  return row;
}
