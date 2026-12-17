const root = document.getElementById('settings');
const tabs = [...root.querySelectorAll('.tune-tabs button')],
  panes = [...root.querySelectorAll('.tune-copy>div')],
  imgs = root.querySelectorAll('.tune-shot img');
const show = (i) => {
  root.dataset.pane = String(i);
  tabs.forEach((b, k) => b.setAttribute('aria-pressed', String(k === i)));
  panes.forEach((p, k) => p.classList.toggle('on', k === i));
  imgs.forEach((m) => (m.alt = panes[i].dataset.alt));
};
tabs.forEach((b, i) => b.addEventListener('click', () => show(i)));
show(0);
