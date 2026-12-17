import fs from 'node:fs';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { asc, eq } from 'drizzle-orm';
import type { DnaComparisonDTO, DnaKitSummary, DnaProfileDTO, DnaReport, DnaRsidLookup, DnaVendor, Sex } from '../../shared/types.js';
import { ensureDataDirs, paths } from '../config.js';
import type { Db, DbHandle } from '../db/client.js';
import { schema } from '../db/client.js';
import { newId } from '../util/ids.js';
import { analyzeDnaBuffer, lookupRsidInBuffer } from './analyzer.js';
import { compareDnaBuffers } from './compare.js';

function safeDnaPath(filename: string): string {
  const base = path.resolve(paths.dna());
  const full = path.resolve(base, path.basename(filename));
  if (!full.startsWith(`${base}${path.sep}`)) throw new Error('Invalid DNA file path');
  return full;
}

export async function deleteDnaFiles(filenames: string[]): Promise<void> {
  await Promise.all(
    filenames.filter(Boolean).map(async (name) => {
      try { await fsp.unlink(safeDnaPath(name)); } catch { /* already gone */ }
    }),
  );
}

export function dnaProfileDto(row: typeof schema.dnaProfiles.$inferSelect): DnaProfileDTO {
  return {
    id: row.id,
    treeId: row.treeId,
    personId: row.personId,
    vendor: row.vendor as DnaVendor,
    build: row.build,
    ...(row.originalName ? { originalName: row.originalName } : {}),
    fileSize: row.fileSize,
    totalSnps: row.totalSnps,
    calledSnps: row.calledSnps,
    inferredSex: (row.inferredSex === 'M' || row.inferredSex === 'F' ? row.inferredSex : 'U') as Sex,
    report: JSON.parse(row.reportJson) as DnaReport,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function getPersonDna(db: Db, personId: string): DnaProfileDTO | null {
  const row = db.select().from(schema.dnaProfiles).where(eq(schema.dnaProfiles.personId, personId)).get();
  return row ? dnaProfileDto(row) : null;
}

export function listTreeDnaKits(db: Db, treeId: string): DnaKitSummary[] {
  const rows = db
    .select({
      personId: schema.dnaProfiles.personId,
      vendor: schema.dnaProfiles.vendor,
      totalSnps: schema.dnaProfiles.totalSnps,
      calledSnps: schema.dnaProfiles.calledSnps,
      inferredSex: schema.dnaProfiles.inferredSex,
      updatedAt: schema.dnaProfiles.updatedAt,
      given: schema.people.given,
      surname: schema.people.surname,
      sex: schema.people.sex,
    })
    .from(schema.dnaProfiles)
    .innerJoin(schema.people, eq(schema.dnaProfiles.personId, schema.people.id))
    .where(eq(schema.dnaProfiles.treeId, treeId))
    .orderBy(asc(schema.people.surname), asc(schema.people.given))
    .all();

  return rows.map((r) => ({
    personId: r.personId,
    personName: [r.given, r.surname].filter(Boolean).join(' ') || 'Unnamed person',
    sex: (r.sex === 'M' || r.sex === 'F' ? r.sex : 'U') as Sex,
    vendor: r.vendor as DnaVendor,
    totalSnps: r.totalSnps,
    calledSnps: r.calledSnps,
    inferredSex: (r.inferredSex === 'M' || r.inferredSex === 'F' ? r.inferredSex : 'U') as Sex,
    updatedAt: r.updatedAt,
  }));
}

export async function storePersonDna(
  handle: DbHandle,
  person: { id: string; treeId: string; sex: string },
  rawBuffer: Buffer,
  originalName?: string | null,
): Promise<DnaProfileDTO> {
  ensureDataDirs();
  const recordedSex: Sex = person.sex === 'M' || person.sex === 'F' ? person.sex : 'U';
  const report = analyzeDnaBuffer(rawBuffer, recordedSex);

  const isAlreadyGzip = rawBuffer.length >= 2 && rawBuffer[0] === 0x1f && rawBuffer[1] === 0x8b;
  const compressed = isAlreadyGzip ? rawBuffer : gzipSync(rawBuffer, { level: 6 });

  const id = newId('d');
  const filename = `${id}.txt.gz`;
  const targetPath = safeDnaPath(filename);
  await fsp.writeFile(targetPath, compressed);

  const now = Date.now();
  let previousFilename: string | null = null;
  try {
    handle.sqlite.transaction(() => {
      const existing = handle.db
        .select({ id: schema.dnaProfiles.id, filename: schema.dnaProfiles.filename })
        .from(schema.dnaProfiles)
        .where(eq(schema.dnaProfiles.personId, person.id))
        .get();
      if (existing) {
        previousFilename = existing.filename;
        handle.db.delete(schema.dnaProfiles).where(eq(schema.dnaProfiles.id, existing.id)).run();
      }
      handle.db.insert(schema.dnaProfiles).values({
        id,
        treeId: person.treeId,
        personId: person.id,
        vendor: report.qc.vendor,
        build: report.qc.build,
        originalName: originalName ? path.basename(originalName).slice(0, 255) : null,
        filename,
        fileSize: compressed.length,
        totalSnps: report.qc.totalSnps,
        calledSnps: report.qc.calledSnps,
        inferredSex: report.qc.inferredSex,
        reportJson: JSON.stringify(report),
        createdAt: now,
        updatedAt: now,
      }).run();
    })();
  } catch (err) {
    await deleteDnaFiles([filename]);
    throw err;
  }

  if (previousFilename) await deleteDnaFiles([previousFilename]);
  const saved = handle.db.select().from(schema.dnaProfiles).where(eq(schema.dnaProfiles.id, id)).get()!;
  return dnaProfileDto(saved);
}

export async function deletePersonDna(handle: DbHandle, personId: string): Promise<string | null> {
  const existing = handle.db.select().from(schema.dnaProfiles).where(eq(schema.dnaProfiles.personId, personId)).get();
  if (!existing) return null;
  handle.db.delete(schema.dnaProfiles).where(eq(schema.dnaProfiles.id, existing.id)).run();
  await deleteDnaFiles([existing.filename]);
  return existing.treeId;
}

async function readDnaFile(filename: string): Promise<Buffer> {
  const target = safeDnaPath(filename);
  if (!fs.existsSync(target)) throw new Error('Raw DNA file is missing from storage');
  return fsp.readFile(target);
}

export async function lookupPersonRsid(db: Db, personId: string, rsid: string): Promise<DnaRsidLookup | null> {
  const row = db.select().from(schema.dnaProfiles).where(eq(schema.dnaProfiles.personId, personId)).get();
  if (!row) return null;
  const buf = await readDnaFile(row.filename);
  return lookupRsidInBuffer(buf, rsid);
}

export async function comparePeopleDna(
  db: Db,
  treeId: string,
  personAId: string,
  personBId: string,
): Promise<DnaComparisonDTO | null> {
  const rowA = db.select().from(schema.dnaProfiles).where(eq(schema.dnaProfiles.personId, personAId)).get();
  const rowB = db.select().from(schema.dnaProfiles).where(eq(schema.dnaProfiles.personId, personBId)).get();
  if (!rowA || !rowB || rowA.treeId !== treeId || rowB.treeId !== treeId) return null;
  const [bufA, bufB] = await Promise.all([readDnaFile(rowA.filename), readDnaFile(rowB.filename)]);
  return compareDnaBuffers(personAId, bufA, personBId, bufB);
}
