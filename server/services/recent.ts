import { eq, gte, and } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { schema } from '../db/client.js';
import type { RecentUpdateKind, ShareOptions } from '../../shared/types.js';
import { isDocumentMedia, parseStoredTags } from '../../shared/media.js';
import { RECENT_WINDOW_MS } from '../../shared/recent.js';

export interface RecentActivity {
  at: number;
  kinds: RecentUpdateKind[];
}

const BULK_BUCKET_MS = 10_000;
const BULK_IMPORT_THRESHOLD = 20;
const KIND_ORDER: RecentUpdateKind[] = ['photo', 'doc', 'person', 'info', 'dna'];

function sortKinds(set: Set<RecentUpdateKind>): RecentUpdateKind[] {
  return KIND_ORDER.filter((k) => set.has(k));
}

/**
 * Computes per-person recent activity within the last 30 days.
 * Ignores initial/bulk GEDCOM creation bursts (>20 people created in the same 10s bucket)
 * while highlighting new photos, documents, newly added relatives, edited info, and (admin-only) DNA kits.
 */
export function computeTreeRecentActivity(
  db: Db,
  treeId: string,
  opts: { now?: number; redact?: ShareOptions } = {},
): Map<string, RecentActivity> {
  const now = opts.now ?? Date.now();
  const since = now - RECENT_WINDOW_MS;
  const redact = opts.redact;

  const peopleRows = db
    .select({ id: schema.people.id, createdAt: schema.people.createdAt, updatedAt: schema.people.updatedAt })
    .from(schema.people)
    .where(eq(schema.people.treeId, treeId))
    .all();

  // Detect bulk GEDCOM import creation timestamps so they don't tag the whole tree as "New"
  const bucketCounts = new Map<number, number>();
  for (const p of peopleRows) {
    if (p.createdAt < since) continue;
    const bucket = Math.floor(p.createdAt / BULK_BUCKET_MS);
    bucketCounts.set(bucket, (bucketCounts.get(bucket) ?? 0) + 1);
  }

  const perPerson = new Map<string, { at: number; kinds: Set<RecentUpdateKind> }>();
  const add = (personId: string, kind: RecentUpdateKind, at: number) => {
    let entry = perPerson.get(personId);
    if (!entry) {
      entry = { at, kinds: new Set() };
      perPerson.set(personId, entry);
    }
    entry.kinds.add(kind);
    if (at > entry.at) entry.at = at;
  };

  for (const p of peopleRows) {
    if (p.createdAt >= since) {
      const bucket = Math.floor(p.createdAt / BULK_BUCKET_MS);
      if ((bucketCounts.get(bucket) ?? 0) <= BULK_IMPORT_THRESHOLD) {
        add(p.id, 'person', p.createdAt);
      }
    }
    if (p.updatedAt >= since && p.updatedAt > p.createdAt + 60_000) {
      add(p.id, 'info', p.updatedAt);
    }
  }

  const recentMedia = db
    .select({
      personId: schema.media.personId,
      mimeType: schema.media.mimeType,
      tags: schema.media.tags,
      createdAt: schema.media.createdAt,
    })
    .from(schema.media)
    .where(and(eq(schema.media.treeId, treeId), gte(schema.media.createdAt, since)))
    .all();

  for (const m of recentMedia) {
    const doc = isDocumentMedia(m.mimeType, parseStoredTags(m.tags));
    if (redact) {
      if (doc && redact.hideDocuments) continue;
      if (!doc && redact.hidePhotos) continue;
    }
    add(m.personId, doc ? 'doc' : 'photo', m.createdAt);
  }

  // DNA is strictly admin-only — never reflected on public share links
  if (!redact) {
    const recentDna = db
      .select({ personId: schema.dnaProfiles.personId, updatedAt: schema.dnaProfiles.updatedAt })
      .from(schema.dnaProfiles)
      .where(and(eq(schema.dnaProfiles.treeId, treeId), gte(schema.dnaProfiles.updatedAt, since)))
      .all();
    for (const d of recentDna) add(d.personId, 'dna', d.updatedAt);
  }

  const result = new Map<string, RecentActivity>();
  for (const [id, entry] of perPerson) {
    result.set(id, { at: entry.at, kinds: sortKinds(entry.kinds) });
  }
  return result;
}
