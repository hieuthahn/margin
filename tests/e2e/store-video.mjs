import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { repoDir } from './paths.mjs';

const lang = process.argv[2] ?? 'en';
const slides = [
  `${repoDir}/docs/store/promo-marquee.png`,
  ...['1-youtube', '2-github', '3-shopping', '4-article'].map((name) => `${repoDir}/docs/store/${lang}/${name}.png`),
];
const hold = 4;
const fade = 0.6;
const outDir = `${repoDir}/tests/e2e/out`;
const out = `${outDir}/promo-video-${lang}.mp4`;

const inputs = slides.flatMap((path) => ['-loop', '1', '-t', String(hold + fade), '-i', path]);
const fit = slides.map((_, index) => `[${index}:v]scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=0x161513,setsar=1,fps=30,format=yuv420p[s${index}]`);
const joins = slides.slice(1).map((_, index) => {
  const from = index === 0 ? '[s0]' : `[x${index}]`;
  const offset = (index + 1) * hold;

  return `${from}[s${index + 1}]xfade=transition=fade:duration=${fade}:offset=${offset}[x${index + 1}]`;
});

mkdirSync(outDir, { recursive: true });
execFileSync('ffmpeg', [
  '-y', '-loglevel', 'error',
  ...inputs,
  '-filter_complex', [...fit, ...joins].join(';'),
  '-map', `[x${slides.length - 1}]`,
  '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-movflags', '+faststart',
  out,
], { stdio: 'inherit' });
console.log(out);
