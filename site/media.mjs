import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';

const input = resolve(process.argv[2] || 'tests/e2e/out/design-review/live/ardia/real/final/media');
const output = join(import.meta.dirname, '.media');
const clips = readdirSync(input).filter(name => name.endsWith('.mp4'));
if (clips.length !== 24) throw new Error(`Expected 24 recordings in ${input}, found ${clips.length}`);
mkdirSync(output, { recursive: true });
let before = 0;
let after = 0;
for (const clip of clips) {
  const source = join(input, clip);
  const target = join(output, clip);
  const audio = clip.startsWith('tour-') ? ['-c:a', 'aac', '-b:a', '128k'] : ['-an'];
  const result = spawnSync('ffmpeg', [
    '-nostdin', '-v', 'error', '-y', '-i', source, '-vf', 'scale=1280:-2:out_range=tv',
    '-c:v', 'libx264', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-crf', '26',
    '-movflags', '+faststart', ...audio, target,
  ], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Could not encode ${clip}`);
  before += statSync(source).size;
  after += statSync(target).size;
}
console.log(`${clips.length} clips: ${before} bytes to ${after} bytes`);
