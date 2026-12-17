import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';

const input = resolve(process.argv[2] || 'tests/e2e/out/design-review/live/ardia/real/genuine');
const output = join(import.meta.dirname, '.media');
mkdirSync(output, { recursive: true });
for (const lang of ['vi', 'en']) {
  const source = join(input, `Margin-C7-${lang}-1440p60.mp4`);
  if (!existsSync(source)) throw new Error(`Missing ${source}`);
  const target = join(output, `film-${lang}.mp4`);
  const result = spawnSync('ffmpeg', [
    '-nostdin', '-v', 'error', '-y', '-i', source, '-vf', 'scale=1920:1080:flags=lanczos',
    '-c:v', 'libx264', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-crf', '23', '-preset', 'slow',
    '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', target,
  ], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Could not encode ${source}`);
  console.log(`film-${lang}.mp4: ${statSync(source).size} bytes to ${statSync(target).size} bytes`);
}
