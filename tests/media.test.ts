import { describe, expect, it } from 'vitest';
import { MAX_TAGS, MAX_TAG_LENGTH, canBePrimary, isDocumentMedia, normalizeTags, parseStoredTags } from '../shared/media';

describe('media tags', () => {
  it('snaps known tags to their canonical spelling and drops blanks and case-insensitive duplicates', () => {
    expect(normalizeTags(['  birth   CERTIFICATE ', 'Birth certificate', '', '   ', 'my own', 'My Own', 5, null])).toEqual(['Birth certificate', 'my own']);
  });

  it('caps tag length and count, and treats non-arrays as no tags', () => {
    expect(normalizeTags(['x'.repeat(200)])[0]).toHaveLength(MAX_TAG_LENGTH);
    expect(normalizeTags(Array.from({ length: 40 }, (_, i) => `t${i}`))).toHaveLength(MAX_TAGS);
    expect(normalizeTags('Census')).toEqual([]);
    expect(normalizeTags(['a\u0000b\nc'])).toEqual(['a b c']);
  });

  it('survives corrupt stored tags', () => {
    expect(parseStoredTags('not json')).toEqual([]);
    expect(parseStoredTags('{"a":1}')).toEqual([]);
    expect(parseStoredTags(null)).toEqual([]);
    expect(parseStoredTags('["Census"," Portrait "]')).toEqual(['Census', 'Portrait']);
  });

  it('treats PDFs and certificate-tagged images as documents, and only plain photos as eligible avatars', () => {
    expect(isDocumentMedia('application/pdf', [])).toBe(true);
    expect(isDocumentMedia('image/webp', ['census'])).toBe(true);
    expect(isDocumentMedia('image/webp', ['Portrait', 'holiday'])).toBe(false);
    expect(canBePrimary('image/webp', [])).toBe(true);
    expect(canBePrimary('image/webp', ['Will & probate'])).toBe(false);
    expect(canBePrimary('application/pdf', [])).toBe(false);
  });
});
