import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';

/**
 * Turn screencast frames into a 30 fps clip, cutting the wait for the first word down to `thinkingKept` seconds and slowing the answer's arrival by `revealStretch`.
 * @param {Array<{ data: string, time: number }>} frames - Base64 PNG frames with their paint time in epoch seconds.
 * @param {{ send: number, first: number, done: number, scroll: number, end: number }} marks - Epoch seconds of each step.
 * @param {{ dir: string, out: string, thinkingKept: number, revealStretch: number, maxReveal: number }} options - The slowed arrival never runs past `maxReveal` seconds.
 * @returns {Promise<{ duration: number, first: number, done: number, scroll: number, end: number }>} the clip's length and each step in clip seconds
 */
export async function encodeClip (frames, marks, { dir, out, thinkingKept, revealStretch, maxReveal }) {
  const lead = 0.6;
  const cutStart = marks.send + lead + thinkingKept / 2;
  const cutEnd = Math.max(cutStart, marks.first - thinkingKept / 2);
  const removed = cutEnd - cutStart;
  const revealStart = marks.first - 0.1;
  const revealEnd = Math.min(marks.scroll, marks.done + 0.4);
  const stretch = Math.max(1, Math.min(revealStretch, maxReveal / (revealEnd - revealStart)));
  const clipTime = (time) => {
    if (time <= cutStart) {
      return time - marks.send;
    }
    const shifted = Math.max(cutStart, time) - marks.send - removed;
    const revealFrom = revealStart - marks.send - removed;
    const revealed = Math.min(Math.max(0, time - revealStart), revealEnd - revealStart);

    return time <= revealStart ? shifted : revealFrom + revealed * stretch + Math.max(0, time - revealEnd);
  };
  const kept = frames
    .filter((frame) => frame.time <= cutStart || frame.time >= cutEnd)
    .map((frame) => ({ ...frame, at: clipTime(frame.time) }))
    .filter((frame) => frame.at >= 0);
  const duration = clipTime(marks.end);
  const lines = [];
  for (const [index, frame] of kept.entries()) {
    const name = `${String(index).padStart(5, '0')}.png`;
    await writeFile(`${dir}/${name}`, Buffer.from(frame.data, 'base64'));
    const next = kept[index + 1]?.at ?? duration;
    lines.push(`file '${name}'`, `duration ${Math.max(0.001, next - frame.at).toFixed(4)}`);
  }
  lines.push(`file '${String(kept.length - 1).padStart(5, '0')}.png'`);
  await writeFile(`${dir}/list.txt`, `${lines.join('\n')}\n`);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', `${dir}/list.txt`, '-vf', 'fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-preset', 'slow', '-crf', '12', '-g', '1', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out], { stdio: 'inherit' });

  return { duration, first: clipTime(marks.first), done: clipTime(marks.done), scroll: clipTime(marks.scroll), end: duration };
}
