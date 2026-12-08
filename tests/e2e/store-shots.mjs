import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { repoDir } from './paths.mjs';
import { buildExtension, prepareAllSites } from './prepare.mjs';
import { capture } from './store-shots/capture.mjs';
import { frameAll } from './store-shots/frame.mjs';
import { shots } from './store-shots/shots.mjs';

const args = process.argv.slice(2);
const reuse = args.includes('--frame-only');
const names = args.filter((arg) => !arg.startsWith('--') && !['en', 'vi'].includes(arg));
const langs = args.filter((arg) => ['en', 'vi'].includes(arg));
const rawDir = `${repoDir}/tests/e2e/out/store-raw`;
const picked = shots.filter((shot) => !names.length || names.includes(shot.name));

if (!reuse) {
  buildExtension();
  await prepareAllSites();
}
for (const lang of langs.length ? langs : ['en', 'vi']) {
  await mkdir(`${rawDir}/${lang}`, { recursive: true });
  for (const shot of picked) {
    const raw = `${rawDir}/${lang}/${shot.name}.png`;
    if (reuse) {
      console.log(shot.name, lang, existsSync(raw) ? 'reused' : 'no capture yet, run without --frame-only');
      continue;
    }
    const saved = await capture(shot, lang, raw).catch((error) => console.log(shot.name, lang, error.message.split('\n')[0]));
    console.log(shot.name, lang, saved ? 'captured' : 'not captured');
  }
  await frameAll(picked, lang, rawDir, `${repoDir}/docs/store/${lang}`);
}
