import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { and, eq, max } from 'drizzle-orm';
import type { DbHandle } from '../db/client.js';
import { schema } from '../db/client.js';
import { paths } from '../config.js';
import { newId } from '../util/ids.js';
import type { MediaDTO } from '../../shared/types.js';

const MAX_PIXELS = 100_000_000;
const ACCEPTED_FORMATS: Record<string, true> = { jpeg: true, png: true, webp: true, gif: true, avif: true, heif: true };

export class InvalidImageError extends Error {}

async function normalizeImage(input: Buffer) {
  try {
    const full = await sharp(input, { limitInputPixels: MAX_PIXELS, animated: false })
      .rotate().resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
    const thumb = await sharp(input, { limitInputPixels: MAX_PIXELS, animated: false })
      .rotate().resize(480, 480, { fit: 'cover', position: 'centre' }).webp({ quality: 78 }).toBuffer();
    return { full, thumb };
  } catch {
    throw new InvalidImageError('The uploaded file is not a supported image.');
  }
}

export interface StoredMedia {
  media: MediaDTO;
  filename: string;
  thumbFilename: string;
}

export async function storeImage(handle: DbHandle, personId: string, treeId: string, input: Buffer, caption?: string | null): Promise<StoredMedia> {
  let metadata: sharp.Metadata;
  try {
    metadata = await sharp(input, { limitInputPixels: MAX_PIXELS, animated: false }).metadata();
  } catch {
    throw new InvalidImageError('The uploaded file is not a supported image.');
  }
  if (!metadata.format || !ACCEPTED_FORMATS[metadata.format] || !metadata.width || !metadata.height || metadata.width * metadata.height > MAX_PIXELS) {
    throw new InvalidImageError('The uploaded file is not a supported image.');
  }
  const id = newId('m');
    const filename = `${id}.webp`;
    const thumbFilename = `${id}_t.webp`;
    const { full, thumb } = await normalizeImage(input);
    await fs.mkdir(paths.uploads(), { recursive: true });
    const fullPath = path.join(paths.uploads(), filename);
    const thumbPath = path.join(paths.uploads(), thumbFilename);
    try {
      await Promise.all([fs.writeFile(fullPath, full.data, { flag: 'wx' }), fs.writeFile(thumbPath, thumb, { flag: 'wx' })]);
      const orderRow = handle.db.select({ value: max(schema.media.sortOrder) }).from(schema.media)
        .where(eq(schema.media.personId, personId)).get();
      const sortOrder = (orderRow?.value ?? -1) + 1;
      const hasPrimary = Boolean(handle.db.select({ id: schema.media.id }).from(schema.media)
        .where(and(eq(schema.media.personId, personId), eq(schema.media.isPrimary, 1))).get());
      const now = Date.now();
      const isPrimary = !hasPrimary;
      handle.db.insert(schema.media).values({
        id, treeId, personId, filename, thumbFilename, mimeType: 'image/webp',
        width: full.info.width, height: full.info.height, size: full.data.length,
        caption: caption ?? null, date: null, isPrimary: isPrimary ? 1 : 0,
        sortOrder, createdAt: now,
      }).run();
      return {
        filename,
        thumbFilename,
        media: {
          id, personId, mimeType: 'image/webp', width: full.info.width, height: full.info.height,
          size: full.data.length, ...(caption ? { caption } : {}), isPrimary, sortOrder,
        },
      };
    } catch (error) {
      await Promise.allSettled([fs.unlink(path.join(paths.uploads(), filename)), fs.unlink(path.join(paths.uploads(), thumbFilename))]);
      throw error;
    }
}

export function mediaDto(item: typeof schema.media.$inferSelect): MediaDTO {
  return {
    id: item.id,
    personId: item.personId,
    mimeType: item.mimeType,
    ...(item.width !== null ? { width: item.width } : {}),
    ...(item.height !== null ? { height: item.height } : {}),
    ...(item.size !== null ? { size: item.size } : {}),
    ...(item.caption ? { caption: item.caption } : {}),
    ...(item.date ? { date: item.date } : {}),
    isPrimary: Boolean(item.isPrimary),
    sortOrder: item.sortOrder,
  };
}

export async function deleteMediaFiles(filenames: string[]): Promise<void> {
  await Promise.allSettled(filenames.filter((filename) => filename.endsWith('.webp') && /^[a-z0-9_]+$/.test(filename.slice(0, -5)))
    .map((filename) => fs.unlink(path.join(paths.uploads(), filename))));
}

export async function readMediaFile(filename: string): Promise<Buffer> {
  if (!/^[a-z0-9_]+(?:_t)?\.webp$/.test(filename)) throw new Error('Invalid media filename');
  return fs.readFile(path.join(paths.uploads(), filename));
}
