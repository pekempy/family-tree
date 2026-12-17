import path from 'node:path';
import { eq } from 'drizzle-orm';
import type { GedNode, RawRecord } from '../../shared/types.js';
import type { Db } from '../db/client.js';
import { schema } from '../db/client.js';

interface TreeRow {
  id: string;
  name: string;
  sourceFile: string | null;
  header: string;
  rawRecords: string;
}

interface PersonRow {
  id: string;
  xref: string | null;
  given: string;
  surname: string;
  prefix: string | null;
  suffix: string | null;
  nickname: string | null;
  sex: string;
  birthDate: string | null;
  birthPlace: string | null;
  deathDate: string | null;
  deathPlace: string | null;
  deceased: number;
  burialDate: string | null;
  burialPlace: string | null;
  confidence: number | null;
  notes: string | null;
  extra: string;
}

interface FamilyRow {
  id: string;
  xref: string | null;
  husbandId: string | null;
  wifeId: string | null;
  marriageDate: string | null;
  marriagePlace: string | null;
  divorceDate: string | null;
  divorcePlace: string | null;
  notes: string | null;
  extra: string;
}

interface EventRow {
  id: string;
  personId: string | null;
  familyId: string | null;
  type: string;
  subtype: string | null;
  value: string | null;
  date: string | null;
  place: string | null;
  note: string | null;
  sortOrder: number;
  extra: string;
}

interface SourceRow {
  id: string;
  xref: string | null;
  title: string | null;
  author: string | null;
  publication: string | null;
  repository: string | null;
  extra: string;
}

interface ChildRow {
  familyId: string;
  personId: string;
  sortOrder: number;
  relation: string | null;
}

interface CitationRow {
  id: string;
  sourceId: string;
  ownerType: string;
  ownerId: string;
  context: string | null;
  page: string | null;
  extra: string;
  sortOrder: number;
}

interface EmittedCitation extends CitationRow {
  sourceXref: string;
}

interface EmitNode {
  tag: string;
  value?: string;
  xref?: string;
  children?: EmitNode[];
}

function parseJsonArray<T>(json: string | null | undefined): T[] {
  if (!json) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed as T[] : [];
  } catch {
    return [];
  }
}

function splitUnicode(value: string, maximum: number): string[] {
  if (!value) return [''];
  const chunks: string[] = [];
  let chunk = '';
  let length = 0;
  for (const character of value) {
    if (length + character.length > maximum) {
      chunks.push(chunk);
      chunk = '';
      length = 0;
    }
    chunk += character;
    length += character.length;
  }
  chunks.push(chunk);
  return chunks;
}

function emitValueLine(lines: string[], level: number, tag: string, value: string | undefined, xref?: string): void {
  const prefix = `${level} ${xref ? `@${xref}@ ` : ''}${tag}`;
  if (value === undefined) {
    if (prefix.length > 255) throw new Error(`GEDCOM line prefix exceeds 255 characters: ${tag}`);
    lines.push(prefix);
    return;
  }
  const firstPrefix = `${prefix} `;
  if (firstPrefix.length > 255) throw new Error(`GEDCOM line prefix exceeds 255 characters: ${tag}`);
  const segments = value.split('\n');
  for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex += 1) {
    const segment = segments[segmentIndex];
    const continuationTag = segmentIndex === 0 ? tag : 'CONT';
    const continuationLevel = segmentIndex === 0 ? level : level + 1;
    const linePrefix = segmentIndex === 0 ? firstPrefix : `${continuationLevel} CONT `;
    const chunks = splitUnicode(segment, 255 - linePrefix.length);
    for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex += 1) {
      if (segmentIndex === 0 && chunkIndex === 0) lines.push(`${firstPrefix}${chunks[chunkIndex]}`);
      else {
        const continuation = chunkIndex === 0 ? continuationTag : 'CONC';
        const continuationLineLevel = chunkIndex === 0 ? continuationLevel : level + 1;
        const continuationPrefix = `${continuationLineLevel} ${continuation} `;
        const suffix = chunks[chunkIndex];
        // Chunks were sized for the initial field prefix; shorten only if a longer
        // continuation prefix requires it (normally the difference is at most 5).
        if (suffix.length + continuationPrefix.length <= 255) lines.push(`${continuationPrefix}${suffix}`);
        else {
          const remainder = splitUnicode(suffix, 255 - continuationPrefix.length);
          lines.push(`${continuationPrefix}${remainder[0]}`);
          for (const part of remainder.slice(1)) lines.push(`${level + 1} CONC ${part}`);
        }
      }
    }
  }
}

function emitNode(lines: string[], level: number, node: EmitNode): void {
  emitValueLine(lines, level, node.tag, node.value, node.xref);
  for (const child of node.children ?? []) emitNode(lines, level + 1, child);
}

function nodeFromGedNode(node: GedNode): EmitNode {
  return {
    tag: node.tag,
    ...(node.value !== undefined ? { value: node.value } : {}),
    ...(node.children?.length ? { children: node.children.map(nodeFromGedNode) } : {}),
  };
}

function recordNode(record: RawRecord): EmitNode {
  return {
    tag: record.tag,
    ...(record.xref ? { xref: record.xref } : {}),
    ...(record.value !== undefined ? { value: record.value } : {}),
    ...(record.children?.length ? { children: record.children.map(nodeFromGedNode) } : {}),
  };
}

function freshXrefs(
  people: PersonRow[],
  families: FamilyRow[],
  sources: SourceRow[],
  rawRecords: RawRecord[],
): { people: Map<string, string>; families: Map<string, string>; sources: Map<string, string> } {
  const occupied = new Set<string>();
  for (const row of [...people, ...families, ...sources]) if (row.xref) occupied.add(row.xref);
  for (const row of rawRecords) if (row.xref) occupied.add(row.xref);
  const used = new Set<string>();
  let peopleNext = 1;
  let familiesNext = 1;
  let sourcesNext = 1;
  const assign = <T extends { id: string; xref: string | null }>(rows: T[], prefix: 'I' | 'F' | 'S'): Map<string, string> => {
    const output = new Map<string, string>();
    for (const row of rows) {
      let xref = row.xref ?? '';
      if (!xref || used.has(xref)) {
        let next = prefix === 'I' ? peopleNext : prefix === 'F' ? familiesNext : sourcesNext;
        do {
          xref = `${prefix}${next}`;
          next += 1;
        } while (occupied.has(xref) || used.has(xref));
        if (prefix === 'I') peopleNext = next;
        else if (prefix === 'F') familiesNext = next;
        else sourcesNext = next;
      }
      used.add(xref);
      output.set(row.id, xref);
    }
    return output;
  };
  return {
    people: assign(people, 'I'),
    families: assign(families, 'F'),
    sources: assign(sources, 'S'),
  };
}

function extraWrappers(extra: GedNode[], tag: string): GedNode[] {
  return extra.filter((node) => node.tag === tag);
}

function citationNode(citation: EmittedCitation): EmitNode {
  const children: EmitNode[] = [];
  if (citation.page) children.push({ tag: 'PAGE', value: citation.page });
  children.push(...parseJsonArray<GedNode>(citation.extra).map(nodeFromGedNode));
  return { tag: 'SOUR', value: `@${citation.sourceXref}@`, children };
}

function citationsFor(
  citations: EmittedCitation[],
  ownerType: string,
  ownerId: string,
  context?: string,
): EmittedCitation[] {
  return citations.filter((citation) => citation.ownerType === ownerType
    && citation.ownerId === ownerId
    && (context === undefined || citation.context === context));
}
function injectOwnerCitations(
  node: EmitNode,
  citations: EmittedCitation[],
  ownerType: string,
  ownerId: string,
  used: Set<string>,
): EmitNode {
  const children = (node.children ?? []).map((child) => injectOwnerCitations(child, citations, ownerType, ownerId, used));
  for (const citation of citationsFor(citations, ownerType, ownerId, node.tag)) {
    if (used.has(citation.id)) continue;
    used.add(citation.id);
    children.push(citationNode(citation));
  }
  return { ...node, ...(children.length ? { children } : {}) };
}

function rawNodeWithCitations(node: GedNode, citations: EmittedCitation[], ownerType: string, ownerId: string, used: Set<string>): EmitNode {
  const children = (node.children ?? []).map((child) => rawNodeWithCitations(child, citations, ownerType, ownerId, used));
  for (const citation of citationsFor(citations, ownerType, ownerId, node.tag)) {
    if (used.has(citation.id)) continue;
    used.add(citation.id);
    children.push(citationNode(citation));
  }
  return {
    tag: node.tag,
    ...(node.value !== undefined ? { value: node.value } : {}),
    ...(children.length ? { children } : {}),
  };
}

function extraNodes(
  extra: GedNode[],
  consumedTags: Set<string>,
  citations: EmittedCitation[],
  ownerType: string,
  ownerId: string,
  used: Set<string>,
): EmitNode[] {
  return extra.filter((node) => !consumedTags.has(node.tag))
    .map((node) => rawNodeWithCitations(node, citations, ownerType, ownerId, used));
}

function mergeWrapperChildren(extra: GedNode[], tag: string, children: EmitNode[]): EmitNode[] {
  for (const wrapper of extraWrappers(extra, tag)) {
    for (const child of wrapper.children ?? []) children.push(nodeFromGedNode(child));
  }
  return children;
}

function eventNode(event: EventRow, citations: EmittedCitation[], usedCitations: Set<string>): EmitNode {
  const extra = parseJsonArray<GedNode>(event.extra);
  const children: EmitNode[] = [];
  for (const tag of ['DATE', 'PLAC']) {
    const value = tag === 'DATE' ? event.date : event.place;
    const metadata = extra.filter((node) => node.tag === tag).flatMap((node) => node.children ?? []);
    if (value || metadata.length) children.push({ tag, ...(value ? { value } : {}), children: metadata.map(nodeFromGedNode) });
  }
  if (event.subtype || extraWrappers(extra, 'TYPE').length) {
    const typeNode: EmitNode = { tag: 'TYPE', ...(event.subtype ? { value: event.subtype } : {}), children: [] };
    mergeWrapperChildren(extra, 'TYPE', typeNode.children!);
    children.push(typeNode);
  }
  if (event.note || extraWrappers(extra, 'NOTE').length || extraWrappers(extra, 'SNOTE').length) {
    const note: EmitNode = { tag: 'NOTE', ...(event.note ? { value: event.note } : {}), children: [] };
    mergeWrapperChildren(extra, 'NOTE', note.children!);
    mergeWrapperChildren(extra, 'SNOTE', note.children!);
    children.push(note);
  }
  for (const node of extra) if (!['DATE', 'PLAC', 'TYPE', 'NOTE', 'SNOTE'].includes(node.tag)) children.push(nodeFromGedNode(node));
  return injectOwnerCitations({ tag: event.type, ...(event.value ? { value: event.value } : {}), children }, citations, 'event', event.id, usedCitations);
}
function vitalNode(
  tag: string,
  value: string | undefined,
  date: string | null,
  place: string | null,
  extra: GedNode[],
  citations: EmittedCitation[],
  ownerType: string,
  ownerId: string,
  usedCitations: Set<string>,
  always = false,
): EmitNode | null {
  const ownCitations = citationsFor(citations, ownerType, ownerId, tag);
  const exists = always || date || place || extraWrappers(extra, tag).length > 0 || ownCitations.length > 0;
  if (!exists) return null;
    const children: EmitNode[] = [];
    const wrappers = extraWrappers(extra, tag);
    const dateChildren = wrappers.flatMap((wrapper) => wrapper.children ?? []).filter((node) => node.tag === 'DATE');
    if (date || dateChildren.length) children.push({ tag: 'DATE', ...(date ? { value: date } : {}), children: dateChildren.flatMap((node) => node.children ?? []).map(nodeFromGedNode) });
    const placeChildren = wrappers.flatMap((wrapper) => wrapper.children ?? []).filter((node) => node.tag === 'PLAC');
    if (place || placeChildren.length) children.push({ tag: 'PLAC', ...(place ? { value: place } : {}), children: placeChildren.flatMap((node) => node.children ?? []).map(nodeFromGedNode) });
    for (const wrapper of wrappers) {
      for (const child of wrapper.children ?? []) if (child.tag !== 'DATE' && child.tag !== 'PLAC') children.push(nodeFromGedNode(child));
    }
  for (const citation of ownCitations) {
    if (usedCitations.has(citation.id)) continue;
    usedCitations.add(citation.id);
    children.push(citationNode(citation));
  }
  const wrapperValue = extraWrappers(extra, tag).find((wrapper) => wrapper.value !== undefined)?.value;
  return injectOwnerCitations({ tag, ...((value ?? wrapperValue) !== undefined ? { value: value ?? wrapperValue } : {}), children }, citations, ownerType, ownerId, usedCitations);
}

function nameValue(person: PersonRow): string {
  const prefix = person.prefix ? `${person.prefix} ` : '';
  const given = person.given.trim();
  const surname = person.surname.trim();
  const core = `${prefix}${given}${given && surname ? ' ' : ''}/${surname}/`;
  return person.suffix ? `${core} ${person.suffix}` : core;
}

function nameNode(person: PersonRow, extra: GedNode[], citations: EmittedCitation[], used: Set<string>): EmitNode {
  const children: EmitNode[] = [];
  if (person.given) children.push({ tag: 'GIVN', value: person.given });
  if (person.surname) children.push({ tag: 'SURN', value: person.surname });
  if (person.prefix) children.push({ tag: 'NPFX', value: person.prefix });
  if (person.suffix) children.push({ tag: 'NSFX', value: person.suffix });
  if (person.nickname) children.push({ tag: 'NICK', value: person.nickname });
  mergeWrapperChildren(extra, '_PRIMARY_NAME', children);
  for (const citation of citationsFor(citations, 'person', person.id, 'NAME')) {
    if (used.has(citation.id)) continue;
    used.add(citation.id);
    children.push(citationNode(citation));
  }
  return injectOwnerCitations({ tag: 'NAME', value: nameValue(person), children }, citations, 'person', person.id, used);
}

function extraNotes(value: string | null): EmitNode[] {
  if (!value) return [];
  return [{ tag: 'NOTE', value }];
}

/** Export a tree as UTF-8 GEDCOM 5.5.1 text without a BOM. */
export function exportGedcom(db: Db, treeId: string): string {
  const tree = db.select().from(schema.trees).where(eq(schema.trees.id, treeId)).get() as TreeRow | undefined;
  if (!tree) throw new Error(`Tree ${treeId} does not exist`);
  const people = db.select().from(schema.people).where(eq(schema.people.treeId, treeId)).all() as PersonRow[];
  const families = db.select().from(schema.families).where(eq(schema.families.treeId, treeId)).all() as FamilyRow[];
  const sources = db.select().from(schema.sources).where(eq(schema.sources.treeId, treeId)).all() as SourceRow[];
  const events = db.select().from(schema.events).where(eq(schema.events.treeId, treeId)).all() as EventRow[];
  const children = db.select().from(schema.familyChildren)
    .innerJoin(schema.families, eq(schema.familyChildren.familyId, schema.families.id))
    .where(eq(schema.families.treeId, treeId)).all().map(({ family_children: child }) => child) as ChildRow[];
  const citationsRows = db.select().from(schema.citations).where(eq(schema.citations.treeId, treeId)).all() as CitationRow[];
  const header = parseJsonArray<GedNode>(tree.header);
  const rawRecords = parseJsonArray<RawRecord>(tree.rawRecords);
  const xrefs = freshXrefs(people, families, sources, rawRecords);
  const sourceXrefById = new Map<string, string>();
  for (const source of sources) sourceXrefById.set(source.id, xrefs.sources.get(source.id)!);
  const citations: EmittedCitation[] = citationsRows.flatMap((citation) => {
    const sourceXref = sourceXrefById.get(citation.sourceId);
    return sourceXref ? [{ ...citation, sourceXref }] : [];
  });
  const usedCitations = new Set<string>();
  const personFamilies = new Map<string, string[]>();
  const childFamilies = new Map<string, Array<{ familyId: string; relation: string | null }>>();
  for (const family of families) {
    for (const spouseId of [family.husbandId, family.wifeId]) {
      if (!spouseId) continue;
      const entries = personFamilies.get(spouseId) ?? [];
      entries.push(family.id);
      personFamilies.set(spouseId, entries);
    }
  }
  for (const child of children.sort((a, b) => a.sortOrder - b.sortOrder)) {
    const entries = childFamilies.get(child.personId) ?? [];
    entries.push({ familyId: child.familyId, relation: child.relation });
    childFamilies.set(child.personId, entries);
  }
  const eventsByPerson = new Map<string, EventRow[]>();
  const eventsByFamily = new Map<string, EventRow[]>();
  for (const event of events) {
    if (event.personId) {
      const entries = eventsByPerson.get(event.personId) ?? [];
      entries.push(event);
      eventsByPerson.set(event.personId, entries);
    } else if (event.familyId) {
      const entries = eventsByFamily.get(event.familyId) ?? [];
      entries.push(event);
      eventsByFamily.set(event.familyId, entries);
    }
  }

  const lines: string[] = [];
  const sourceFile = tree.sourceFile ? path.basename(tree.sourceFile) : `${tree.name}.ged`;
  emitValueLine(lines, 0, 'HEAD', undefined);
  emitNode(lines, 1, { tag: 'SOUR', value: 'family-tree' });
  emitNode(lines, 1, { tag: 'GEDC', children: [{ tag: 'VERS', value: '5.5.1' }, { tag: 'FORM', value: 'LINEAGE-LINKED' }] });
  emitNode(lines, 1, { tag: 'CHAR', value: 'UTF-8' });
  const now = new Date();
  const date = `${String(now.getUTCDate()).padStart(2, '0')} ${now.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }).toUpperCase()} ${now.getUTCFullYear()}`;
  emitNode(lines, 1, { tag: 'DATE', value: date, children: [{ tag: 'TIME', value: new Date().toISOString().slice(11, 19) }] });
  emitNode(lines, 1, { tag: 'FILE', value: sourceFile });
  for (const node of header) if (node.tag !== 'DATE') emitNode(lines, 1, nodeFromGedNode(node));

  for (const raw of rawRecords.filter((record) => record.tag === 'SUBM')) emitNode(lines, 0, recordNode(raw));

  const personExtraById = new Map(people.map((person) => [person.id, parseJsonArray<GedNode>(person.extra)]));
  const familyExtraById = new Map(families.map((family) => [family.id, parseJsonArray<GedNode>(family.extra)]));
  for (const person of people) {
    const personXref = xrefs.people.get(person.id)!;
    const extra = personExtraById.get(person.id) ?? [];
    const sexNode: EmitNode = { tag: 'SEX', value: person.sex || 'U', children: [] };
    mergeWrapperChildren(extra, 'SEX', sexNode.children!);
    const generated: EmitNode[] = [nameNode(person, extra, citations, usedCitations), sexNode];
    for (const parent of childFamilies.get(person.id) ?? []) {
      const familyXref = xrefs.families.get(parent.familyId);
      if (!familyXref) continue;
      const child: EmitNode[] = [];
      if (parent.relation) child.push({ tag: 'PEDI', value: parent.relation.toUpperCase() });
      mergeWrapperChildren(extra, 'FAMC', child);
      generated.push({ tag: 'FAMC', value: `@${familyXref}@`, children: child });
    }
    for (const familyId of personFamilies.get(person.id) ?? []) {
      const familyXref = xrefs.families.get(familyId);
      if (familyXref) {
        const spouse: EmitNode = { tag: 'FAMS', value: `@${familyXref}@`, children: [] };
        mergeWrapperChildren(extra, 'FAMS', spouse.children!);
        generated.push(spouse);
      }
    }
    const vitalBirt = vitalNode('BIRT', undefined, person.birthDate, person.birthPlace, extra, citations, 'person', person.id, usedCitations);
    const hasDeat = extraWrappers(extra, 'DEAT').length > 0;
    const hasBurial = extraWrappers(extra, 'BURI').length > 0;
    const vitalDeat = vitalNode('DEAT', person.deceased && !person.deathDate && !person.deathPlace && !hasDeat ? 'Y' : undefined,
      person.deathDate, person.deathPlace, extra, citations, 'person', person.id, usedCitations,
      hasDeat || (Boolean(person.deceased) && !hasBurial));
    const vitalBuri = vitalNode('BURI', undefined, person.burialDate, person.burialPlace, extra, citations, 'person', person.id, usedCitations);
    if (vitalBirt) generated.push(vitalBirt);
    if (vitalDeat) generated.push(vitalDeat);
    if (vitalBuri) generated.push(vitalBuri);
    const ownedEvents = (eventsByPerson.get(person.id) ?? []).sort((a, b) => a.sortOrder - b.sortOrder);
    for (const event of ownedEvents) generated.push(eventNode(event, citations, usedCitations));
    const personNotes = extraNotes(person.notes);
    for (const note of personNotes) {
      const noteChildren: EmitNode[] = [];
      mergeWrapperChildren(extra, 'NOTE', noteChildren);
      mergeWrapperChildren(extra, 'SNOTE', noteChildren);
      if (noteChildren.length) note.children = noteChildren;
    }
    if (person.confidence !== null) generated.push({ tag: '_CONF', value: String(person.confidence) });
    generated.push(...personNotes);
    const consumed = new Set(['_PRIMARY_NAME', 'BIRT', 'DEAT', 'BURI', 'FAMC', 'SEX', 'FAMS', 'NOTE', 'SNOTE', '_CONF']);
    generated.push(...extraNodes(extra, consumed, citations, 'person', person.id, usedCitations));
    const personRecord = injectOwnerCitations({ tag: 'INDI', xref: personXref, children: generated }, citations, 'person', person.id, usedCitations);
    for (const citation of citationsFor(citations, 'person', person.id)) {
      if (!usedCitations.has(citation.id)) {
        usedCitations.add(citation.id);
        personRecord.children!.push(citationNode(citation));
      }
    }
    emitNode(lines, 0, personRecord);
  }

  for (const family of families) {
    const familyXref = xrefs.families.get(family.id)!;
    const extra = familyExtraById.get(family.id) ?? [];
    const generated: EmitNode[] = [];
    if (family.husbandId && xrefs.people.has(family.husbandId)) {
      const husband: EmitNode = { tag: 'HUSB', value: `@${xrefs.people.get(family.husbandId)}@`, children: [] };
      mergeWrapperChildren(extra, 'HUSB', husband.children!);
      generated.push(husband);
    }
    if (family.wifeId && xrefs.people.has(family.wifeId)) {
      const wife: EmitNode = { tag: 'WIFE', value: `@${xrefs.people.get(family.wifeId)}@`, children: [] };
      mergeWrapperChildren(extra, 'WIFE', wife.children!);
      generated.push(wife);
    }
    const familyChildren = children.filter((child) => child.familyId === family.id).sort((a, b) => a.sortOrder - b.sortOrder);
    for (const child of familyChildren) {
      const childXref = xrefs.people.get(child.personId);
      if (childXref) {
        const childNode: EmitNode = { tag: 'CHIL', value: `@${childXref}@`, children: [] };
        mergeWrapperChildren(extra, 'CHIL', childNode.children!);
        generated.push(childNode);
      }
    }
    const marriage = vitalNode('MARR', undefined, family.marriageDate, family.marriagePlace, extra, citations, 'family', family.id, usedCitations);
    const divorce = vitalNode('DIV', undefined, family.divorceDate, family.divorcePlace, extra, citations, 'family', family.id, usedCitations);
    if (marriage) generated.push(marriage);
    if (divorce) generated.push(divorce);
    for (const event of (eventsByFamily.get(family.id) ?? []).sort((a, b) => a.sortOrder - b.sortOrder)) {
      generated.push(eventNode(event, citations, usedCitations));
    }
    const familyNotes = extraNotes(family.notes);
    for (const note of familyNotes) {
      const noteChildren: EmitNode[] = [];
      mergeWrapperChildren(extra, 'NOTE', noteChildren);
      mergeWrapperChildren(extra, 'SNOTE', noteChildren);
      if (noteChildren.length) note.children = noteChildren;
    }
    generated.push(...familyNotes);
    const familyCitations = citationsFor(citations, 'family', family.id, 'FAM');
    for (const citation of familyCitations) {
      if (usedCitations.has(citation.id)) continue;
      usedCitations.add(citation.id);
      generated.push(citationNode(citation));
    }
    const consumed = new Set(['MARR', 'DIV', 'HUSB', 'WIFE', 'CHIL', 'NOTE', 'SNOTE']);
    generated.push(...extraNodes(extra, consumed, citations, 'family', family.id, usedCitations));
    const familyRecord = injectOwnerCitations({ tag: 'FAM', xref: familyXref, children: generated }, citations, 'family', family.id, usedCitations);
    for (const citation of citationsFor(citations, 'family', family.id)) {
      if (!usedCitations.has(citation.id)) {
        usedCitations.add(citation.id);
        familyRecord.children!.push(citationNode(citation));
      }
    }
    emitNode(lines, 0, familyRecord);
  }

  for (const source of sources) {
    const sourceXref = xrefs.sources.get(source.id)!;
    const nodes: EmitNode[] = [];
    if (source.title) nodes.push({ tag: 'TITL', value: source.title });
    if (source.author) nodes.push({ tag: 'AUTH', value: source.author });
    if (source.publication) nodes.push({ tag: 'PUBL', value: source.publication });
    if (source.repository) {
      const repositoryRaw = /^@[^@]+@$/.test(source.repository) ? source.repository : undefined;
      const rawRepository = rawRecords.find((record) => record.tag === 'REPO' && record.xref && record.children?.some((node) => node.tag === 'NAME' && node.value === source.repository));
      nodes.push({ tag: 'REPO', value: repositoryRaw ?? (rawRepository?.xref ? `@${rawRepository.xref}@` : source.repository) });
    }
    nodes.push(...parseJsonArray<GedNode>(source.extra).map(nodeFromGedNode));
    emitValueLine(lines, 0, 'SOUR', undefined, sourceXref);
    for (const node of nodes) emitNode(lines, 1, node);
  }

  for (const raw of rawRecords.filter((record) => record.tag !== 'SUBM')) emitNode(lines, 0, recordNode(raw));
  emitValueLine(lines, 0, 'TRLR', undefined);
  return `${lines.join('\n')}\n`;
}
