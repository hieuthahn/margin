/* global gsap */
const COPY = {
  en: {
    sections: [
      { words: ['Review', 'this', 'diff'], accent: 2, note: 'verdict first, in one line', noteY: 179, cover: [165, 420] },
      { words: ['Read', 'this', 'video'], accent: 2, note: 'the main point comes first', noteY: 220, cover: [140, 400] },
      { words: ['Which', 'one', 'to', 'buy?'], accent: 3, note: 'a pick, with the reason', noteY: 171, cover: [160, 420] },
    ],
    claim: { words: ['With', 'the', 'AI', 'you', 'already', 'use'], accent: 2 },
    tagline: ['Ask', 'the', 'page', 'you', 'are', 'reading'],
    cta: 'Add to Chrome',
  },
  vi: {
    sections: [
      { words: ['Review', 'diff', 'này'], accent: 1, note: 'kết luận ngay dòng đầu', noteY: 179, cover: [165, 420] },
      { words: ['Tóm', 'tắt', 'video'], accent: 2, note: 'ý chính nằm ngay đầu', noteY: 220, cover: [140, 400] },
      { words: ['Nên', 'mua', 'cái', 'nào?'], accent: 1, note: 'chọn một, kèm lý do', noteY: 170, cover: [160, 420] },
    ],
    claim: { words: ['Với', 'AI', 'bạn', 'đang', 'dùng'], accent: 1 },
    tagline: ['Hỏi', 'thẳng', 'trang', 'bạn', 'đang', 'đọc'],
    cta: 'Thêm vào Chrome',
  },
};

const CAPTURE = { left: 96, top: 250, scale: 1.25 };
const PUSH = 1.76;
const MAX_LINE_WIDTH = 1728;
const ids = ['s1', 's2', 's3'];

const lang = window.__hyperframes?.getVariables?.().lang === 'vi' ? 'vi' : 'en';
const copy = COPY[lang];
const root = document.getElementById('root');
root.classList.replace('lang-en', `lang-${lang}`);
document.documentElement.lang = lang;

const worldY = (rawY) => CAPTURE.top + rawY * CAPTURE.scale;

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
}

function fitLine (lineEl) {
  const heading = lineEl.querySelector('.words');
  const base = parseFloat(getComputedStyle(heading).fontSize);
  const width = heading.getBoundingClientRect().width;
  if (width > MAX_LINE_WIDTH) {
    heading.style.fontSize = `${Math.floor(base * MAX_LINE_WIDTH / width)}px`;
  }
  const accent = heading.querySelector('.accent');
  const underline = lineEl.querySelector('.underline');
  underline.style.left = `${accent.offsetLeft}px`;
  underline.style.top = `${accent.offsetTop + accent.offsetHeight * 0.92}px`;
  underline.style.width = `${accent.offsetWidth}px`;
}

function layoutSection (id, section) {
  const line = document.getElementById(`${id}-line`);
  fillLine(line, section);
  fitLine(line);
  const cover = document.getElementById(`${id}-cover`);
  const [top, bottom] = section.cover;
  Object.assign(cover.style, { left: `${688 * CAPTURE.scale}px`, top: `${top * CAPTURE.scale}px`, width: `${434 * CAPTURE.scale}px`, height: `${(bottom - top) * CAPTURE.scale}px` });
  const note = document.getElementById(`${id}-note`);
  note.textContent = section.note;
  const target = worldY(section.noteY);
  note.style.top = `${target - 28}px`;
  const tip = 1488;
  const arrow = document.getElementById(`${id}-arrow`);
  arrow.querySelector('.arrow-line').setAttribute('d', `M1562 ${target} C1534 ${target - 6} 1510 ${target - 3} ${tip} ${target}`);
  arrow.querySelector('.arrow-head').setAttribute('d', `M${tip + 18} ${target - 13} L${tip} ${target} L${tip + 19} ${target + 12}`);
  arrow.querySelectorAll('path').forEach((path) => {
    path.setAttribute('pathLength', '1');
    path.style.strokeDasharray = '1';
  });
}

function layoutEnd () {
  const word = document.getElementById('end-word');
  word.replaceChildren(...[...'Margin'].map((letter) => Object.assign(document.createElement('span'), { textContent: letter })));
  const tagline = document.getElementById('end-tagline');
  tagline.replaceChildren(...copy.tagline.map((text) => Object.assign(document.createElement('span'), { textContent: text })));
  document.getElementById('end-cta').textContent = copy.cta;
}

/**
 * Add one section's ritual: the line lands, the capture is taped down, the note points, the camera pushes in and the answer streams.
 * @param {gsap.core.Timeline} tl
 * @param {string} id
 * @param {number} t0
 * @param {object} section
 * @param {'words' | 'whip' | 'ink'} entrance
 */
function addSection (tl, id, t0, section, entrance) {
  const world = `#${id}-world`;
  const line = `#${id}-line`;
  const words = `${line} .words span`;
  tl.set(world, { x: 0, y: 0, scale: 1, opacity: 1, filter: 'blur(0px)' }, t0);
  tl.set(line, { x: 0, y: 0, scale: 1 }, t0);
  if (entrance === 'words') {
    tl.fromTo(`${words}:not(:first-child)`, { opacity: 0, filter: 'blur(10px)' }, { opacity: 1, filter: 'blur(0px)', duration: 0.16, ease: 'power4.out', stagger: 0.12 }, t0 + 0.12);
  } else if (entrance === 'whip') {
    tl.fromTo(line, { x: 520, filter: 'blur(18px)' }, { x: 0, filter: 'blur(0px)', duration: 0.32, ease: 'expo.out' }, t0);
  } else {
    tl.fromTo(words, { color: '#cfc8ba' }, { color: (index, el) => (el.classList.contains('accent') ? '#5a55d6' : '#1d1b18'), duration: 0.12, ease: 'none', stagger: 0.09 }, t0 + 0.1);
  }
  tl.fromTo(`${line} .underline path`, { strokeDashoffset: 1, opacity: 0 }, { strokeDashoffset: 0, opacity: 1, duration: 0.35, ease: 'power3.out' }, t0 + 0.45);
  tl.to(line, { y: 72 - 300, scale: 0.32, duration: 0.5, ease: 'power3.inOut' }, t0 + 1.0);
  tl.fromTo(`#${id}-capture`, { y: 90, scale: 1.04, opacity: 0 }, { y: 0, scale: 1, opacity: 1, duration: 0.55, ease: 'expo.out' }, t0 + 1.1);
  tl.fromTo(`#${id}-tape-a`, { scale: 1.6, opacity: 0, rotation: -24 }, { scale: 1, opacity: 1, rotation: -24, duration: 0.28, ease: 'back.out(1.6)' }, t0 + 1.5);
  tl.fromTo(`#${id}-tape-b`, { scale: 1.6, opacity: 0, rotation: 18 }, { scale: 1, opacity: 1, rotation: 18, duration: 0.28, ease: 'back.out(1.6)' }, t0 + 1.58);
  tl.fromTo(`#${id}-note`, { clipPath: 'inset(0% 100% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 0.55, ease: 'power1.inOut' }, t0 + 2.0);
  tl.fromTo(`#${id}-arrow .arrow-line`, { strokeDashoffset: 1, opacity: 0 }, { strokeDashoffset: 0, opacity: 1, duration: 0.25, ease: 'power2.out' }, t0 + 2.45);
  tl.fromTo(`#${id}-arrow .arrow-head`, { strokeDashoffset: 1, opacity: 0 }, { strokeDashoffset: 0, opacity: 1, duration: 0.12, ease: 'power2.out' }, t0 + 2.66);
  const panelLeft = CAPTURE.left + 685 * CAPTURE.scale;
  const focusY = worldY(section.cover[0] - 45);
  tl.to(world, { x: 860 - panelLeft * PUSH, y: 60 - focusY * PUSH, scale: PUSH, duration: 0.6, ease: 'power2.inOut' }, t0 + 2.75);
  tl.fromTo(`#${id}-cover`, { clipPath: 'inset(0% 0% 0% 0%)' }, { clipPath: 'inset(100% 0% 0% 0%)', duration: 1.6, ease: 'steps(9)' }, t0 + 3.35);
}

function build () {
  ids.forEach((id, index) => layoutSection(id, copy.sections[index]));
  const claimLine = document.getElementById('claim-line');
  fillLine(claimLine, copy.claim);
  fitLine(claimLine);
  layoutEnd();

  const tl = gsap.timeline({ paused: true });
  addSection(tl, 's1', 0, copy.sections[0], 'words');
  tl.to('#s1-world', { x: '-=1500', filter: 'blur(18px)', duration: 0.3, ease: 'power3.in' }, 5.7);

  addSection(tl, 's2', 6, copy.sections[1], 'whip');
  tl.fromTo('#flood', { scaleX: 0, transformOrigin: '0% 50%' }, { scaleX: 1, duration: 0.4, ease: 'power2.inOut' }, 11.5);
  tl.set('#flood', { transformOrigin: '100% 50%' }, 12.0);
  tl.to('#flood', { scaleX: 0, duration: 0.4, ease: 'power2.inOut' }, 12.02);

  addSection(tl, 's3', 12, copy.sections[2], 'ink');
  tl.to('#s3-world', { x: 960 - 960 * 0.55, y: 540 - 540 * 0.55, scale: 0.55, opacity: 0, filter: 'blur(10px)', duration: 0.45, ease: 'power3.in' }, 17.55);

  tl.fromTo('#claim-line .words span', { opacity: 0, filter: 'blur(8px)' }, { opacity: 1, filter: 'blur(0px)', duration: 0.14, ease: 'power4.out', stagger: 0.08 }, 18.05);
  tl.fromTo('#claim-line .underline path', { strokeDashoffset: 1, opacity: 0 }, { strokeDashoffset: 0, opacity: 1, duration: 0.35, ease: 'power3.out' }, 18.6);
  tl.to('#claim-line .words span', { opacity: 0, filter: 'blur(8px)', duration: 0.15, ease: 'power2.in', stagger: 0.03 }, 20.2);
  tl.to('#claim-line .underline path', { opacity: 0, duration: 0.15 }, 20.3);

  tl.fromTo('#end-underline path', { strokeDashoffset: 1, opacity: 0 }, { strokeDashoffset: 0, opacity: 1, duration: 0.4, ease: 'power3.out' }, 20.55);
  tl.fromTo('#end-icon', { y: -260, opacity: 0, rotation: -12 }, { y: 0, opacity: 1, rotation: 0, duration: 0.5, ease: 'back.out(1.3)' }, 20.6);
  tl.fromTo('#end-word span', { opacity: 0.0, filter: 'blur(8px)' }, { opacity: 1, filter: 'blur(0px)', duration: 0.14, ease: 'power3.out', stagger: 0.06 }, 20.95);
  tl.fromTo('#end-tagline span', { opacity: 0, color: '#cfc8ba' }, { opacity: 1, color: '#5b554c', duration: 0.12, stagger: 0.07 }, 21.4);
  tl.fromTo('#end-cta', { scale: 0.92, opacity: 0, filter: 'blur(6px)' }, { scale: 1, opacity: 1, filter: 'blur(0px)', duration: 0.45, ease: 'expo.out' }, 21.85);

  window.__timelines.main = tl;
}

Promise.all([
  document.fonts.load('750 270px "Bricolage Grotesque"', 'Review ỹ'),
  document.fonts.load('400 46px "Patrick Hand"', 'verdict ỹ'),
]).then(build);
