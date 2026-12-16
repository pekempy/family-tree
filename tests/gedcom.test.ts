import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { performance } from 'node:perf_hooks';
import type { DbHandle } from '../server/db/client.js';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-tree-gedcom-'));
process.env.DATA_DIR = dataDir;

// Dynamic imports are required so DATA_DIR is set before server/config.ts evaluates.
const [{ openDatabase }, { importGedcom, exportGedcom, decodeGedcom, parseGedcom }, { schema }, { eq }] = await Promise.all([
  import('../server/db/client.js'),
  import('../server/gedcom/index.js'),
  import('../server/db/client.js'),
  import('drizzle-orm'),
]);
const { listBackups } = await import('../server/services/backup.js');

const fixture = (name: string): Buffer => fs.readFileSync(path.join(process.cwd(), 'tests', 'fixtures', name));
const seedPath = path.join(process.cwd(), 'data', 'seed', 'Sample Family Tree.ged');
const handles: DbHandle[] = [];

function openTestDb(): DbHandle {
  const handle = openDatabase(':memory:');
  handles.push(handle);
  return handle;
}

function closeHandles(): void {
  for (const handle of handles.splice(0)) handle.sqlite.close();
}

function walkTags(records: Array<{ tag: string; children?: Array<{ tag: string; children?: unknown[] }> }>): Set<string> {
  const tags = new Set<string>();
  const visit = (node: { tag: string; children?: Array<{ tag: string; children?: unknown[] }> }): void => {
    tags.add(node.tag);
    for (const child of node.children ?? []) visit(child as { tag: string; children?: Array<{ tag: string; children?: unknown[] }> });
  };
  for (const record of records) visit(record);
  return tags;
}

function snapshot(handle: DbHandle, treeId: string): unknown {
  const people = handle.db.select().from(schema.people).where(eq(schema.people.treeId, treeId)).all();
  const families = handle.db.select().from(schema.families).where(eq(schema.families.treeId, treeId)).all();
  const children = handle.db.select().from(schema.familyChildren)
    .innerJoin(schema.families, eq(schema.familyChildren.familyId, schema.families.id))
    .where(eq(schema.families.treeId, treeId)).all().map(({ family_children: child }) => child);
  const events = handle.db.select().from(schema.events).where(eq(schema.events.treeId, treeId)).all();
  const sources = handle.db.select().from(schema.sources).where(eq(schema.sources.treeId, treeId)).all();
  const citations = handle.db.select().from(schema.citations).where(eq(schema.citations.treeId, treeId)).all();
  const personXref = new Map<string, string>();
  const familyXref = new Map<string, string>();
  const sourceXref = new Map<string, string>();
  for (const person of people) personXref.set(person.id, person.xref ?? '');
  for (const family of families) familyXref.set(family.id, family.xref ?? '');
  for (const source of sources) sourceXref.set(source.id, source.xref ?? '');
  const personSnapshot = people.map((person) => [
    person.xref, person.given, person.surname, person.sex, person.birthDate, person.birthPlace,
    person.deathDate, person.deathPlace, person.burialDate, person.burialPlace,
  ]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  const familySnapshot = families.map((family) => [
    family.xref,
    family.husbandId ? personXref.get(family.husbandId) : null,
    family.wifeId ? personXref.get(family.wifeId) : null,
    family.marriageDate, family.marriagePlace, family.divorceDate, family.divorcePlace,
    children.filter((child) => child.familyId === family.id)
      .sort((a, b) => a.sortOrder - b.sortOrder).map((child) => [personXref.get(child.personId), child.relation]),
  ]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  const eventSnapshot = events.map((event) => [
    event.personId ? personXref.get(event.personId) : familyXref.get(event.familyId ?? ''),
    event.type, event.subtype, event.value, event.date, event.place, event.note,
  ]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const citationSnapshot = citations.map((citation) => [
    sourceXref.get(citation.sourceId), citation.ownerType,
    citation.ownerType === 'person' ? personXref.get(citation.ownerId)
      : citation.ownerType === 'family' ? familyXref.get(citation.ownerId)
        : events.find((event) => event.id === citation.ownerId)?.type,
    citation.context, citation.page,
  ]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return { people: personSnapshot, families: familySnapshot, events: eventSnapshot, citations: citationSnapshot };
}

beforeEach(() => {
  fs.mkdirSync(path.join(dataDir, 'backups'), { recursive: true });
  for (const name of fs.readdirSync(path.join(dataDir, 'backups'))) fs.rmSync(path.join(dataDir, 'backups', name));
});
afterEach(closeHandles);

describe('GEDCOM import, export and backup', () => {
  it('imports the seed tree and preserves its family, vital, and custom-tag data', () => {
    const handle = openTestDb();
    const data = fs.readFileSync(seedPath);
    const result = importGedcom(handle, { data, mode: 'new', sourceFile: seedPath });
    const people = handle.db.select().from(schema.people).where(eq(schema.people.treeId, result.treeId)).all();
    const families = handle.db.select().from(schema.families).where(eq(schema.families.treeId, result.treeId)).all();
    const sources = handle.db.select().from(schema.sources).where(eq(schema.sources.treeId, result.treeId)).all();
    const oliver = people.find((person) => person.xref === 'I49');
    const family = families.find((entry) => entry.xref === 'F16');
    const allTags = walkTags(parseGedcom(decodeGedcom(data)).records);
    const extraText = [
      ...people.map((person) => person.extra),
      ...families.map((entry) => entry.extra),
      ...handle.db.select().from(schema.events).where(eq(schema.events.treeId, result.treeId)).all().map((entry) => entry.extra),
      ...handle.db.select().from(schema.sources).where(eq(schema.sources.treeId, result.treeId)).all().map((entry) => entry.extra),
      ...handle.db.select().from(schema.citations).where(eq(schema.citations.treeId, result.treeId)).all().map((entry) => entry.extra),
      ...handle.db.select().from(schema.trees).where(eq(schema.trees.id, result.treeId)).all().map((entry) => entry.rawRecords),
    ].join('\n');

    expect(people).toHaveLength(59);
    expect(families).toHaveLength(21);
    expect(sources).toHaveLength(4);
    expect(oliver).toMatchObject({ given: 'Oliver', surname: 'Hartley', sex: 'M', birthDate: '14 DEC 1992', birthYear: 1992 });
    expect(family).toBeDefined();
    expect(people.find((person) => person.id === family?.husbandId)?.xref).toBe('I31');
    expect(people.find((person) => person.id === family?.wifeId)?.xref).toBe('I32');
    expect(handle.db.select().from(schema.familyChildren).where(eq(schema.familyChildren.familyId, family!.id)).all()).toHaveLength(3);
    expect(family).toMatchObject({ marriageDate: '1988', marriagePlace: 'Leeds, West Yorkshire, England' });
    expect(allTags.has('_APID')).toBe(true);
    expect(allTags.has('_OID')).toBe(true);
    expect(extraText).toContain('_APID');
    expect(extraText).toContain('_OID');
    expect(result.warnings.filter((warning) => /crash/i.test(warning))).toEqual([]);
  });

  it('round-trips the seed semantics and retains every original tag', () => {
    const original = openTestDb();
    const roundTripped = openTestDb();
    const source = fs.readFileSync(seedPath);
    const initial = importGedcom(original, { data: source, mode: 'new', sourceFile: seedPath });
    const exported = exportGedcom(original.db, initial.treeId);
    const reparsed = parseGedcom(exported);
    const imported = importGedcom(roundTripped, { data: exported, mode: 'new', name: 'round trip' });
    const originalTags = walkTags(parseGedcom(decodeGedcom(source)).records);
    const exportedTags = walkTags(reparsed.records);

    expect(snapshot(roundTripped, imported.treeId)).toEqual(snapshot(original, initial.treeId));
    expect([...originalTags].filter((tag) => !exportedTags.has(tag))).toEqual([]);
    expect(reparsed.warnings.filter((warning) => /malformed|orphan/i.test(warning))).toEqual([]);
    expect(exported.split('\n').filter(Boolean).every((line) => line.length <= 255)).toBe(true);
  });

  it('merges by xref and unique name/year while retaining local names and media', () => {
    const handle = openTestDb();
    const base = importGedcom(handle, { data: fixture('merge-initial.ged'), mode: 'new', name: 'Merge fixture' });
    const localPerson = handle.db.select().from(schema.people)
      .where(eq(schema.people.xref, 'I1')).get()!;
    handle.db.update(schema.people).set({ given: 'Local', surname: 'Edited' }).where(eq(schema.people.id, localPerson.id)).run();
    const adaId = 'p_local_ada';
    handle.db.insert(schema.people).values({
      id: adaId, treeId: base.treeId, xref: 'I-ADA', given: 'Ada', surname: 'Jones', sex: 'F',
      birthDate: '1970', birthYear: 1970, deceased: 0, extra: '[]', createdAt: Date.now(), updatedAt: Date.now(),
    }).run();
    handle.db.insert(schema.media).values({
      id: 'm_test_photo', treeId: base.treeId, personId: localPerson.id, filename: 'photo.jpg', thumbFilename: 'thumb.jpg',
      mimeType: 'image/jpeg', width: 10, height: 10, size: 12, caption: 'Portrait', date: null,
      isPrimary: 1, sortOrder: 0, createdAt: Date.now(),
    }).run();

    const result = importGedcom(handle, { data: fixture('merge-update.ged'), mode: 'merge', treeId: base.treeId });
    const person = handle.db.select().from(schema.people).where(eq(schema.people.id, localPerson.id)).get()!;
    const ada = handle.db.select().from(schema.people).where(eq(schema.people.id, adaId)).get()!;
    const media = handle.db.select().from(schema.media).where(eq(schema.media.id, 'm_test_photo')).get();

    expect(result).toMatchObject({ peopleAdded: 1, peopleUpdated: 1, peopleUnchanged: 2, familiesAdded: 1, sourcesAdded: 1 });
    expect(person).toMatchObject({ given: 'Local', surname: 'Edited', birthPlace: 'Updated Place' });
    expect(ada).toMatchObject({ given: 'Ada', surname: 'Jones', birthYear: 1970 });
    expect(media?.personId).toBe(localPerson.id);
  });

  it('backs up before overwrite and reattaches media to the same xref', () => {
    const handle = openTestDb();
    const initial = importGedcom(handle, { data: fixture('merge-initial.ged'), mode: 'new', name: 'Overwrite fixture' });
    const person = handle.db.select().from(schema.people).where(eq(schema.people.xref, 'I1')).get()!;
    handle.db.insert(schema.media).values({
      id: 'm_overwrite_photo', treeId: initial.treeId, personId: person.id, filename: 'keep.jpg', thumbFilename: 'keep-small.jpg',
      mimeType: 'image/jpeg', width: 20, height: 20, size: 30, caption: 'Keep', date: null,
      tags: '["Birth certificate"]', originalName: 'cert.jpg',
      isPrimary: 1, sortOrder: 0, createdAt: Date.now(),
    }).run();
    const replacement = '0 HEAD\n1 GEDC\n2 VERS 5.5.1\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME New /North/\n2 GIVN New\n2 SURN North\n1 SEX F\n0 TRLR\n';
    const result = importGedcom(handle, { data: replacement, mode: 'overwrite', treeId: initial.treeId });
    const media = handle.db.select().from(schema.media).where(eq(schema.media.id, 'm_overwrite_photo')).get();

    expect(result).toMatchObject({ peopleAdded: 1, peopleRemoved: 1, backup: expect.any(String) });
    expect(media?.personId).toBe(handle.db.select().from(schema.people).where(eq(schema.people.xref, 'I1')).get()?.id);
    expect(media).toMatchObject({ tags: '["Birth certificate"]', originalName: 'cert.jpg' });
    expect(listBackups('Overwrite fixture').map((backup) => backup.kind).sort()).toEqual(['gedcom', 'sqlite']);
    expect(fs.existsSync(path.join(dataDir, 'backups', result.backup!))).toBe(true);
  });

  it('decodes BOM and UTF-16 inputs and folds legacy line endings and continuations', () => {
    const text = '0 HEAD\r1 CHAR UTF-8\r0 @I1@ INDI\r1 NOTE A long\r2 CONC er\r2 CONT second line\r0 TRLR';
    const utf8Bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)]);
    const utf16le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
    const leBody = Buffer.from(text, 'utf16le');
    const beBody = Buffer.alloc(leBody.length);
    for (let i = 0; i < leBody.length; i += 2) {
      beBody[i] = leBody[i + 1];
      beBody[i + 1] = leBody[i];
    }
    const utf16be = Buffer.concat([Buffer.from([0xfe, 0xff]), beBody]);

    expect(decodeGedcom(utf8Bom)).toContain('0 HEAD');
    expect(decodeGedcom(utf16le)).toContain('0 HEAD');
    expect(decodeGedcom(utf16be)).toContain('0 HEAD');
    expect(decodeGedcom(Buffer.from('0 HEAD\n1 CHAR ANSI\n0 @I1@ INDI\n1 NAME Jos\xe9 /Smith/\n0 TRLR', 'binary'))).toContain('José');
    const doc = parseGedcom(text);
    const person = doc.records.find((record) => record.tag === 'INDI');
    expect(person?.children?.find((node) => node.tag === 'NOTE')?.value).toBe('A longer\nsecond line');
    expect(doc.warnings).toEqual([]);
  });

  it('accepts GEDCOM 7 structures, ignores @VOID@ pointers, and splits long exported values', () => {
    const handle = openTestDb();
    const text = [
      '0 HEAD', '1 GEDC', '2 VERS 7.0', '1 SCHMA', '2 TAG _CUSTOM _CUSTOM', '1 CHAR UTF-8',
      '0 @N1@ SNOTE shared text', '0 @I1@ INDI', '1 NAME Ava /Long/', '1 FAMC @VOID@',
      `1 NOTE ${'x'.repeat(650)}`, '1 EXID external', '0 TRLR',
    ].join('\n');
    const result = importGedcom(handle, { data: text, mode: 'new' });
    const exported = exportGedcom(handle.db, result.treeId);
    const person = handle.db.select().from(schema.people).where(eq(schema.people.xref, 'I1')).get()!;

    expect(person.notes).toBe('x'.repeat(650));
    expect(result.warnings).toEqual([]);
    expect(exported.split('\n').filter(Boolean).every((line) => line.length <= 255)).toBe(true);
    expect(parseGedcom(exported).records.some((record) => record.tag === 'INDI')).toBe(true);
  });

  it('imports 12,000 people in one transaction within the performance budget', () => {
    const handle = openTestDb();
    const records = Array.from({ length: 12_000 }, (_, index) => `0 @I${index + 1}@ INDI\n1 NAME Person${index + 1} /Example/\n1 SEX U`).join('\n');
    const data = `0 HEAD\n1 GEDC\n2 VERS 5.5.1\n1 CHAR UTF-8\n${records}\n0 TRLR\n`;
    const started = performance.now();
    const result = importGedcom(handle, { data, mode: 'new' });
    const elapsed = performance.now() - started;

    expect(handle.db.select().from(schema.people).where(eq(schema.people.treeId, result.treeId)).all()).toHaveLength(12_000);
    expect(elapsed).toBeLessThan(5_000);
  }, 10_000);
});
