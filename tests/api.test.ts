import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { DbHandle } from '../server/db/client.js';
import type { FastifyInstance } from 'fastify';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';

const dataDir = mkdtempSync(path.join(tmpdir(), 'family-tree-api-'));
process.env.DATA_DIR = dataDir;

const [{ buildApp }, { openDatabase }, schema, { newId }, sharpModule] = await Promise.all([
  import('../server/app.js'),
  import('../server/db/client.js'),
  import('../server/db/schema.js'),
  import('../server/util/ids.js'),
  import('sharp'),
]);
const sharp = sharpModule.default;

let handle: DbHandle;
let app: FastifyInstance;
let treeId: string;

function insertTree(name = 'Test Tree'): string {
  const id = newId('t');
  const now = Date.now();
  handle.db.insert(schema.trees).values({ id, name, description: null, sourceFile: null, header: '[]', rawRecords: '[]', createdAt: now, updatedAt: now }).run();
  return id;
}

function insertPerson(values: Partial<typeof schema.people.$inferInsert> = {}): string {
  const id = values.id ?? newId('p');
  const now = Date.now();
  handle.db.insert(schema.people).values({
    id,
    treeId: values.treeId ?? treeId,
    xref: values.xref ?? null,
    given: values.given ?? 'Test',
    surname: values.surname ?? 'Person',
    prefix: values.prefix ?? null,
    suffix: values.suffix ?? null,
    nickname: values.nickname ?? null,
    sex: values.sex ?? 'U',
    birthDate: values.birthDate ?? null,
    birthPlace: values.birthPlace ?? null,
    birthYear: values.birthYear ?? null,
    deathDate: values.deathDate ?? null,
    deathPlace: values.deathPlace ?? null,
    deathYear: values.deathYear ?? null,
    deceased: values.deceased ?? 0,
    burialDate: values.burialDate ?? null,
    burialPlace: values.burialPlace ?? null,
    notes: values.notes ?? null,
    extra: values.extra ?? '[]',
    createdAt: values.createdAt ?? now,
    updatedAt: values.updatedAt ?? now,
  }).run();
  return id;
}

function insertFamily(values: Partial<typeof schema.families.$inferInsert> = {}): string {
  const id = values.id ?? newId('f');
  const now = Date.now();
  handle.db.insert(schema.families).values({
    id,
    treeId: values.treeId ?? treeId,
    xref: values.xref ?? null,
    husbandId: values.husbandId ?? null,
    wifeId: values.wifeId ?? null,
    marriageDate: values.marriageDate ?? null,
    marriagePlace: values.marriagePlace ?? null,
    marriageYear: values.marriageYear ?? null,
    divorceDate: values.divorceDate ?? null,
    divorcePlace: values.divorcePlace ?? null,
    notes: values.notes ?? null,
    extra: values.extra ?? '[]',
    createdAt: values.createdAt ?? now,
    updatedAt: values.updatedAt ?? now,
  }).run();
  return id;
}

function insertMedia(personId: string, values: Partial<typeof schema.media.$inferInsert> = {}): string {
  const id = values.id ?? newId('m');
  handle.db.insert(schema.media).values({
    id,
    treeId: values.treeId ?? treeId,
    personId,
    filename: values.filename ?? `${id}.webp`,
    thumbFilename: values.thumbFilename ?? `${id}_t.webp`,
    mimeType: values.mimeType ?? 'image/webp',
    width: values.width ?? 20,
    height: values.height ?? 20,
    size: values.size ?? 100,
    caption: values.caption ?? null,
    date: values.date ?? null,
    isPrimary: values.isPrimary ?? 1,
    sortOrder: values.sortOrder ?? 0,
    createdAt: values.createdAt ?? Date.now(),
  }).run();
  return id;
}

function multipart(parts: Array<{ name: string; value?: string; filename?: string; contentType?: string; data?: Buffer }>): { payload: Buffer; headers: Record<string, string> } {
  const boundary = `family-tree-${newId('b')}`;
  const chunks: Buffer[] = [];
  for (const part of parts) {
    if (part.filename) {
      chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${part.name}"; filename="${part.filename}"\r\nContent-Type: ${part.contentType ?? 'application/octet-stream'}\r\n\r\n`));
      chunks.push(part.data ?? Buffer.alloc(0));
      chunks.push(Buffer.from('\r\n'));
    } else {
      chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${part.name}"\r\n\r\n${part.value ?? ''}\r\n`));
    }
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

async function createShare(options: Record<string, unknown> = {}) {
  const response = await app.inject({ method: 'POST', url: `/api/trees/${treeId}/shares`, payload: options });
  expect(response.statusCode).toBe(200);
  return response.json() as { token: string };
}

beforeEach(async () => {
  handle = openDatabase(':memory:');
  treeId = insertTree();
  app = await buildApp(handle, { logger: false });
});

afterEach(async () => {
  await app.close();
  handle.sqlite.close();
});

afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

describe('people and family mutations', () => {
  it('creates and updates people while maintaining derived year and deceased columns', async () => {
    const create = await app.inject({
      method: 'POST', url: `/api/trees/${treeId}/people`,
      payload: { given: '  Ada ', surname: 'Lovelace', sex: 'f', birthDate: 'abt 1815', birthPlace: 'London' },
    });
    expect(create.statusCode).toBe(200);
    expect(create.json().given).toBe('Ada');
    const id = create.json().id as string;
    let row = handle.db.select().from(schema.people).where(eq(schema.people.id, id)).get()!;
    expect(row.birthYear).toBe(1815);
    expect(row.sex).toBe('F');

    const update = await app.inject({ method: 'PATCH', url: `/api/people/${id}`, payload: { birthDate: '25 AUG 1992', deathDate: '2003-2010', notes: ' biography ' } });
    expect(update.statusCode).toBe(200);
    row = handle.db.select().from(schema.people).where(eq(schema.people.id, id)).get()!;
    expect(row.birthYear).toBe(1992);
    expect(row.deathYear).toBe(2003);
    expect(row.deceased).toBe(1);
    expect(row.notes).toBe('biography');

    const clear = await app.inject({ method: 'PATCH', url: `/api/people/${id}`, payload: { deathDate: null, deathPlace: null, burialDate: null, burialPlace: null, deceased: false } });
    expect(clear.statusCode).toBe(200);
    row = handle.db.select().from(schema.people).where(eq(schema.people.id, id)).get()!;
    expect(row.deathYear).toBeNull();
    expect(row.deceased).toBe(1);
  });

  it('adds father, mother, spouse and child, with occupied-parent and ambiguous-child errors', async () => {
    const baseId = insertPerson({ given: 'Alex', surname: 'Example', sex: 'M' });
    const father = await app.inject({ method: 'POST', url: `/api/people/${baseId}/relatives`, payload: { kind: 'father', person: { given: 'Father' } } });
    const mother = await app.inject({ method: 'POST', url: `/api/people/${baseId}/relatives`, payload: { kind: 'mother', person: { given: 'Mother', sex: 'F' } } });
    expect(father.statusCode).toBe(200);
    expect(mother.statusCode).toBe(200);
    expect(mother.json().parents).toHaveLength(1);
    expect(mother.json().parents[0].father.name).toBe('Father');
    expect(mother.json().parents[0].mother.name).toBe('Mother');

    const occupied = await app.inject({ method: 'POST', url: `/api/people/${baseId}/relatives`, payload: { kind: 'father', person: { given: 'Other' } } });
    expect(occupied.statusCode).toBe(409);

    const spouse = await app.inject({ method: 'POST', url: `/api/people/${baseId}/relatives`, payload: { kind: 'spouse', person: { given: 'Partner', sex: 'F' } } });
    expect(spouse.statusCode).toBe(200);
    const familyId = spouse.json().families[0].familyId as string;
    const child = await app.inject({ method: 'POST', url: `/api/people/${baseId}/relatives`, payload: { kind: 'child', person: { given: 'Child' } } });
    expect(child.statusCode).toBe(200);
    expect(child.json().families.find((family: { familyId: string }) => family.familyId === familyId).children).toHaveLength(1);

    await app.inject({ method: 'POST', url: `/api/people/${baseId}/relatives`, payload: { kind: 'spouse', person: { given: 'Second partner' } } });
    const ambiguous = await app.inject({ method: 'POST', url: `/api/people/${baseId}/relatives`, payload: { kind: 'child', person: { given: 'Ambiguous child' } } });
    expect(ambiguous.statusCode).toBe(400);
    const explicit = await app.inject({ method: 'POST', url: `/api/people/${baseId}/relatives`, payload: { kind: 'child', familyId, person: { given: 'Linked child' } } });
    expect(explicit.statusCode).toBe(200);
  });

  it('deletes an empty family when its last child is unlinked and cleans families after person deletion', async () => {
    const childId = insertPerson({ given: 'Child' });
    const familyId = insertFamily();
    handle.db.insert(schema.familyChildren).values({ familyId, personId: childId, sortOrder: 0, relation: null }).run();
    const unlink = await app.inject({ method: 'DELETE', url: `/api/families/${familyId}/children/${childId}` });
    expect(unlink.statusCode).toBe(200);
    expect(handle.db.select().from(schema.families).where(eq(schema.families.id, familyId)).get()).toBeUndefined();

    const onlySpouse = insertPerson({ given: 'Only spouse' });
    const emptyFamilyId = insertFamily({ husbandId: onlySpouse });
    const removePerson = await app.inject({ method: 'DELETE', url: `/api/people/${onlySpouse}` });
    expect(removePerson.statusCode).toBe(200);
    expect(handle.db.select().from(schema.families).where(eq(schema.families.id, emptyFamilyId)).get()).toBeUndefined();
  });
});

describe('share privacy', () => {
  it('redacts living people in graph and detail, hides their media, and keeps deceased people visible', async () => {
    const year = new Date().getFullYear();
    const living = insertPerson({ given: 'Private Name', surname: 'Person', sex: 'F', birthDate: `12 MAR ${year - 30}`, birthYear: year - 30, birthPlace: 'Secret Town', notes: 'Private notes' });
    const old = insertPerson({ given: 'Public', surname: 'Ancestor', birthYear: year - 120, deathDate: '1900', deathYear: 1900, deceased: 1 });
    const mediaId = insertMedia(living);
    handle.db.insert(schema.events).values({ id: newId('e'), treeId, personId: living, familyId: null, type: 'RESI', subtype: null, value: null, date: '2000', year: 2000, place: 'Secret Place', note: 'Private event', sortOrder: 0, extra: '[]' }).run();
    const { token } = await createShare();

    const graph = await app.inject({ url: `/api/share/${token}/graph` });
    const livingGraph = graph.json().people.find((person: { id: string }) => person.id === living);
    expect(livingGraph).toMatchObject({ n: 'Living', g: 'Living', s: '', lv: 1, x: 'F' });
    expect(livingGraph).not.toHaveProperty('b');
    expect(livingGraph).not.toHaveProperty('bp');
    expect(livingGraph).not.toHaveProperty('ph');
    expect(graph.json().people.find((person: { id: string }) => person.id === old).n).toBe('Public Ancestor');

    const detail = await app.inject({ url: `/api/share/${token}/people/${living}` });
    expect(detail.json()).toMatchObject({ given: 'Living', surname: '', redacted: true, sex: 'F', events: [], media: [], citations: [] });
    expect(detail.json()).not.toHaveProperty('birthDate');
    expect(detail.json()).not.toHaveProperty('birthPlace');
    expect(detail.json()).not.toHaveProperty('notes');
    const oldDetail = await app.inject({ url: `/api/share/${token}/people/${old}` });
    expect(oldDetail.json().given).toBe('Public');
    expect((await app.inject({ url: `/api/share/${token}/media/${mediaId}/thumb` })).statusCode).toBe(404);
  });

  it('applies each non-living share privacy option to graph and detail output', async () => {
    const personId = insertPerson({ given: 'Ancestor', surname: 'Visible', birthDate: '1 JAN 1800', birthYear: 1800, birthPlace: 'Birth City', deathDate: '1900', deathYear: 1900, deathPlace: 'Death City', deceased: 1, notes: 'Person note' });
    const spouseId = insertPerson({ given: 'Spouse', birthYear: 1800, deceased: 1 });
    const childId = insertPerson({ given: 'Child', birthYear: 1830, deceased: 1 });
    const familyId = insertFamily({ husbandId: personId, wifeId: spouseId, marriageDate: '1820', marriageYear: 1820, marriagePlace: 'Wedding City', notes: 'Family note' });
    handle.db.insert(schema.familyChildren).values({ familyId, personId: childId, sortOrder: 0, relation: null }).run();
    handle.db.insert(schema.events).values({ id: newId('e'), treeId, personId, familyId: null, type: 'RESI', subtype: null, value: null, date: '1850', year: 1850, place: 'Event City', note: 'Event note', sortOrder: 0, extra: '[]' }).run();
    const mediaId = insertMedia(personId);

    const dateShare = await createShare({ redactLiving: false, hideBirthDates: true });
    const dateGraph = await app.inject({ url: `/api/share/${dateShare.token}/graph` });
    const graphPerson = dateGraph.json().people.find((person: { id: string }) => person.id === personId);
    expect(graphPerson).not.toHaveProperty('b');
    expect(graphPerson).not.toHaveProperty('bd');
    expect(dateGraph.json().families.find((family: { id: string }) => family.id === familyId)).not.toHaveProperty('my');
    const dateDetail = await app.inject({ url: `/api/share/${dateShare.token}/people/${personId}` });
    expect(dateDetail.json()).not.toHaveProperty('birthDate');
    expect(dateDetail.json().events[0]).not.toHaveProperty('date');
    expect(dateDetail.json().families[0]).not.toHaveProperty('marriageDate');
    expect(dateDetail.json().families[0].spouse).not.toHaveProperty('birthYear');

    const noteShare = await createShare({ redactLiving: false, hideNotes: true });
    const noteDetail = await app.inject({ url: `/api/share/${noteShare.token}/people/${personId}` });
    expect(noteDetail.json()).not.toHaveProperty('notes');
    expect(noteDetail.json().events[0]).not.toHaveProperty('note');
    expect(noteDetail.json().families[0]).not.toHaveProperty('notes');

    const placeShare = await createShare({ redactLiving: false, hidePlaces: true });
    const placeGraph = await app.inject({ url: `/api/share/${placeShare.token}/graph` });
    expect(placeGraph.json().people.find((person: { id: string }) => person.id === personId)).not.toHaveProperty('bp');
    expect(placeGraph.json().families.find((family: { id: string }) => family.id === familyId)).not.toHaveProperty('mp');
    const placeDetail = await app.inject({ url: `/api/share/${placeShare.token}/people/${personId}` });
    expect(placeDetail.json()).not.toHaveProperty('birthPlace');
    expect(placeDetail.json().events[0]).not.toHaveProperty('place');
    expect(placeDetail.json().families[0]).not.toHaveProperty('marriagePlace');

    const photoShare = await createShare({ redactLiving: false, hidePhotos: true });
    const photoGraph = await app.inject({ url: `/api/share/${photoShare.token}/graph` });
    expect(photoGraph.json().people.find((person: { id: string }) => person.id === personId)).not.toHaveProperty('ph');
    expect((await app.inject({ url: `/api/share/${photoShare.token}/people/${personId}` })).json().media).toEqual([]);
    expect((await app.inject({ url: `/api/share/${photoShare.token}/media/${mediaId}/full` })).statusCode).toBe(404);
  });

  it('uses relative age estimates for people without a known birth year', async () => {
    const oldParent = insertPerson({ given: 'Old parent', birthYear: null });
    const recentParent = insertPerson({ given: 'Recent parent', birthYear: null });
    const oldChild = insertPerson({ given: 'Old child', birthYear: 1700 });
    const recentChild = insertPerson({ given: 'Recent child', birthYear: new Date().getFullYear() - 5 });
    const oldFamily = insertFamily({ husbandId: oldParent });
    const recentFamily = insertFamily({ husbandId: recentParent });
    handle.db.insert(schema.familyChildren).values([
      { familyId: oldFamily, personId: oldChild, sortOrder: 0, relation: null },
      { familyId: recentFamily, personId: recentChild, sortOrder: 0, relation: null },
    ]).run();
    const { token } = await createShare();
    const graph = await app.inject({ url: `/api/share/${token}/graph` });
    const people = graph.json().people as Array<{ id: string; n: string; lv?: number }>;
    expect(people.find((person) => person.id === oldParent)).toMatchObject({ g: 'Old parent' });
    expect(people.find((person) => person.id === oldParent)).not.toHaveProperty('lv');
    expect(people.find((person) => person.id === recentParent)).toMatchObject({ n: 'Living', lv: 1 });
  });

  it('returns indistinguishable 404 bodies for revoked and unknown share tokens', async () => {
    const { token } = await createShare();
    const revoke = await app.inject({ method: 'DELETE', url: `/api/shares/${token}` });
    expect(revoke.statusCode).toBe(200);
    const revoked = await app.inject({ url: `/api/share/${token}` });
    const unknown = await app.inject({ url: '/api/share/unknown-token' });
    expect(revoked.statusCode).toBe(404);
    expect(revoked.body).toBe(unknown.body);
  });
});

describe('media and backups', () => {
  it('normalizes uploaded images, serves thumb and full, maintains primary order, and deletes files', async () => {
    const personId = insertPerson({ given: 'Media owner', birthYear: 1800, deceased: 1 });
    const png = await sharp({ create: { width: 30, height: 20, channels: 4, background: { r: 160, g: 90, b: 40, alpha: 1 } } }).png().toBuffer();
    const form = multipart([
      { name: 'caption', value: 'Archive photo' },
      { name: 'files', filename: 'first.png', contentType: 'image/png', data: png },
      { name: 'files', filename: 'second.png', contentType: 'image/png', data: png },
    ]);
    const upload = await app.inject({ method: 'POST', url: `/api/people/${personId}/media`, headers: form.headers, payload: form.payload });
    expect(upload.statusCode).toBe(200);
    const [first, second] = upload.json() as Array<{ id: string; isPrimary: boolean; caption?: string }>;
    expect(first.isPrimary).toBe(true);
    expect(second.isPrimary).toBe(false);
    expect(first.caption).toBe('Archive photo');

    const thumb = await app.inject({ url: `/api/media/${first.id}/thumb` });
    const full = await app.inject({ url: `/api/media/${first.id}/full` });
    expect(thumb.headers['content-type']).toContain('image/webp');
    expect(full.headers['content-type']).toContain('image/webp');
    expect(thumb.rawPayload.length).toBeGreaterThan(0);

    const setPrimary = await app.inject({ method: 'PATCH', url: `/api/media/${second.id}`, payload: { isPrimary: true } });
    expect(setPrimary.json().isPrimary).toBe(true);
    expect(handle.db.select().from(schema.media).where(eq(schema.media.id, first.id)).get()?.isPrimary).toBe(0);
    const files = [path.join(dataDir, 'uploads', `${second.id}.webp`), path.join(dataDir, 'uploads', `${second.id}_t.webp`)];
    const remove = await app.inject({ method: 'DELETE', url: `/api/media/${second.id}` });
    expect(remove.statusCode).toBe(200);
    expect(handle.db.select().from(schema.media).where(eq(schema.media.id, first.id)).get()?.isPrimary).toBe(1);
    expect(files.some((file) => existsSync(file))).toBe(false);
  });

  const pdfBytes = () => Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');
  const upload = async (personId: string, parts: Parameters<typeof multipart>[0]) => {
    const form = multipart(parts);
    return app.inject({ method: 'POST', url: `/api/people/${personId}/media`, headers: form.headers, payload: form.payload });
  };
  const png = () => sharp({ create: { width: 12, height: 12, channels: 3, background: '#a06030' } }).png().toBuffer();

  it('stores a tagged PDF byte-for-byte, serves it inline, and never makes a document the profile photo', async () => {
    const personId = insertPerson({ given: 'Cert owner' });
    const bytes = pdfBytes();
    const response = await upload(personId, [
      { name: 'tags', value: JSON.stringify(['birth CERTIFICATE', 'Birth certificate', '  1902  ', '']) },
      { name: 'files', filename: 'birth 1902 (copy).pdf', contentType: 'application/pdf', data: bytes },
    ]);
    expect(response.statusCode).toBe(200);
    const [doc] = response.json() as Array<{ id: string; mimeType: string; tags: string[]; fileName: string; isPrimary: boolean }>;
    expect(doc).toMatchObject({ mimeType: 'application/pdf', tags: ['Birth certificate', '1902'], fileName: 'birth 1902 (copy).pdf', isPrimary: false });

    const full = await app.inject({ url: `/api/media/${doc.id}/full` });
    expect(full.headers['content-type']).toContain('application/pdf');
    expect(full.headers['x-content-type-options']).toBe('nosniff');
    expect(full.headers['content-disposition']).toBe('inline; filename="birth 1902 _copy_.pdf"');
    expect(full.rawPayload.equals(bytes)).toBe(true);
    expect((await app.inject({ url: `/api/media/${doc.id}/thumb` })).statusCode).toBe(404);

    // The first real photo, uploaded afterwards, takes the avatar slot.
    const photo = (await upload(personId, [{ name: 'files', filename: 'me.png', contentType: 'image/png', data: await png() }])).json()[0];
    expect(photo.isPrimary).toBe(true);
  });

  it('does not make an image tagged as a certificate the profile photo, even as the first upload', async () => {
    const personId = insertPerson();
    const scan = (await upload(personId, [
      { name: 'tags', value: JSON.stringify(['Marriage certificate']) },
      { name: 'files', filename: 'scan.png', contentType: 'image/png', data: await png() },
    ])).json()[0];
    expect(scan.isPrimary).toBe(false);
    expect(scan.tags).toEqual(['Marriage certificate']);
    const refused = await app.inject({ method: 'PATCH', url: `/api/media/${scan.id}`, payload: { isPrimary: true } });
    expect(refused.statusCode).toBe(400);
    // Dropping the certificate tag turns it back into a photo that can be the avatar.
    const retagged = await app.inject({ method: 'PATCH', url: `/api/media/${scan.id}`, payload: { tags: ['Portrait'], isPrimary: true } });
    expect(retagged.json()).toMatchObject({ isPrimary: true, tags: ['Portrait'] });
  });

  it('hands the profile photo to the next photo when the current one is retagged as a document', async () => {
    const personId = insertPerson();
    const [first, second] = (await upload(personId, [
      { name: 'files', filename: 'a.png', contentType: 'image/png', data: await png() },
      { name: 'files', filename: 'b.png', contentType: 'image/png', data: await png() },
    ])).json() as Array<{ id: string; isPrimary: boolean }>;
    expect([first.isPrimary, second.isPrimary]).toEqual([true, false]);
    await app.inject({ method: 'PATCH', url: `/api/media/${first.id}`, payload: { tags: ['Death certificate'] } });
    const rows = handle.db.select().from(schema.media).where(eq(schema.media.personId, personId)).all();
    expect(rows.find((row) => row.id === first.id)?.isPrimary).toBe(0);
    expect(rows.find((row) => row.id === second.id)?.isPrimary).toBe(1);
  });

  it('rejects a file that only claims to be a PDF', async () => {
    const personId = insertPerson();
    const response = await upload(personId, [{ name: 'files', filename: 'fake.pdf', contentType: 'application/pdf', data: Buffer.from('<html>not a pdf</html>') }]);
    expect(response.statusCode).toBe(415);
    expect(handle.db.select().from(schema.media).where(eq(schema.media.personId, personId)).all()).toEqual([]);
  });

  it('keeps documents out of share links unless the link owner allows them', async () => {
    const personId = insertPerson({ given: 'Shared', deceased: 1, birthYear: 1800 });
    const photo = (await upload(personId, [{ name: 'files', filename: 'p.png', contentType: 'image/png', data: await png() }])).json()[0];
    const certificate = (await upload(personId, [
      { name: 'tags', value: JSON.stringify(['Birth certificate']) },
      { name: 'files', filename: 'c.png', contentType: 'image/png', data: await png() },
    ])).json()[0];
    const pdf = (await upload(personId, [{ name: 'files', filename: 'r.pdf', contentType: 'application/pdf', data: pdfBytes() }])).json()[0];

    const byDefault = await createShare({ redactLiving: false });
    const hidden = await app.inject({ url: `/api/share/${byDefault.token}/people/${personId}` });
    expect(hidden.json().media.map((item: { id: string }) => item.id)).toEqual([photo.id]);
    expect((await app.inject({ url: `/api/share/${byDefault.token}/media/${photo.id}/thumb` })).statusCode).toBe(200);
    for (const id of [certificate.id, pdf.id]) {
      expect((await app.inject({ url: `/api/share/${byDefault.token}/media/${id}/full` })).statusCode).toBe(404);
    }

    const open = await createShare({ redactLiving: false, hideDocuments: false });
    const shown = await app.inject({ url: `/api/share/${open.token}/people/${personId}` });
    expect(shown.json().media).toHaveLength(3);
    const sharedPdf = await app.inject({ url: `/api/share/${open.token}/media/${pdf.id}/full` });
    expect(sharedPdf.statusCode).toBe(200);
    expect(sharedPdf.headers['content-type']).toContain('application/pdf');

    // Hiding photos leaves the allowed documents alone.
    const noPhotos = await createShare({ redactLiving: false, hidePhotos: true, hideDocuments: false });
    expect((await app.inject({ url: `/api/share/${noPhotos.token}/people/${personId}` })).json().media).toHaveLength(2);
    expect((await app.inject({ url: `/api/share/${noPhotos.token}/media/${photo.id}/full` })).statusCode).toBe(404);
  });

  it('rejects renamed non-image content and backup path traversal', async () => {
    const personId = insertPerson();
    const form = multipart([{ name: 'files', filename: 'not-really.jpg', contentType: 'image/jpeg', data: Buffer.from('not an image') }]);
    const rejected = await app.inject({ method: 'POST', url: `/api/people/${personId}/media`, headers: form.headers, payload: form.payload });
    expect([400, 415]).toContain(rejected.statusCode);
    const traversal = await app.inject({ url: '/api/backups/..%2f..' });
    expect(traversal.statusCode).toBe(404);
  });
});

describe('home person', () => {
  it('persists home person per tree, exposes it on graphs and shares, and resets on delete', async () => {
    const first = insertPerson({ given: 'First', surname: 'Person', createdAt: 1000 });
    const chosen = insertPerson({ given: 'Chosen', surname: 'Home', createdAt: 2000 });
    const otherTree = insertTree('Other Tree');
    const outsider = insertPerson({ treeId: otherTree, given: 'Outsider', surname: 'Person' });

    const before = await app.inject({ url: `/api/trees/${treeId}/graph` });
    expect(before.json().homeId).toBe(first);

    const setRes = await app.inject({ method: 'PATCH', url: `/api/trees/${treeId}`, payload: { homePersonId: chosen } });
    expect(setRes.statusCode).toBe(200);
    expect(setRes.json().homePersonId).toBe(chosen);

    const after = await app.inject({ url: `/api/trees/${treeId}/graph` });
    expect(after.json().homeId).toBe(chosen);

    const share = (await app.inject({ method: 'POST', url: `/api/trees/${treeId}/shares`, payload: { redactLiving: false } })).json();
    const sharedGraph = await app.inject({ url: `/api/share/${share.token}/graph` });
    expect(sharedGraph.json().homeId).toBe(chosen);

    const bad = await app.inject({ method: 'PATCH', url: `/api/trees/${treeId}`, payload: { homePersonId: outsider } });
    expect(bad.statusCode).toBe(404);

    await app.inject({ method: 'DELETE', url: `/api/people/${chosen}` });
    const fallback = await app.inject({ url: `/api/trees/${treeId}/graph` });
    expect(fallback.json().homeId).toBe(first);
  });
});

describe('audit trail', () => {
  it('records the upstream Remote-User header for mutations', async () => {
    const response = await app.inject({
      method: 'POST', url: `/api/trees/${treeId}/people`,
      headers: { 'Remote-User': '  pete  ' }, payload: { given: 'Audited', surname: 'Person' },
    });
    expect(response.statusCode).toBe(200);
    const row = handle.db.select().from(schema.auditLog).get();
    expect(row?.userName).toBe('pete');
    expect(row?.action).toBe('create');
  });
});

describe('DNA routes (admin only)', () => {
  function sampleDnaFile(allele: string): Buffer {
    const lines = [
      '#AncestryDNA raw data download',
      'rsid\tchromosome\tposition\tallele1\tallele2',
      `rs12913832\t15\t28365618\t${allele}\t${allele}`,
    ];
    for (let i = 0; i < 400; i++) {
      lines.push(`rsS${i}\t1\t${1_000_000 + i * 50_000}\t${allele}\tG`);
    }
    return Buffer.from(lines.join('\n'), 'utf8');
  }

  it('uploads, inspects, looks up rsIDs, compares kits, cleans up files, and never exposes DNA on shares', async () => {
    const p1 = insertPerson({ given: 'Alice', surname: 'Kemp', sex: 'F' });
    const p2 = insertPerson({ given: 'Bob', surname: 'Kemp', sex: 'M' });

    expect((await app.inject({ url: `/api/people/${p1}/dna` })).json()).toBeNull();

    const up1 = multipart([{ name: 'file', filename: 'alice-dna.txt', contentType: 'text/plain', data: sampleDnaFile('A') }]);
    const res1 = await app.inject({ method: 'POST', url: `/api/people/${p1}/dna`, payload: up1.payload, headers: up1.headers });
    expect(res1.statusCode).toBe(200);
    const dna1 = res1.json();
    expect(dna1.vendor).toBe('ancestry');
    expect(dna1.totalSnps).toBe(401);

    const row1 = handle.db.select().from(schema.dnaProfiles).where(eq(schema.dnaProfiles.personId, p1)).get()!;
    const diskPath1 = path.join(dataDir, 'dna', row1.filename);
    expect(existsSync(diskPath1)).toBe(true);

    // rsID lookup
    const lookup = await app.inject({ url: `/api/people/${p1}/dna/rsid/rs12913832` });
    expect(lookup.statusCode).toBe(200);
    expect(lookup.json().genotype).toBe('AA');
    expect(lookup.json().panel.gene).toBe('HERC2');

    // Upload second kit & compare
    const up2 = multipart([{ name: 'file', filename: 'bob-dna.txt', contentType: 'text/plain', data: sampleDnaFile('A') }]);
    expect((await app.inject({ method: 'POST', url: `/api/people/${p2}/dna`, payload: up2.payload, headers: up2.headers })).statusCode).toBe(200);

    const kits = await app.inject({ url: `/api/trees/${treeId}/dna` });
    expect(kits.statusCode).toBe(200);
    expect(kits.json()).toHaveLength(2);

    const cmp = await app.inject({ url: `/api/trees/${treeId}/dna/compare?a=${p1}&b=${p2}` });
    expect(cmp.statusCode).toBe(200);
    expect(cmp.json().sharedSnps).toBe(401);
    expect(cmp.json().totalCm).toBeGreaterThan(15);

    // Public share exposes NO DNA routes or data
    const share = (await app.inject({ method: 'POST', url: `/api/trees/${treeId}/shares`, payload: { redactLiving: false } })).json();
    expect((await app.inject({ url: `/api/share/${share.token}/people/${p1}/dna` })).statusCode).toBe(404);
    const sharedPerson = (await app.inject({ url: `/api/share/${share.token}/people/${p1}` })).json();
    expect(sharedPerson.dna).toBeUndefined();

    // Deleting DNA removes file from disk
    expect((await app.inject({ method: 'DELETE', url: `/api/people/${p1}/dna` })).statusCode).toBe(200);
    expect(existsSync(diskPath1)).toBe(false);

    // Deleting person also deletes their stored DNA file
    const row2 = handle.db.select().from(schema.dnaProfiles).where(eq(schema.dnaProfiles.personId, p2)).get()!;
    const diskPath2 = path.join(dataDir, 'dna', row2.filename);
    expect(existsSync(diskPath2)).toBe(true);
    expect((await app.inject({ method: 'DELETE', url: `/api/people/${p2}` })).statusCode).toBe(200);
    expect(existsSync(diskPath2)).toBe(false);
  });
});

describe('recent updates (last 30 days)', () => {
  it('tags recent photos, edits, and new relatives while ignoring bulk imports and respecting share privacy', async () => {
    const now = Date.now();
    const old = now - 60 * 24 * 60 * 60 * 1000;
    // Simulate bulk import of 25 people created at the same timestamp inside the 30-day window
    const bulkIds: string[] = [];
    for (let i = 0; i < 25; i++) {
      bulkIds.push(insertPerson({ given: `Bulk${i}`, surname: 'Import', birthYear: 1850, deceased: 1, createdAt: now - 5_000, updatedAt: now - 5_000 }));
    }
    const edited = insertPerson({ given: 'Edited', surname: 'Elder', birthYear: 1880, deceased: 1, createdAt: old, updatedAt: now - 2_000 });
    const withPhoto = insertPerson({ given: 'Photo', surname: 'Elder', birthYear: 1890, deceased: 1, createdAt: old, updatedAt: old });
    insertMedia(withPhoto, { createdAt: now - 1_000 });
    const livingRecent = insertPerson({ given: 'Living', surname: 'Junior', birthYear: 2005, createdAt: now - 30_000, updatedAt: now - 30_000 });

    const graphRes = await app.inject({ url: `/api/trees/${treeId}/graph` });
    const byId = new Map<string, { nu?: number; nk?: string[] }>(graphRes.json().people.map((p: { id: string; nu?: number; nk?: string[] }) => [p.id, p]));

    expect(byId.get(bulkIds[0])?.nk).toBeUndefined();
    expect(byId.get(edited)?.nk).toEqual(['info']);
    expect(byId.get(withPhoto)?.nk).toEqual(['photo']);
    expect(byId.get(livingRecent)?.nk).toEqual(['person']);

    const detailRes = await app.inject({ url: `/api/people/${withPhoto}` });
    expect(detailRes.json().recentKinds).toEqual(['photo']);
    expect(typeof detailRes.json().media[0].createdAt).toBe('number');

    // Share with hidePhotos + redactLiving strips photo tag and living person's activity
    const share = (await app.inject({ method: 'POST', url: `/api/trees/${treeId}/shares`, payload: { redactLiving: true, hidePhotos: true } })).json();
    const sharedGraph = await app.inject({ url: `/api/share/${share.token}/graph` });
    const sharedById = new Map<string, { nu?: number; nk?: string[] }>(sharedGraph.json().people.map((p: { id: string; nu?: number; nk?: string[] }) => [p.id, p]));
    expect(sharedById.get(withPhoto)?.nk).toBeUndefined();
    expect(sharedById.get(livingRecent)?.nk).toBeUndefined();
    expect(sharedById.get(edited)?.nk).toEqual(['info']);
  });
});

describe('person confidence rating', () => {
  it('auto-extracts confidence from notes, supports PATCH updates/clearing, and redacts on living shares', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: `/api/trees/${treeId}/people`,
      payload: { given: 'Stanley', surname: 'Watson', birthYear: 1930, deathDate: '2010', notes: 'Confidence: 9/10 (very high). Backed by civil records.' },
    });
    expect(createRes.statusCode).toBe(200);
    const id = createRes.json().id;
    expect(createRes.json().confidence).toBe(9);

    const g1 = await app.inject({ url: `/api/trees/${treeId}/graph` });
    expect(g1.json().people.find((p: { id: string; cf?: number }) => p.id === id)?.cf).toBe(9);

    const bad = await app.inject({ method: 'PATCH', url: `/api/people/${id}`, payload: { confidence: 11 } });
    expect(bad.statusCode).toBe(400);

    const upd = await app.inject({ method: 'PATCH', url: `/api/people/${id}`, payload: { confidence: 7 } });
    expect(upd.statusCode).toBe(200);
    expect(upd.json().confidence).toBe(7);

    // Living person with confidence is redacted on share
    const livingRes = await app.inject({
      method: 'POST',
      url: `/api/trees/${treeId}/people`,
      payload: { given: 'Living', surname: 'Relative', birthDate: '1995', confidence: 10 },
    });
    const livingId = livingRes.json().id;
    const share = (await app.inject({ method: 'POST', url: `/api/trees/${treeId}/shares`, payload: { redactLiving: true } })).json();
    const sharedGraph = await app.inject({ url: `/api/share/${share.token}/graph` });
    expect(sharedGraph.json().people.find((p: { id: string; cf?: number }) => p.id === livingId)?.cf).toBeUndefined();
    expect(sharedGraph.json().people.find((p: { id: string; cf?: number }) => p.id === id)?.cf).toBe(7);

    const cleared = await app.inject({ method: 'PATCH', url: `/api/people/${id}`, payload: { confidence: null } });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json().confidence).toBeUndefined();
  });
});
