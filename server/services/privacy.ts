import { eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { schema } from '../db/client.js';
import type { PersonDetail, PersonRef, ShareOptions, TreeGraph } from '../../shared/types.js';
import { LIVING_YEARS } from '../../shared/dates.js';
import { isDocumentMedia } from '../../shared/media.js';

export type PrivacyClock = () => Date;

/** Compute living status for every person with three tree-scoped queries and in-memory relationship maps. */
export function isLivingMap(db: Db, treeId: string, clock: PrivacyClock = () => new Date()): Map<string, boolean> {
  const { people, families, familyChildren } = schema;
  const peopleRows = db.select({ id: people.id, birthYear: people.birthYear, deathDate: people.deathDate, deceased: people.deceased })
    .from(people).where(eq(people.treeId, treeId)).all();
  const allFamilies = db.select({ id: families.id, husbandId: families.husbandId, wifeId: families.wifeId })
    .from(families).where(eq(families.treeId, treeId)).all();
  const childRows = db.select({ familyId: familyChildren.familyId, personId: familyChildren.personId })
    .from(familyChildren).innerJoin(families, eq(familyChildren.familyId, families.id))
    .where(eq(families.treeId, treeId)).all();

  const years = new Map<string, number | undefined>();
  for (const person of peopleRows) years.set(person.id, person.birthYear ?? undefined);
  const familyById = new Map<string, (typeof allFamilies)[number]>();
  for (const family of allFamilies) familyById.set(family.id, family);
  const childrenByFamily = new Map<string, string[]>();
  const familiesBySpouse = new Map<string, typeof allFamilies>();
  const parentYearsByChild = new Map<string, number[]>();
  for (const family of allFamilies) {
    for (const personId of [family.husbandId, family.wifeId]) {
      if (!personId) continue;
      let rows = familiesBySpouse.get(personId);
      if (!rows) familiesBySpouse.set(personId, rows = []);
      rows.push(family);
    }
  }
  for (const row of childRows) {
    let children = childrenByFamily.get(row.familyId);
    if (!children) childrenByFamily.set(row.familyId, children = []);
    children.push(row.personId);
    const family = familyById.get(row.familyId);
    if (!family) continue;
    const parentYears = [family.husbandId, family.wifeId]
      .map((id) => id ? years.get(id) : undefined)
      .filter((year): year is number => year !== undefined);
    if (parentYears.length) {
      let estimates = parentYearsByChild.get(row.personId);
      if (!estimates) parentYearsByChild.set(row.personId, estimates = []);
      estimates.push(Math.min(...parentYears) + 25);
    }
  }

  const currentYear = clock().getFullYear();
  const result = new Map<string, boolean>();
  for (const person of peopleRows) {
    if (person.deceased || person.deathDate) {
      result.set(person.id, false);
      continue;
    }
    if (person.birthYear !== null) {
      result.set(person.id, currentYear - person.birthYear < LIVING_YEARS);
      continue;
    }
    const estimates: number[] = [];
    for (const family of familiesBySpouse.get(person.id) ?? []) {
      const spouseId = family.husbandId === person.id ? family.wifeId : family.husbandId;
      const spouseYear = spouseId ? years.get(spouseId) : undefined;
      if (spouseYear !== undefined) estimates.push(spouseYear);
      for (const childId of childrenByFamily.get(family.id) ?? []) {
        const childYear = years.get(childId);
        if (childYear !== undefined) estimates.push(childYear - 25);
      }
    }
    for (const estimatedBirthYear of parentYearsByChild.get(person.id) ?? []) estimates.push(estimatedBirthYear);
    result.set(person.id, estimates.length === 0 || !estimates.some((year) => currentYear - year >= LIVING_YEARS));
  }
  return result;
}

export function livingSet(db: Db, treeId: string, clock: PrivacyClock = () => new Date()): Set<string> {
  return new Set([...isLivingMap(db, treeId, clock)].filter(([, living]) => living).map(([id]) => id));
}

function redactRef(ref: PersonRef | undefined, living: ReadonlySet<string>): PersonRef | undefined {
  if (!ref || !living.has(ref.id)) return ref;
  return { id: ref.id, name: 'Living', sex: ref.sex };
}

export function redactGraph(graph: TreeGraph, options: ShareOptions, living: ReadonlySet<string>): TreeGraph {
  for (const person of graph.people) {
    if (options.redactLiving && living.has(person.id)) {
      person.n = 'Living';
      person.g = 'Living';
      person.s = '';
      delete person.b; delete person.d; delete person.bd; delete person.dd;
      delete person.bp; delete person.dp; delete person.ph; delete person.dc;
      delete person.nu; delete person.nk; delete person.cf;
      person.lv = 1;
    }
    if (options.hideBirthDates) {
      delete person.b; delete person.d; delete person.bd; delete person.dd;
    }
    if (options.hidePlaces) { delete person.bp; delete person.dp; }
    if (options.hidePhotos) delete person.ph;
  }
  if (options.redactLiving) for (const family of graph.families) {
    if ([family.h, family.w, ...family.c].some((id) => id && living.has(id))) {
      delete family.my; delete family.md; delete family.mp;
    }
  }
  if (options.hideBirthDates) for (const family of graph.families) { delete family.my; delete family.md; }
  if (options.hidePlaces) for (const family of graph.families) delete family.mp;
  return graph;
}

export function redactDetail(detail: PersonDetail, options: ShareOptions, living: ReadonlySet<string>): PersonDetail {
  const blankLiving = options.redactLiving && living.has(detail.id);
  const livingRefs = options.redactLiving ? living : new Set<string>();
  if (blankLiving) {
    detail.xref = undefined;
    detail.given = 'Living';
    detail.surname = '';
    detail.prefix = undefined;
    detail.suffix = undefined;
    detail.nickname = undefined;
    detail.birthDate = undefined;
    detail.birthPlace = undefined;
    detail.deathDate = undefined;
    detail.deathPlace = undefined;
    detail.burialDate = undefined;
    detail.burialPlace = undefined;
    detail.confidence = undefined;
    detail.notes = undefined;
    detail.deceased = false;
    detail.events = [];
    detail.media = [];
    detail.citations = [];
    detail.recentAt = undefined;
    detail.recentKinds = undefined;
    detail.redacted = true;
  }
  detail.parents = detail.parents.map((family) => ({
    ...family,
    father: redactRef(family.father, livingRefs),
    mother: redactRef(family.mother, livingRefs),
  }));
  detail.families = detail.families.map((family) => ({
    ...family,
    spouse: redactRef(family.spouse, livingRefs),
    children: family.children.map((child) => redactRef(child, livingRefs)!),
  }));
  detail.siblings = detail.siblings.map((sibling) => redactRef(sibling, livingRefs)!);
  if (options.redactLiving) {
    detail.families = detail.families.map((family) => {
      const includesLiving = blankLiving || (family.spouse && livingRefs.has(family.spouse.id)) || family.children.some((child) => livingRefs.has(child.id));
      return includesLiving ? { ...family, marriageDate: undefined, marriagePlace: undefined, divorceDate: undefined, divorcePlace: undefined, notes: undefined } : family;
    });
  }
  if (options.hideBirthDates) {
    detail.birthDate = undefined; detail.deathDate = undefined; detail.burialDate = undefined;
    detail.events = detail.events.map((event) => ({ ...event, date: undefined }));
    detail.media = detail.media.map((item) => ({ ...item, date: undefined }));
    detail.families = detail.families.map((family) => ({ ...family, marriageDate: undefined, divorceDate: undefined }));
    detail.parents = detail.parents.map((family) => ({
      ...family,
      father: family.father ? { id: family.father.id, name: family.father.name, sex: family.father.sex } : undefined,
      mother: family.mother ? { id: family.mother.id, name: family.mother.name, sex: family.mother.sex } : undefined,
    }));
    detail.families = detail.families.map((family) => ({
      ...family,
      spouse: family.spouse ? { id: family.spouse.id, name: family.spouse.name, sex: family.spouse.sex } : undefined,
      children: family.children.map(({ id, name, sex }) => ({ id, name, sex })),
    }));
    detail.siblings = detail.siblings.map(({ id, name, sex }) => ({ id, name, sex }));
  }
  if (options.hidePlaces) {
    detail.birthPlace = undefined; detail.deathPlace = undefined; detail.burialPlace = undefined;
    detail.events = detail.events.map((event) => ({ ...event, place: undefined }));
    detail.families = detail.families.map((family) => ({ ...family, marriagePlace: undefined, divorcePlace: undefined }));
  }
  if (options.hideNotes) {
    detail.notes = undefined;
    detail.events = detail.events.map((event) => ({ ...event, note: undefined }));
    detail.families = detail.families.map((family) => ({ ...family, notes: undefined }));
  }
  detail.media = detail.media.filter((item) => (isDocumentMedia(item.mimeType, item.tags) ? !options.hideDocuments : !options.hidePhotos));
  return detail;
}
