import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { WORK_DIR } from './cli.mjs';

const written = new Set();

/**
 * Remove the images this run wrote, and no other file.
 */
export function removeRunImages () {
  for (const path of written) {
    rmSync(path, { force: true });
  }
  written.clear();
}

/**
 * Write the images of a run where its CLI can read them, until the run ends in any way the host can notice.
 * @param {Array<{ mediaType: string, data: string }>} images
 * @returns {Array<string>} the path of each image
 */
export function writeRunImages (images) {
  if (images.length > 0 && process.listenerCount('exit', removeRunImages) === 0) {
    process.on('exit', removeRunImages);
    process.once('SIGTERM', () => process.exit(143));
  }

  return images.map((image, index) => {
    const path = join(WORK_DIR, `image-${process.pid}-${index}.${image.mediaType.split('/')[1]}`);
    written.add(path);
    writeFileSync(path, Buffer.from(image.data, 'base64'));

    return path;
  });
}
