import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const rawDir = fileURLToPath(new URL('../out/store-raw/', import.meta.url));
const lang = process.argv[2] === 'vi' ? 'vi' : 'en';
const rate = 1.2;
const beat = 0.5;
const musicStart = 16.015;
const maxArrival = 3.3;

const COPY = {
  en: {
    sections: [
      { shot: '2-github', words: ['Review', 'this', 'diff'], accent: 2, note: 'verdict first, in one line' },
      { shot: '1-youtube', words: ['Read', 'this', 'video'], accent: 2, note: 'the main point comes first' },
      { shot: '3-shopping', words: ['Which', 'one', 'to', 'buy?'], accent: 3, note: 'a pick, with the reason' },
    ],
    claim: { words: ['With', 'the', 'AI', 'you', 'already', 'use'], accent: 2 },
    tagline: ['Ask', 'the', 'page', 'you', 'are', 'reading'],
    cta: 'Add to Chrome',
  },
  vi: {
    sections: [
      { shot: '2-github', words: ['Review', 'diff', 'này'], accent: 1, note: 'kết luận ngay dòng đầu' },
      { shot: '1-youtube', words: ['Tóm', 'tắt', 'video'], accent: 2, note: 'ý chính nằm ngay đầu' },
      { shot: '3-shopping', words: ['Nên', 'mua', 'cái', 'nào?'], accent: 1, note: 'chọn một, kèm lý do' },
    ],
    claim: { words: ['Với', 'AI', 'bạn', 'đang', 'dùng'], accent: 1 },
    tagline: ['Hỏi', 'thẳng', 'trang', 'bạn', 'đang', 'đọc'],
    cta: 'Thêm vào Chrome',
  },
};

const snap = (seconds) => Math.ceil(seconds / beat) * beat;
const round = (seconds) => Math.round(seconds * 1000) / 1000;
const copy = COPY[lang];
mkdirSync(`${here}assets/clips/${lang}`, { recursive: true });

let cursor = 0;
const sections = copy.sections.map((section, index) => {
  const meta = JSON.parse(readFileSync(`${rawDir}${lang}/${section.shot}.json`, 'utf8'));
  const clipFile = `assets/clips/${lang}/${section.shot}.mp4`;
  const { first, scroll, duration } = meta.clip;
  const squeeze = Math.min(1, maxArrival / (scroll - first));
  const graph = `[0:v]trim=0:${first},setpts=PTS-STARTPTS[a];[0:v]trim=${first}:${scroll},setpts=(PTS-STARTPTS)*${squeeze}[b];[0:v]trim=${scroll}:${duration},setpts=PTS-STARTPTS[c];[a][b][c]concat=n=3:v=1,fps=30[out]`;
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${rawDir}${lang}/${section.shot}.mp4`, '-filter_complex', graph, '-map', '[out]', '-an', '-c:v', 'libx264', '-preset', 'slow', '-crf', '14', '-g', '15', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${here}${clipFile}`]);
  const saved = (scroll - first) * (1 - squeeze);
  meta.clip = { duration: duration - saved, first, done: first + (meta.clip.done - first) * squeeze, scroll: scroll - saved, end: duration - saved };
  const clipStart = 1.1;
  const clipLength = meta.clip.duration / rate;
  const clipEnd = clipStart + clipLength;
  const length = snap(clipEnd + 1.2);
  const timing = {
    start: cursor,
    length,
    clipStart,
    clipLength: round(clipLength),
    push: round(Math.max(1.6, clipStart + (meta.clip.first - 0.1) / rate - 0.65)),
    reveal: round(clipStart + (meta.clip.first - 0.1) / rate),
    revealLength: round((meta.clip.scroll - meta.clip.first) / rate),
    note: round(clipEnd - 0.2),
  };
  cursor += length;

  return { id: `s${index + 1}`, ...section, meta, clipFile, timing };
});
const claimStart = cursor;
const endStart = claimStart + 2.5;
const total = endStart + 3.5;

const clipTags = sections.map(({ id, clipFile, timing }) => `<video id="${id}-clip" class="clip shot" src="${clipFile}" data-start="${round(timing.start + timing.clipStart)}" data-duration="${timing.clipLength}" data-playback-rate="${rate}" muted playsinline data-track-index="${2 + Number(id.at(1))}"></video>`);
const sfx = [
  ['whip', 'whoosh.mp3', sections[1].timing.start - 0.3 - 0.649, 1.8, 0.5],
  ['flood', 'swoosh.mp3', sections[2].timing.start - 0.2 - 0.897, 2.4, 0.45],
  ['pull', 'whoosh.mp3', claimStart - 0.25 - 0.649, 1.8, 0.4],
  ['mark', 'impact-bass-1.mp3', endStart + 0.3, 0.78, 0.7],
  ...sections.flatMap(({ id, timing }) => [
    [`${id}-tape`, 'tape-tear.mp3', timing.start + 1.5, 0.31, 0.5],
    [`${id}-pop`, 'pop.mp3', timing.start + 1.48, 0.29, 0.35],
    [`${id}-keys`, 'typing.mp3', timing.start + timing.reveal, Math.min(2.2, timing.revealLength), 0.2],
    [`${id}-pen`, 'pencil-writing.mp3', timing.start + timing.note, 0.6, 0.45],
  ]),
];
const audioTags = sfx.map(([id, file, start, duration, volume], index) => `<audio id="sfx-${id}" class="clip" src="assets/sfx/${file}" data-start="${round(Math.max(0, start))}" data-duration="${duration}" data-volume="${volume}" data-fade-out="0.15" data-track-index="${7 + (index % 3)}"></audio>`);

const sectionMarkup = sections.map(({ id, clipFile }, index) => `
      <div class="section" id="${id}">
        <div class="world" id="${id}-world">
          <div class="sheet" data-layout-ignore></div>
          <div class="capture" id="${id}-capture">
            <img class="still" src="${clipFile.replace('.mp4', '.png')}" alt="">
            ${clipTags[index]}
          </div>
          <div class="tape tape-a" id="${id}-tape-a"></div>
          <div class="tape tape-b" id="${id}-tape-b"></div>
          <p class="note" id="${id}-note"></p>
          <svg class="arrow" id="${id}-arrow" viewBox="0 0 1920 1080" fill="none" stroke="#5a55d6" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><path class="arrow-line" pathLength="1"/><path class="arrow-head" pathLength="1"/></svg>
          <div class="line" id="${id}-line"><h1 class="words"></h1><svg class="underline" viewBox="0 0 100 20" preserveAspectRatio="none" fill="none" stroke="#5a55d6" stroke-width="5" stroke-linecap="round"><path d="M2 13 C30 7 62 6 98 10" pathLength="1"/></svg></div>
        </div>
      </div>`).join('');

for (const { clipFile } of sections) {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-sseof', '-0.2', '-i', `${here}${clipFile}`, '-update', '1', '-frames:v', '1', `${here}${clipFile.replace('.mp4', '.png')}`]);
}

const film = { lang, rate, total, claimStart, endStart, copy: { ...copy, sections: sections.map(({ id, words, accent, note, meta, timing }) => ({ id, words, accent, note, meta, timing })) } };
writeFileSync(`${here}film-data.js`, `window.FILM = ${JSON.stringify(film, null, 2)};\n`);

const template = readFileSync(`${here}index.html.tpl`, 'utf8');
writeFileSync(`${here}index.html`, template
  .replaceAll('{{lang}}', lang)
  .replaceAll('{{total}}', String(total))
  .replaceAll('{{claimStart}}', String(claimStart))
  .replaceAll('{{endStart}}', String(endStart))
  .replaceAll('{{floodStart}}', String(sections[2].timing.start - 0.5))
  .replace('{{sections}}', sectionMarkup)
  .replace('{{audio}}', [`<audio id="music" class="clip" src="assets/bgm/track.mp3" data-start="0" data-duration="${total}" data-media-start="${musicStart}" data-volume="0.8" data-fade-out="1.5" data-track-index="6"></audio>`, ...audioTags].join('\n      ')));
console.log(`${lang}: ${total} s, sections ${sections.map((section) => section.timing.length).join(' + ')}`);
