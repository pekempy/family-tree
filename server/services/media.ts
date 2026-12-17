import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { asc, eq, max } from 'drizzle-orm';
import type { DbHandle } from '../db/client.js';
import { schema } from '../db/client.js';
import { paths } from '../config.js';
import { newId } from '../util/ids.js';
import type { MediaDTO } from '../../shared/types.js';
import { canBePrimary, parseStoredTags } from '../../shared/media.js';

const MAX_PIXELS = 100_000_000;
const ACCEPTED_FORMATS: Record<string, true> = { jpeg: true, png: true, webp: true, gif: true, avif: true, heif: true };
const STORED_NAME = /^[a-z0-9_]+(?:_t)?\.(?:webp|pdf)$/;

export type MediaRow = typeof schema.media.$inferSelect;

/** The upload is neither a decodable image nor a PDF. */
export class InvalidMediaError extends Error {}

async function normalizeImage(input: Buffer) {
  try {
    const full = await sharp(input, { limitInputPixels: MAX_PIXELS, animated: false })
      .rotate().resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
    const thumb = await sharp(input, { limitInputPixels: MAX_PIXELS, animated: false })
      .rotate().resize(480, 480, { fit: 'cover', position: 'centre' }).webp({ quality: 78 }).toBuffer();
    return { full, thumb };
  } catch {
    throw new InvalidMediaError('The uploaded file is not a supported image or PDF.');
  }
}

const isPdf = (input: Buffer) => input.length > 8 && input.subarray(0, 5).toString('latin1') === '%PDF-';

interface PreparedFile {
  filename: string;
  /** Empty for documents: they have no generated preview. */
  thumbFilename: string;
  data: Buffer;
  thumb: Buffer | null;
  mimeType: string;
  width: number | null;
  height: number | null;
}

async function prepare(id: string, input: Buffer): Promise<PreparedFile> {
  if (isPdf(input)) {
    return { filename: `${id}.pdf`, thumbFilename: '', data: input, thumb: null, mimeType: 'application/pdf', width: null, height: null };
  }
  let metadata: sharp.Metadata;
  try {
    metadata = await sharp(input, { limitInputPixels: MAX_PIXELS, animated: false }).metadata();
  } catch {
    throw new InvalidMediaError('The uploaded file is not a supported image or PDF.');
  }
  if (!metadata.format || !ACCEPTED_FORMATS[metadata.format] || !metadata.width || !metadata.height || metadata.width * metadata.height > MAX_PIXELS) {
    throw new InvalidMediaError('The uploaded file is not a supported image or PDF.');
  }
  const { full, thumb } = await normalizeImage(input);
  return {
    filename: `${id}.webp`, thumbFilename: `${id}_t.webp`, data: full.data, thumb,
    mimeType: 'image/webp', width: full.info.width, height: full.info.height,
  };
}

export interface StoredMedia {
  media: MediaDTO;
  filename: string;
  thumbFilename: string;
}

export interface UploadMeta {
  caption?: string | null;
  tags?: string[];
  /** Name the file had on the uploader's machine. */
  fileName?: string | null;
}

/** Stores an image (re-encoded to WebP with a thumbnail) or a PDF (kept byte for byte) for a person. */
export async function storeMedia(handle: DbHandle, personId: string, treeId: string, input: Buffer, meta: UploadMeta = {}): Promise<StoredMedia> {
  const id = newId('m');
  const file = await prepare(id, input);
  const tags = meta.tags ?? [];
  await fs.mkdir(paths.uploads(), { recursive: true });
  const written: string[] = [];
  try {
    await fs.writeFile(path.join(paths.uploads(), file.filename), file.data, { flag: 'wx' });
    written.push(file.filename);
    if (file.thumb) {
      await fs.writeFile(path.join(paths.uploads(), file.thumbFilename), file.thumb, { flag: 'wx' });
      written.push(file.thumbFilename);
    }
    const orderRow = handle.db.select({ value: max(schema.media.sortOrder) }).from(schema.media).where(eq(schema.media.personId, personId)).get();
    handle.db.insert(schema.media).values({
      id, treeId, personId, filename: file.filename, thumbFilename: file.thumbFilename, mimeType: file.mimeType,
      width: file.width, height: file.height, size: file.data.length,
      caption: meta.caption ?? null, date: null, tags: JSON.stringify(tags), originalName: meta.fileName?.slice(0, 255) || null,
      isPrimary: 0, sortOrder: (orderRow?.value ?? -1) + 1, createdAt: Date.now(),
    }).run();
    ensurePrimary(handle, personId);
    const row = handle.db.select().from(schema.media).where(eq(schema.media.id, id)).get()!;
    return { filename: file.filename, thumbFilename: file.thumbFilename, media: mediaDto(row) };
  } catch (error) {
    await Promise.allSettled(written.map((name) => fs.unlink(path.join(paths.uploads(), name))));
    throw error;
  }
}

/**
 * Keeps exactly one profile photo per person, and never a document: keeps the current one if it is still a photo,
 * otherwise promotes the first photo by sort order. No photos means no profile photo.
 */
export function ensurePrimary(handle: DbHandle, personId: string): void {
  const rows = handle.db.select().from(schema.media).where(eq(schema.media.personId, personId)).orderBy(asc(schema.media.sortOrder)).all();
  const eligible = (row: MediaRow) => canBePrimary(row.mimeType, parseStoredTags(row.tags));
  const wanted = rows.find((row) => row.isPrimary === 1 && eligible(row)) ?? rows.find(eligible);
  for (const row of rows) {
    const should = row === wanted ? 1 : 0;
    if (row.isPrimary !== should) handle.db.update(schema.media).set({ isPrimary: should }).where(eq(schema.media.id, row.id)).run();
  }
}

export function mediaDto(item: MediaRow): MediaDTO {
  return {
    id: item.id,
    personId: item.personId,
    mimeType: item.mimeType,
    ...(item.width !== null ? { width: item.width } : {}),
    ...(item.height !== null ? { height: item.height } : {}),
    ...(item.size !== null ? { size: item.size } : {}),
    ...(item.caption ? { caption: item.caption } : {}),
    ...(item.date ? { date: item.date } : {}),
    tags: parseStoredTags(item.tags),
    ...(item.originalName ? { fileName: item.originalName } : {}),
    isPrimary: Boolean(item.isPrimary),
    sortOrder: item.sortOrder,
    createdAt: item.createdAt,
  };
}

export interface MediaFileInfo {
  filename: string;
  contentType: string;
  /** Set for documents so a saved copy keeps its original name. */
  contentDisposition?: string;
}

/** Which stored file answers a thumb/full request, or null when there is none (documents have no thumb). */
export function mediaFileFor(item: MediaRow, variant: 'thumb' | 'full'): MediaFileInfo | null {
  if (variant === 'thumb') return item.thumbFilename ? { filename: item.thumbFilename, contentType: 'image/webp' } : null;
  if (item.mimeType.startsWith('image/')) return { filename: item.filename, contentType: item.mimeType };
  const safe = (item.originalName ?? 'document.pdf').replace(/[^A-Za-z0-9._ -]/g, '_').slice(0, 120) || 'document.pdf';
  return { filename: item.filename, contentType: item.mimeType, contentDisposition: `inline; filename="${safe}"` };
}

export async function deleteMediaFiles(filenames: string[]): Promise<void> {
  await Promise.allSettled(filenames.filter((filename) => STORED_NAME.test(filename))
    .map((filename) => fs.unlink(path.join(paths.uploads(), filename))));
}

export async function readMediaFile(filename: string): Promise<Buffer> {
  if (!STORED_NAME.test(filename)) throw new Error('Invalid media filename');
  return fs.readFile(path.join(paths.uploads(), filename));
}
