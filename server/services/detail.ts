import { and, asc, desc, eq, inArray, or } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { schema } from '../db/client.js';
import type { CitationDTO, EventDTO, MediaDTO, PersonDetail, PersonRef, ShareOptions } from '../../shared/types.js';
import { livingSet, redactDetail, type PrivacyClock } from './privacy.js';

const EVENT_LABELS: Record<string, string> = {
  RESI: 'Residence', CENS: 'Census', BAPM: 'Baptism', CHR: 'Christening', OCCU: 'Occupation',
  EVEN: 'Event', _MILT: 'Military service', EDUC: 'Education', EMIG: 'Emigration', IMMI: 'Immigration',
  NATU: 'Naturalization', PROP: 'Property', RELI: 'Religion', RETI: 'Retirement', WILL: 'Will',
};

export function buildPersonDetail(db: Db, personId: string, redact?: ShareOptions, clock?: PrivacyClock): PersonDetail {
  const { people, events, media, citations, sources, families, familyChildren } = schema;
  const person = db.select().from(people).where(eq(people.id, personId)).get();
  if (!person) throw new Error('Person not found');
  const eventRows = db.select().from(events).where(eq(events.personId, personId)).orderBy(asc(events.sortOrder)).all();
  const mediaRows = db.select().from(media).where(eq(media.personId, personId))
    .orderBy(desc(media.isPrimary), asc(media.sortOrder)).all();
  const parentRows = db.select({ family: families, relation: familyChildren.relation })
    .from(familyChildren).innerJoin(families, eq(familyChildren.familyId, families.id))
    .where(eq(familyChildren.personId, personId)).all();
  const spouseRows = db.select().from(families)
    .where(or(eq(families.husbandId, personId), eq(families.wifeId, personId))).all();

  const parentFamilyIds = parentRows.map((row) => row.family.id);
  const spouseFamilyIds = spouseRows.map((row) => row.id);
  const parentFamilyIdSet = new Set(parentFamilyIds);
  const spouseFamilyIdSet = new Set(spouseFamilyIds);
  const relevantFamilyIds = [...new Set([...parentFamilyIds, ...spouseFamilyIds])];
  const childRows = relevantFamilyIds.length
    ? db.select({ familyId: familyChildren.familyId, personId: familyChildren.personId, sortOrder: familyChildren.sortOrder, relation: familyChildren.relation })
      .from(familyChildren).where(inArray(familyChildren.familyId, relevantFamilyIds)).orderBy(asc(familyChildren.sortOrder)).all()
    : [];
  const childrenByFamily = new Map<string, string[]>();
  for (const row of childRows) {
    let children = childrenByFamily.get(row.familyId);
    if (!children) childrenByFamily.set(row.familyId, children = []);
    children.push(row.personId);
  }
  const siblingIds = new Set(childRows.filter((row) => parentFamilyIdSet.has(row.familyId) && row.personId !== personId).map((row) => row.personId));
  const referenceIds = new Set<string>();
  for (const row of parentRows) {
    if (row.family.husbandId) referenceIds.add(row.family.husbandId);
    if (row.family.wifeId) referenceIds.add(row.family.wifeId);
  }
  for (const row of spouseRows) {
    const spouseId = row.husbandId === personId ? row.wifeId : row.husbandId;
    if (spouseId) referenceIds.add(spouseId);
  }
  for (const row of childRows) if (spouseFamilyIdSet.has(row.familyId)) referenceIds.add(row.personId);
  for (const id of siblingIds) referenceIds.add(id);
  const referenceRows = referenceIds.size
    ? db.select().from(people).where(inArray(people.id, [...referenceIds])).all()
    : [];
  const refMap = new Map<string, PersonRef>();
  for (const row of referenceRows) {
    refMap.set(row.id, {
      id: row.id,
      name: [row.given, row.surname].filter(Boolean).join(' ').trim() || row.nickname || 'Unknown',
      sex: row.sex === 'M' || row.sex === 'F' ? row.sex : 'U',
      ...(row.birthYear !== null ? { birthYear: row.birthYear } : {}),
      ...(row.deathYear !== null ? { deathYear: row.deathYear } : {}),
    });
  }
  const ref = (id: string | null): PersonRef | undefined => id ? refMap.get(id) : undefined;

  const eventDtos: EventDTO[] = eventRows.map((event) => ({
    id: event.id,
    type: event.type,
    label: EVENT_LABELS[event.type] ?? event.subtype ?? event.type,
    ...(event.subtype ? { subtype: event.subtype } : {}),
    ...(event.value ? { value: event.value } : {}),
    ...(event.date ? { date: event.date } : {}),
    ...(event.place ? { place: event.place } : {}),
    ...(event.note ? { note: event.note } : {}),
  }));
  const mediaDtos: MediaDTO[] = mediaRows.map((item) => ({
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
  }));
  const parentDtos = parentRows.map(({ family, relation }) => ({
    familyId: family.id,
    ...(ref(family.husbandId) ? { father: ref(family.husbandId) } : {}),
    ...(ref(family.wifeId) ? { mother: ref(family.wifeId) } : {}),
    ...(relation ? { relation } : {}),
  }));
  const spouseDtos = spouseRows.map((family) => ({
    familyId: family.id,
    ...(ref(family.husbandId === personId ? family.wifeId : family.husbandId) ? { spouse: ref(family.husbandId === personId ? family.wifeId : family.husbandId) } : {}),
    ...(family.marriageDate ? { marriageDate: family.marriageDate } : {}),
    ...(family.marriagePlace ? { marriagePlace: family.marriagePlace } : {}),
    ...(family.divorceDate ? { divorceDate: family.divorceDate } : {}),
    ...(family.divorcePlace ? { divorcePlace: family.divorcePlace } : {}),
    ...(family.notes ? { notes: family.notes } : {}),
    children: (childrenByFamily.get(family.id) ?? []).map((id) => ref(id)).filter((item): item is PersonRef => Boolean(item)),
  }));

  const sourceCitations = (ownerType: string, ownerIds: string[]) => ownerIds.length
    ? db.select({ citation: citations, source: sources }).from(citations)
      .innerJoin(sources, eq(citations.sourceId, sources.id))
      .where(and(eq(citations.ownerType, ownerType), inArray(citations.ownerId, ownerIds)))
      .orderBy(asc(citations.sortOrder)).all()
    : [];
  const citationRows = [
    ...sourceCitations('person', [personId]),
    ...sourceCitations('event', eventRows.map((event) => event.id)),
  ];
  const citationDtos: CitationDTO[] = citationRows.map(({ citation, source }) => ({
    id: citation.id,
    sourceId: citation.sourceId,
    ...(source.title ? { sourceTitle: source.title } : {}),
    ...(source.author ? { author: source.author } : {}),
    ...(source.publication ? { publication: source.publication } : {}),
    ...(citation.page ? { page: citation.page } : {}),
    ...(citation.context ? { context: citation.context } : {}),
  }));

  const detail: PersonDetail = {
    id: person.id,
    treeId: person.treeId,
    ...(person.xref ? { xref: person.xref } : {}),
    given: person.given,
    surname: person.surname,
    ...(person.prefix ? { prefix: person.prefix } : {}),
    ...(person.suffix ? { suffix: person.suffix } : {}),
    ...(person.nickname ? { nickname: person.nickname } : {}),
    sex: person.sex === 'M' || person.sex === 'F' ? person.sex : 'U',
    ...(person.birthDate ? { birthDate: person.birthDate } : {}),
    ...(person.birthPlace ? { birthPlace: person.birthPlace } : {}),
    ...(person.deathDate ? { deathDate: person.deathDate } : {}),
    ...(person.deathPlace ? { deathPlace: person.deathPlace } : {}),
    deceased: Boolean(person.deceased),
    ...(person.burialDate ? { burialDate: person.burialDate } : {}),
    ...(person.burialPlace ? { burialPlace: person.burialPlace } : {}),
    ...(person.notes ? { notes: person.notes } : {}),
    events: eventDtos,
    media: mediaDtos,
    citations: citationDtos,
    parents: parentDtos,
    families: spouseDtos,
    siblings: [...siblingIds].map((id) => refMap.get(id)).filter((item): item is PersonRef => Boolean(item)),
  };
  if (redact) redactDetail(detail, redact, redact.redactLiving ? livingSet(db, person.treeId, clock) : new Set<string>());
  return detail;
}
