/**
 * Media tagging rules shared by server and client.
 *
 * A media item is a *document* (certificate, record, scan) when it is not an image, or when it carries
 * one of the document tags below. Everything else is a *photo*. Only photos can be a profile picture,
 * and share links hide documents unless the link owner opts in.
 */

/** Tags that mark a scan or record rather than a picture of the person. */
export const DOCUMENT_TAGS = [
  'Birth certificate',
  'Marriage certificate',
  'Death certificate',
  'Baptism record',
  'Burial record',
  'Census',
  'Military record',
  'Immigration',
  'Will & probate',
  'Newspaper clipping',
  'Letter',
  'Other document',
] as const;

/** Suggested tags for pictures. Tags are free text; these only seed the picker. */
export const PHOTO_TAGS = ['Portrait', 'Family', 'Wedding', 'Headstone', 'Home'] as const;

export const MAX_TAGS = 12;
export const MAX_TAG_LENGTH = 40;

const CANONICAL = new Map<string, string>([...DOCUMENT_TAGS, ...PHOTO_TAGS].map((tag) => [tag.toLowerCase(), tag]));
const DOCUMENT_KEYS = new Set<string>(DOCUMENT_TAGS.map((tag) => tag.toLowerCase()));

/** Trim, collapse whitespace, cap length, snap to a known tag's spelling, drop duplicates (case-insensitive) and cap the count. */
export function normalizeTags(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of input) {
    if (typeof raw !== 'string') continue;
    // eslint-disable-next-line no-control-regex
    const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_TAG_LENGTH).trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(CANONICAL.get(key) ?? cleaned);
    if (out.length === MAX_TAGS) break;
  }
  return out;
}

/** Reads the JSON stored in the tags column; anything malformed becomes "no tags". */
export function parseStoredTags(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try { return normalizeTags(JSON.parse(raw)); } catch { return []; }
}

export function isDocumentMedia(mimeType: string, tags: readonly string[]): boolean {
  return !mimeType.startsWith('image/') || tags.some((tag) => DOCUMENT_KEYS.has(tag.toLowerCase()));
}

export function canBePrimary(mimeType: string, tags: readonly string[]): boolean {
  return !isDocumentMedia(mimeType, tags);
}
