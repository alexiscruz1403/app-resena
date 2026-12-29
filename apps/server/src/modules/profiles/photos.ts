import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { AppError } from '../../lib/app-error.js';

const SIDE = 512;
const MAX_PIXELS = 50_000_000;
const FORMATS = ['jpeg', 'png', 'webp'];
const NAME = /^[0-9a-f-]{36}$/;

// The container has little memory, and photos change rarely.
sharp.cache(false);
sharp.concurrency(1);

const invalid = () =>
  new AppError(400, 'invalid_photo', 'Ese archivo no sirve. Elegí una imagen JPG, PNG o WebP.', {
    field: 'photo',
  });

export class Photos {
  readonly #folder: string;

  constructor(filesDir: string) {
    this.#folder = join(filesDir, 'photos');
  }

  /** A new image, square and without metadata, which could say where it was taken. */
  async save(original: Buffer): Promise<string> {
    let photo: Buffer;
    try {
      const image = sharp(original, { limitInputPixels: MAX_PIXELS });
      if (!FORMATS.includes((await image.metadata()).format ?? '')) throw invalid();
      photo = await image
        .autoOrient()
        .resize(SIDE, SIDE, { fit: 'cover' })
        .webp({ quality: 82 })
        .toBuffer();
    } catch {
      throw invalid();
    }
    const name = randomUUID();
    await mkdir(this.#folder, { recursive: true });
    // With another name first: nobody reads it half written.
    const temporary = `${this.#path(name)}.tmp`;
    await writeFile(temporary, photo);
    await rename(temporary, this.#path(name));
    return name;
  }

  async read(name: string): Promise<Buffer | null> {
    if (!NAME.test(name)) return null;
    try {
      return await readFile(this.#path(name));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  /** Not every app that previews a link reads WebP. */
  async readJpeg(name: string): Promise<Buffer | null> {
    const photo = await this.read(name);
    return photo && sharp(photo).jpeg({ quality: 82 }).toBuffer();
  }

  async remove(name: string): Promise<void> {
    if (NAME.test(name)) await rm(this.#path(name), { force: true });
  }

  #path(name: string): string {
    return join(this.#folder, `${name}.webp`);
  }
}
