import { copyFile } from 'node:fs/promises';

export class Download {
  constructor (params) {
    this.params = params;
    this.done = new Promise((resolve) => {
      this.finish = resolve;
    });
  }

  suggestedFilename () {
    return this.params.suggestedFilename;
  }

  url () {
    return this.params.url;
  }

  async path () {
    const end = await this.done;
    if (end.status !== 'complete') {
      throw new Error(`download ${end.status}`);
    }

    return end.filepath;
  }

  async saveAs (target) {
    await copyFile(await this.path(), target);
  }

  async failure () {
    const end = await this.done;

    return end.status === 'complete' ? null : end.status;
  }
}
