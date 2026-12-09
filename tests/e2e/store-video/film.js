/* global gsap */
const { copy, claimStart, endStart } = window.FILM;
const CAPTURE = { left: 96, top: 180, scale: 1.5 };
const PUSH = 1920 / 1440;
const PANEL_CENTER = { x: 1180, y: 540 };
const NOTE_X = 1690;
const MAX_LINE_WIDTH = 1728;

const toWorld = (x, y) => ({ x: CAPTURE.left + x * CAPTURE.scale, y: CAPTURE.top + y * CAPTURE.scale });

function fillLine (lineEl, { words, accent }) {
  const heading = lineEl.querySelector('.words');
  heading.replaceChildren(...words.flatMap((word, index) => {
    const span = document.createElement('span');
    span.textContent = word;
    if (index === accent) {
      span.className = 'accent';
    }

    return index === 0 ? [span] : [document.createTextNode(' '), span];
  }));
  const base = parseFloat(getComputedStyle(heading).fontSize);
  const width = heading.getBoundingClientRect().width;
  if (width > MAX_LINE_WIDTH) {
    heading.style.fontSize = `${Math.floor(base * MAX_LINE_WIDTH / width)}px`;
  }
  const accentSpan = heading.querySelector('.accent');
  const underline = lineEl.querySelector('.underline');
  Object.assign(underline.style, { left: `${accentSpan.offsetLeft}px`, top: `${accentSpan.offsetTop + accentSpan.offsetHeight * 0.92}px`, width: `${accentSpan.offsetWidth}px` });
}

/**
 * Work out the camera that frames the whole panel at one source pixel per screen pixel.
 * @param {{ left: number, top: number, width: number, height: number }} panel
 */
function cameraFor (panel) {
  const center = toWorld(panel.left + panel.width / 2, panel.top + panel.height / 2);

  return { scale: PUSH, x: PANEL_CENTER.x - center.x * PUSH, y: PANEL_CENTER.y - center.y * PUSH };
}

function layoutSection (section) {
  const { id, meta } = section;
  fillLine(document.getElementById(`${id}-line`), section);
  const camera = cameraFor(meta.panel);
  const anchor = meta.anchors[0];
  const note = document.getElementById(`${id}-note`);
  const arrow = document.getElementById(`${id}-arrow`);
  if (anchor === null || anchor === undefined || anchor > meta.thread.bottom - 12) {
    note.remove();
    arrow.remove();

    return { camera, hasNote: false };
  }
  const target = toWorld(meta.panel.left + meta.panel.width - 14, anchor);
  const noteLeft = (NOTE_X - camera.x) / camera.scale;
  note.textContent = section.note;
  Object.assign(note.style, { left: `${noteLeft}px`, top: `${target.y - 20}px` });
  const tail = noteLeft - 8;
  arrow.querySelector('.arrow-line').setAttribute('d', `M${tail} ${target.y} C${tail - 14} ${target.y - 4} ${target.x + 18} ${target.y - 3} ${target.x} ${target.y}`);
  arrow.querySelector('.arrow-head').setAttribute('d', `M${target.x + 12} ${target.y - 9} L${target.x} ${target.y} L${target.x + 13} ${target.y + 8}`);

  return { camera, hasNote: true };
}

function layoutEnd () {
  fillLine(document.getElementById('claim-line'), copy.claim);
  document.getElementById('end-word').replaceChildren(...[...'Margin'].map((letter) => Object.assign(document.createElement('span'), { textContent: letter })));
  document.getElementById('end-tagline').replaceChildren(...copy.tagline.map((text) => Object.assign(document.createElement('span'), { textContent: text })));
  document.getElementById('end-cta').textContent = copy.cta;
}

const drawOn = { strokeDashoffset: 0, opacity: 1 };
const drawOff = { strokeDashoffset: 1, opacity: 0 };

/**
 * Add one section: the line lands, the recording is taped down, the camera frames the panel while the answer arrives and scrolls, then a note points at it.
 * @param {gsap.core.Timeline} tl
 * @param {object} section
 * @param {{ camera: object, hasNote: boolean }} layout
 * @param {'words' | 'whip' | 'ink'} entrance
 */
function addSection (tl, section, { camera, hasNote }, entrance) {
  const { id, timing } = section;
  const t0 = timing.start;
  const world = `#${id}-world`;
  const line = `#${id}-line`;
  const words = `${line} .words span`;
  tl.set(`#${id}`, { autoAlpha: 1 }, t0);
  tl.set(`#${id}`, { autoAlpha: 0 }, t0 + timing.length);
  tl.set(world, { x: 0, y: 0, scale: 1, opacity: 1, filter: 'blur(0px)' }, t0);
  tl.set(line, { x: 0, y: 0, scale: 1 }, t0);
  if (entrance === 'words') {
    tl.fromTo(`${words}:not(:first-child)`, { opacity: 0, filter: 'blur(10px)' }, { opacity: 1, filter: 'blur(0px)', duration: 0.16, ease: 'power4.out', stagger: 0.12 }, t0 + 0.12);
  } else if (entrance === 'whip') {
    tl.fromTo(line, { x: 520, filter: 'blur(18px)' }, { x: 0, filter: 'blur(0px)', duration: 0.32, ease: 'expo.out' }, t0);
  } else {
    tl.fromTo(words, { color: '#cfc8ba' }, { color: (index, el) => (el.classList.contains('accent') ? '#5a55d6' : '#1d1b18'), duration: 0.12, ease: 'none', stagger: 0.09 }, t0 + 0.1);
  }
  tl.fromTo(`${line} .underline path`, drawOff, { ...drawOn, duration: 0.35, ease: 'power3.out' }, t0 + 0.45);
  tl.to(line, { y: 48 - 300, scale: 0.32, duration: 0.5, ease: 'power3.inOut' }, t0 + 1.0);
  tl.fromTo(`#${id}-capture`, { y: 90, scale: 1.04, opacity: 0 }, { y: 0, scale: 1, opacity: 1, duration: 0.55, ease: 'expo.out' }, t0 + 1.1);
  tl.fromTo(`#${id}-tape-a`, { scale: 1.6, opacity: 0, rotation: -24 }, { scale: 1, opacity: 1, rotation: -24, duration: 0.28, ease: 'back.out(1.6)' }, t0 + 1.45);
  tl.fromTo(`#${id}-tape-b`, { scale: 1.6, opacity: 0, rotation: 18 }, { scale: 1, opacity: 1, rotation: 18, duration: 0.28, ease: 'back.out(1.6)' }, t0 + 1.53);
  tl.to(world, { ...camera, duration: 0.65, ease: 'power2.inOut' }, t0 + timing.push);
  if (hasNote) {
    tl.fromTo(`#${id}-note`, { clipPath: 'inset(0% 100% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.45, ease: 'power1.inOut' }, t0 + timing.note);
    tl.fromTo(`#${id}-arrow .arrow-line`, drawOff, { ...drawOn, duration: 0.25, ease: 'power2.out' }, t0 + timing.note + 0.4);
    tl.fromTo(`#${id}-arrow .arrow-head`, drawOff, { ...drawOn, duration: 0.12, ease: 'power2.out' }, t0 + timing.note + 0.62);
  }
}

function build () {
  const layouts = copy.sections.map(layoutSection);
  layoutEnd();
  const [s1, s2, s3] = copy.sections;
  const tl = gsap.timeline({ paused: true });
  addSection(tl, s1, layouts[0], 'words');
  tl.to('#s1-world', { x: '-=1500', filter: 'blur(18px)', duration: 0.3, ease: 'power3.in' }, s2.timing.start - 0.3);

  addSection(tl, s2, layouts[1], 'whip');
  tl.fromTo('#flood', { scaleX: 0, transformOrigin: '0% 50%' }, { scaleX: 1, duration: 0.4, ease: 'power2.inOut' }, s3.timing.start - 0.5);
  tl.set('#flood', { transformOrigin: '100% 50%' }, s3.timing.start);
  tl.to('#flood', { scaleX: 0, duration: 0.4, ease: 'power2.inOut' }, s3.timing.start + 0.02);

  addSection(tl, s3, layouts[2], 'ink');
  tl.to('#s3-world', { scale: '*=0.55', x: '+=420', y: '+=240', opacity: 0, filter: 'blur(10px)', duration: 0.45, ease: 'power3.in' }, claimStart - 0.45);

  tl.fromTo('#claim-line .words span', { opacity: 0, filter: 'blur(8px)' }, { opacity: 1, filter: 'blur(0px)', duration: 0.14, ease: 'power4.out', stagger: 0.08 }, claimStart + 0.05);
  tl.fromTo('#claim-line .underline path', drawOff, { ...drawOn, duration: 0.35, ease: 'power3.out' }, claimStart + 0.6);
  tl.to('#claim-line .words span', { opacity: 0, filter: 'blur(8px)', duration: 0.15, ease: 'power2.in', stagger: 0.03 }, claimStart + 2.2);
  tl.to('#claim-line .underline path', { opacity: 0, duration: 0.15 }, claimStart + 2.3);

  tl.fromTo('#end-underline path', drawOff, { ...drawOn, duration: 0.4, ease: 'power3.out' }, endStart + 0.05);
  tl.fromTo('#end-icon', { y: -260, opacity: 0, rotation: -12 }, { y: 0, opacity: 1, rotation: 0, duration: 0.5, ease: 'back.out(1.3)' }, endStart + 0.1);
  tl.fromTo('#end-word span', { opacity: 0, filter: 'blur(8px)' }, { opacity: 1, filter: 'blur(0px)', duration: 0.14, ease: 'power3.out', stagger: 0.06 }, endStart + 0.45);
  tl.fromTo('#end-tagline span', { opacity: 0, color: '#cfc8ba' }, { opacity: 1, color: '#5b554c', duration: 0.12, stagger: 0.07 }, endStart + 0.9);
  tl.fromTo('#end-cta', { scale: 0.92, opacity: 0, filter: 'blur(6px)' }, { scale: 1, opacity: 1, filter: 'blur(0px)', duration: 0.45, ease: 'expo.out' }, endStart + 1.35);

  window.__timelines.main = tl;
}

Promise.all([
  document.fonts.load('750 270px "Bricolage Grotesque"', 'Review ỹ'),
  document.fonts.load('400 33px "Patrick Hand"', 'verdict ỹ'),
]).then(build);
