import { one, set, motion, mark, choose, followTheme, demos, actions, zoomLabel } from './shared.js';
const zoom = one('.focusSide button');
zoom.setAttribute('aria-pressed', 'false');
zoom.onclick = () => {
  const on = one('.theatre').classList.toggle('zoom');
  zoom.setAttribute('aria-pressed', String(on));
  one('.viewer').scrollIntoView({ block: 'center', behavior: motion() ? 'smooth' : 'instant' });
  zoom.querySelector('span:last-child').textContent = on ? actions.unzoom : zoomLabel;
};
const v = one('video'),
  poster = one('#poster'),
  replay = one('.replay button');
let scheme,
  current = -1,
  posterScene = 0,
  posterPhase = 1;
const chapters = choose('.chapters', (i) => run(-1, i * 16));
const recordings = choose('.recordings', (i) => run(i, 0));
chapters.forEach((n, i) => (n.dataset.time = ['0:00', '0:16', '0:32', '0:48', '1:04'][i]));
const reading = one('.reading');
function readAnswer(i) {
  one('.reading .transcript').innerHTML = demos[i].filmAnswer || demos[i].answer;
}
readAnswer(0);
reading.querySelector('summary').onclick = () => {
  if (!reading.open) v.pause();
};
function display(i, phase = 1) {
  readAnswer(i);
  mark(chapters, i);
  posterScene = i;
  posterPhase = phase;
  set('.caption', phase ? demos[i].caption : demos[i].setup);
}
function run(i, sec, autoplay = true) {
  reading.open = false;
  current = i;
  one('.videoError').hidden = true;
  poster.hidden = true;
  v.hidden = false;
  const src = `./media/${demos[i]?.id || 'tour'}-${document.documentElement.lang}-${scheme}.mp4`;
  if (v.getAttribute('src') !== src || v.error) {
    v.src = src;
    v.load();
  }
  v.currentTime = sec;
  mark(recordings, i);
  if (i === -1) display(Math.min(4, Math.floor(sec / 16)), Number(sec % 16 >= 5.5));
  else {
    display(i, Number(sec >= 5.5));
    mark(chapters, -1);
  }
  if (autoplay)
    v.play().catch((e) => {
      if (e.name === 'NotSupportedError' && v.error) fail();
    });
}
function fail() {
  v.hidden = true;
  poster.hidden = false;
  one('.videoError').hidden = false;
  mark(recordings, -1);
}
v.onplay = () => {
  if (!v.paused) reading.open = false;
};
v.onerror = fail;
v.ontimeupdate = () => {
  const tour = current === -1;
  if (tour !== v.currentSrc.includes('tour-')) return;
  const t = v.currentTime,
    i = tour ? Math.min(4, Math.floor(t / 16)) : current,
    phase = Number(t - i * 16 * Number(tour) >= 5.5);
  if (i === posterScene && phase === posterPhase) return;
  display(i, phase);
  if (!tour) mark(chapters, -1);
};
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !one('dialog.reader').open && !v.paused) {
    v.pause();
    one('.watch button').focus();
  }
});
replay.onclick = () => run(-1, 0);
one('#poster button').onclick = () => {
  replay.click();
  v.focus({ preventScroll: true });
};
one('.watch button').onclick = () => {
  one('.theatre').scrollIntoView({ behavior: motion() ? 'smooth' : 'instant', block: 'center' });
  replay.click();
  v.focus({ preventScroll: true });
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden) v.pause();
});
followTheme((value) => {
  if (scheme === value) return;
  scheme = value;
  v.poster = one('#poster img').src = demos[0].shots[scheme].poster;
  if (!v.hidden && v.getAttribute('src')) {
    const opened = reading.open;
    run(current, v.currentTime, !v.paused);
    reading.open = opened;
  }
});
