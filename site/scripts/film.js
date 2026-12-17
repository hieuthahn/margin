import { one, set, motion, mark, choose, demos } from './shared.js';
const starts = [0, 26, 37.5, 45.5, 52.5];
const answers = [17, 31, 41, 48.5, 56];
const v = one('video'),
  poster = one('#poster'),
  reading = one('.reading');
let scene = -1,
  phase = -1;
const chapters = choose('.chapters', (i) => play(starts[i]));
chapters.forEach((n, i) => (n.dataset.time = `0:${String(Math.floor(starts[i])).padStart(2, '0')}`));
function sceneAt(t) {
  return starts.findLastIndex((start) => t >= start);
}
function display(i, answered) {
  if (i === scene && answered === phase) return;
  if (i !== scene) one('.reading .transcript').innerHTML = demos[i].filmAnswer || demos[i].answer;
  scene = i;
  phase = answered;
  mark(chapters, i);
  set('.caption', answered ? demos[i].caption : demos[i].setup);
}
display(0, 1);
reading.querySelector('summary').onclick = () => {
  if (!reading.open) v.pause();
};
function play(sec) {
  reading.open = false;
  one('.videoError').hidden = true;
  poster.hidden = true;
  v.hidden = false;
  const src = `./media/film-${document.documentElement.lang}.mp4`;
  if (v.getAttribute('src') !== src || v.error) {
    v.src = src;
    v.load();
  }
  v.currentTime = sec;
  const i = sceneAt(sec);
  display(i, Number(sec >= answers[i]));
  v.play().catch((e) => {
    if (e.name === 'NotSupportedError' && v.error) fail();
  });
}
function fail() {
  v.hidden = true;
  poster.hidden = false;
  one('.videoError').hidden = false;
}
v.onplay = () => {
  if (!v.paused) reading.open = false;
};
v.onerror = fail;
v.ontimeupdate = () => {
  const i = sceneAt(v.currentTime);
  display(i, Number(v.currentTime >= answers[i]));
};
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !one('dialog.reader').open && !v.paused) {
    v.pause();
    one('.watch button').focus();
  }
});
one('.replay button').onclick = () => play(0);
one('#poster button').onclick = () => {
  play(0);
  v.focus({ preventScroll: true });
};
one('.watch button').onclick = () => {
  one('.theatre').scrollIntoView({ behavior: motion() ? 'smooth' : 'instant', block: 'center' });
  play(0);
  v.focus({ preventScroll: true });
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden) v.pause();
});
v.poster = one('#poster img').src;
