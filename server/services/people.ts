import { and, eq, inArray, max, or } from 'drizzle-orm';
import type { AddRelativeInput, FamilyInput, PersonInput, Sex } from '../../shared/types.js';
import { parseConfidenceFromNotes } from '../../shared/confidence.js';
import { parseYear } from '../../shared/dates.js';
import type { Db, DbHandle } from '../db/client.js';
import { schema } from '../db/client.js';
import { newId } from '../util/ids.js';
import { deleteDnaFiles } from '../dna/service.js';
import { deleteMediaFiles } from './media.js';

export class PeopleServiceError extends Error {
  constructor(message: string, public statusCode: 400 | 404 | 409) { super(message); }
}

function sexValue(value: string | undefined): Sex {
  return value === 'M' || value === 'F' ? value : 'U';
}

function insertPersonRow(db: Db, treeId: string, input: PersonInput, now = Date.now()): string {
  const birthDate = input.birthDate ?? null;
  const deathDate = input.deathDate ?? null;
  const deathPlace = input.deathPlace ?? null;
  const burialDate = input.burialDate ?? null;
  const burialPlace = input.burialPlace ?? null;
  const deceased = Boolean(input.deceased || deathDate || deathPlace || burialDate || burialPlace);
  const id = newId('p');
  db.insert(schema.people).values({
    id, treeId,
    given: input.given ?? '', surname: input.surname ?? '', prefix: input.prefix ?? null,
    suffix: input.suffix ?? null, nickname: input.nickname ?? null, sex: sexValue(input.sex),
    birthDate, birthPlace: input.birthPlace ?? null, birthYear: parseYear(birthDate) ?? null,
    deathDate, deathPlace, deathYear: parseYear(deathDate) ?? null, deceased: deceased ? 1 : 0,
    burialDate, burialPlace,
    confidence: input.confidence !== undefined ? input.confidence : parseConfidenceFromNotes(input.notes),
    notes: input.notes ?? null, extra: '[]', createdAt: now, updatedAt: now,
  }).run();
  return id;
}

export function createPerson(handle: DbHandle, treeId: string, input: PersonInput): string {
  if (!handle.db.select({ id: schema.trees.id }).from(schema.trees).where(eq(schema.trees.id, treeId)).get()) {
    throw new PeopleServiceError('Tree not found', 404);
  }
  return insertPersonRow(handle.db, treeId, input);
}

function createFamily(db: Db, treeId: string, slots: { husbandId?: string | null; wifeId?: string | null }): string {
  const id = newId('f');
  const now = Date.now();
  db.insert(schema.families).values({
    id, treeId, husbandId: slots.husbandId ?? null, wifeId: slots.wifeId ?? null,
    marriageDate: null, marriagePlace: null, marriageYear: null, divorceDate: null, divorcePlace: null,
    notes: null, extra: '[]', createdAt: now, updatedAt: now,
  }).run();
  return id;
}

function ensureRelatedPerson(db: Db, treeId: string, input: AddRelativeInput): string {
  if (input.personId && input.person) throw new PeopleServiceError('Provide personId or person, not both', 400);
  if (input.personId) {
    const existing = db.select().from(schema.people).where(eq(schema.people.id, input.personId)).get();
    if (!existing || existing.treeId !== treeId) throw new PeopleServiceError('Person not found in this tree', 404);
    return existing.id;
  }
  if (!input.person) throw new PeopleServiceError('A personId or person is required', 400);
  return insertPersonRow(db, treeId, input.person);
}

export function addRelative(handle: DbHandle, basePersonId: string, input: AddRelativeInput): string {
  let treeId = '';
  handle.sqlite.transaction(() => {
    const base = handle.db.select().from(schema.people).where(eq(schema.people.id, basePersonId)).get();
    if (!base) throw new PeopleServiceError('Person not found', 404);
    treeId = base.treeId;
    const otherId = ensureRelatedPerson(handle.db, treeId, input);
    if (otherId === basePersonId) throw new PeopleServiceError('A person cannot be their own relative', 400);

    if (input.kind === 'father' || input.kind === 'mother') {
      let parent = handle.db.select({ family: schema.families })
        .from(schema.familyChildren).innerJoin(schema.families, eq(schema.familyChildren.familyId, schema.families.id))
        .where(eq(schema.familyChildren.personId, basePersonId)).orderBy(schema.families.createdAt).get()?.family;
      if (!parent) {
        const familyId = createFamily(handle.db, treeId, {});
        handle.db.insert(schema.familyChildren).values({ familyId, personId: basePersonId, sortOrder: 0, relation: null }).run();
        parent = handle.db.select().from(schema.families).where(eq(schema.families.id, familyId)).get()!;
      }
      const slot = input.kind === 'father' ? parent.husbandId : parent.wifeId;
      if (slot) throw new PeopleServiceError(`This family already has a ${input.kind}`, 409);
      handle.db.update(schema.families).set(input.kind === 'father'
        ? { husbandId: otherId, updatedAt: Date.now() }
        : { wifeId: otherId, updatedAt: Date.now() })
        .where(eq(schema.families.id, parent.id)).run();
      return;
    }

    if (input.kind === 'spouse') {
      const other = handle.db.select().from(schema.people).where(eq(schema.people.id, otherId)).get()!;
      const baseSex = sexValue(base.sex);
      const otherSex = sexValue(other.sex);
      const opposite = (baseSex === 'M' && otherSex === 'F') || (baseSex === 'F' && otherSex === 'M');
      const husbandId = opposite && baseSex === 'F' ? otherId : basePersonId;
      const wifeId = opposite && baseSex === 'M' ? otherId : opposite && baseSex === 'F' ? basePersonId : otherId;
      createFamily(handle.db, treeId, { husbandId, wifeId });
      return;
    }

    const spouseFamilies = handle.db.select().from(schema.families)
      .where(or(eq(schema.families.husbandId, basePersonId), eq(schema.families.wifeId, basePersonId))).all();
    let target;
    if (input.familyId) {
      target = spouseFamilies.find((family) => family.id === input.familyId);
      if (!target) throw new PeopleServiceError('Family is not a spouse family of this person', 400);
    } else if (spouseFamilies.length === 1) {
      target = spouseFamilies[0];
    } else if (spouseFamilies.length > 1) {
      throw new PeopleServiceError('familyId is required when the person has multiple spouse families', 400);
    } else {
      const baseSex = sexValue(base.sex);
      const familyId = createFamily(handle.db, treeId, baseSex === 'F' ? { wifeId: basePersonId } : { husbandId: basePersonId });
      target = handle.db.select().from(schema.families).where(eq(schema.families.id, familyId)).get()!;
    }
    const orderRow = handle.db.select({ value: max(schema.familyChildren.sortOrder) }).from(schema.familyChildren)
      .where(eq(schema.familyChildren.familyId, target.id)).get();
    handle.db.insert(schema.familyChildren).values({
      familyId: target.id, personId: otherId, sortOrder: (orderRow?.value ?? -1) + 1, relation: null,
    }).onConflictDoNothing().run();
  })();
  handle.db.update(schema.people).set({ updatedAt: Date.now() }).where(eq(schema.people.id, basePersonId)).run();
  return treeId;
}

export function addFamilyChild(handle: DbHandle, familyId: string, personId: string, relation?: string | null): void {
  handle.sqlite.transaction(() => {
    const family = handle.db.select().from(schema.families).where(eq(schema.families.id, familyId)).get();
    if (!family) throw new PeopleServiceError('Family not found', 404);
    const person = handle.db.select().from(schema.people).where(eq(schema.people.id, personId)).get();
    if (!person || person.treeId !== family.treeId) throw new PeopleServiceError('Person not found in this tree', 404);
    const orderRow = handle.db.select({ value: max(schema.familyChildren.sortOrder) }).from(schema.familyChildren)
      .where(eq(schema.familyChildren.familyId, familyId)).get();
    handle.db.insert(schema.familyChildren).values({
      familyId, personId, sortOrder: (orderRow?.value ?? -1) + 1, relation: relation ?? null,
    }).onConflictDoNothing().run();
  })();
}

function cleanupFamily(db: Db, familyId: string): boolean {
  const family = db.select().from(schema.families).where(eq(schema.families.id, familyId)).get();
  if (!family) return false;
  if (family.husbandId || family.wifeId) return false;
  if (db.select({ personId: schema.familyChildren.personId }).from(schema.familyChildren)
    .where(eq(schema.familyChildren.familyId, familyId)).get()) return false;
  removeFamily(db, familyId);
  return true;
}

function removeFamily(db: Db, familyId: string): void {
  const eventIds = db.select({ id: schema.events.id }).from(schema.events).where(eq(schema.events.familyId, familyId)).all().map((row) => row.id);
  db.delete(schema.citations).where(and(eq(schema.citations.ownerType, 'family'), eq(schema.citations.ownerId, familyId))).run();
  if (eventIds.length) db.delete(schema.citations).where(and(eq(schema.citations.ownerType, 'event'), inArray(schema.citations.ownerId, eventIds))).run();
  db.delete(schema.families).where(eq(schema.families.id, familyId)).run();
}

export function unlinkFamilyChild(handle: DbHandle, familyId: string, personId: string): void {
  handle.sqlite.transaction(() => {
    if (!handle.db.select({ id: schema.families.id }).from(schema.families).where(eq(schema.families.id, familyId)).get()) {
      throw new PeopleServiceError('Family not found', 404);
    }
    handle.db.delete(schema.familyChildren).where(and(eq(schema.familyChildren.familyId, familyId), eq(schema.familyChildren.personId, personId))).run();
    cleanupFamily(handle.db, familyId);
  })();
}

export function updateFamily(handle: DbHandle, familyId: string, input: FamilyInput): { deleted: boolean; treeId: string } {
  let result = { deleted: false, treeId: '' };
  handle.sqlite.transaction(() => {
    const family = handle.db.select().from(schema.families).where(eq(schema.families.id, familyId)).get();
    if (!family) throw new PeopleServiceError('Family not found', 404);
    result.treeId = family.treeId;
    for (const personId of [input.husbandId, input.wifeId]) {
      if (!personId) continue;
      const person = handle.db.select({ id: schema.people.id, treeId: schema.people.treeId }).from(schema.people)
        .where(eq(schema.people.id, personId)).get();
      if (!person || person.treeId !== family.treeId) throw new PeopleServiceError('Person not found in this tree', 404);
    }
    const patch: Partial<typeof schema.families.$inferInsert> = { updatedAt: Date.now() };
    if (input.husbandId !== undefined) patch.husbandId = input.husbandId;
    if (input.wifeId !== undefined) patch.wifeId = input.wifeId;
    if (input.marriageDate !== undefined) { patch.marriageDate = input.marriageDate; patch.marriageYear = parseYear(input.marriageDate) ?? null; }
    if (input.marriagePlace !== undefined) patch.marriagePlace = input.marriagePlace;
    if (input.divorceDate !== undefined) patch.divorceDate = input.divorceDate;
    if (input.divorcePlace !== undefined) patch.divorcePlace = input.divorcePlace;
    if (input.notes !== undefined) patch.notes = input.notes;
    handle.db.update(schema.families).set(patch).where(eq(schema.families.id, familyId)).run();
    result.deleted = cleanupFamily(handle.db, familyId);
  })();
  return result;
}

export function deleteFamily(handle: DbHandle, familyId: string): string {
  const family = handle.db.select().from(schema.families).where(eq(schema.families.id, familyId)).get();
  if (!family) throw new PeopleServiceError('Family not found', 404);
  handle.sqlite.transaction(() => removeFamily(handle.db, familyId))();
  return family.treeId;
}

export async function deletePerson(handle: DbHandle, personId: string): Promise<string> {
  let treeId = '';
  const removedFiles: string[] = [];
  const removedDnaFiles: string[] = [];
  handle.sqlite.transaction(() => {
    const person = handle.db.select().from(schema.people).where(eq(schema.people.id, personId)).get();
    if (!person) throw new PeopleServiceError('Person not found', 404);
    treeId = person.treeId;
    const mediaRows = handle.db.select({ filename: schema.media.filename, thumbFilename: schema.media.thumbFilename })
      .from(schema.media).where(eq(schema.media.personId, personId)).all();
    for (const row of mediaRows) removedFiles.push(row.filename, row.thumbFilename);
    const dnaRows = handle.db.select({ filename: schema.dnaProfiles.filename })
      .from(schema.dnaProfiles).where(eq(schema.dnaProfiles.personId, personId)).all();
    for (const row of dnaRows) removedDnaFiles.push(row.filename);
    const eventIds = handle.db.select({ id: schema.events.id }).from(schema.events).where(eq(schema.events.personId, personId)).all().map((row) => row.id);
    handle.db.delete(schema.citations).where(and(eq(schema.citations.ownerType, 'person'), eq(schema.citations.ownerId, personId))).run();
    if (eventIds.length) handle.db.delete(schema.citations).where(and(eq(schema.citations.ownerType, 'event'), inArray(schema.citations.ownerId, eventIds))).run();
    const spouseFamilies = handle.db.select({ id: schema.families.id }).from(schema.families)
      .where(or(eq(schema.families.husbandId, personId), eq(schema.families.wifeId, personId))).all();
    const childFamilies = handle.db.select({ familyId: schema.familyChildren.familyId }).from(schema.familyChildren)
      .where(eq(schema.familyChildren.personId, personId)).all();
    const affected = new Set([...spouseFamilies.map((row) => row.id), ...childFamilies.map((row) => row.familyId)]);
    handle.db.update(schema.trees).set({ homePersonId: null })
      .where(and(eq(schema.trees.id, treeId), eq(schema.trees.homePersonId, personId))).run();
    handle.db.delete(schema.people).where(eq(schema.people.id, personId)).run();
    for (const familyId of affected) cleanupFamily(handle.db, familyId);
  })();
  await deleteMediaFiles(removedFiles);
  await deleteDnaFiles(removedDnaFiles);
  return treeId;
}
