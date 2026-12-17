import fs from 'node:fs';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import type { GedNode, ImportMode, ImportResult, RawRecord } from '../../shared/types.js';
import { parseYear } from '../../shared/dates.js';
import { parseConfidenceFromNotes } from '../../shared/confidence.js';
import { schema } from '../db/client.js';
import type { DbHandle } from '../db/client.js';
import { newId } from '../util/ids.js';
import { createBackup } from '../services/backup.js';
import { decodeGedcom, parseGedcom, type GedRecord, type GedcomDocument } from './parser.js';

const PERSON_EVENT_TAGS = new Set([
  'RESI', 'CENS', 'BAPM', 'CHR', 'OCCU', 'EVEN', '_MILT', 'EMIG', 'IMMI', 'NATU', 'PROB', 'WILL', 'FACT',
]);
const FAMILY_EVENT_TAGS = new Set(['ENGA', 'MARB', 'MARC', 'MARL', 'MARS', 'EVEN', '_MSER']);
const VITAL_PERSON_TAGS = new Set(['BIRT', 'DEAT', 'BURI']);
const VITAL_FAMILY_TAGS = new Set(['MARR', 'DIV']);
const NAME_FIELD_TAGS = new Set(['GIVN', 'SURN', 'NPFX', 'NSFX', 'NICK']);
const PERSON_EVENT_FIELDS = new Set(['TYPE', 'DATE', 'PLAC', 'NOTE', 'SOUR']);
const FAMILY_EVENT_FIELDS = new Set(['TYPE', 'DATE', 'PLAC', 'NOTE', 'SOUR']);
const SQLITE_VARIABLE_LIMIT = 32766;

type OwnerType = 'person' | 'family' | 'event';
type Scalar = string | number | null | undefined;

interface PersonData {
  xref: string;
  given: string;
  surname: string;
  prefix: string | null;
  suffix: string | null;
  nickname: string | null;
  sex: 'M' | 'F' | 'U';
  birthDate: string | null;
  birthPlace: string | null;
  birthYear: number | null;
  deathDate: string | null;
  deathPlace: string | null;
  deathYear: number | null;
  deceased: number;
  burialDate: string | null;
  burialPlace: string | null;
  confidence: number | null;
  notes: string | null;
  extra: GedNode[];
  events: EventData[];
}

interface FamilyChildData {
  personXref: string;
  sortOrder: number;
  relation: string | null;
}

interface FamilyData {
  xref: string;
  husbandXref: string | null;
  wifeXref: string | null;
  marriageDate: string | null;
  marriagePlace: string | null;
  marriageYear: number | null;
  divorceDate: string | null;
  divorcePlace: string | null;
  notes: string | null;
  extra: GedNode[];
  children: FamilyChildData[];
  events: EventData[];
}

interface EventData {
  key: string;
  ownerType: 'person' | 'family';
  ownerXref: string;
  type: string;
  subtype: string | null;
  value: string | null;
  date: string | null;
  year: number | null;
  place: string | null;
  note: string | null;
  sortOrder: number;
  extra: GedNode[];
}

interface SourceData {
  xref: string;
  title: string | null;
  author: string | null;
  publication: string | null;
  repository: string | null;
  extra: GedNode[];
}

interface CitationData {
  sourceXref: string;
  ownerType: OwnerType;
  ownerKey: string;
  context: string;
  page: string | null;
  extra: GedNode[];
  sortOrder: number;
}

interface ParsedTree {
  header: GedNode[];
  rawRecords: RawRecord[];
  people: PersonData[];
  families: FamilyData[];
  sources: SourceData[];
  citations: CitationData[];
  warnings: string[];
  headTreeName?: string;
}

interface ExistingPerson {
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
  birthYear: number | null;
  deathDate: string | null;
  deathPlace: string | null;
  deathYear: number | null;
  deceased: number;
  burialDate: string | null;
  burialPlace: string | null;
  confidence: number | null;
  notes: string | null;
  extra: string;
  createdAt: number;
  updatedAt: number;
}

interface ExistingFamily {
  id: string;
  xref: string | null;
  husbandId: string | null;
  wifeId: string | null;
  marriageDate: string | null;
  marriagePlace: string | null;
  marriageYear: number | null;
  divorceDate: string | null;
  divorcePlace: string | null;
  notes: string | null;
  extra: string;
  createdAt: number;
  updatedAt: number;
}

interface ExistingSource {
  id: string;
  xref: string | null;
  title: string | null;
  author: string | null;
  publication: string | null;
  repository: string | null;
  extra: string;
}

interface ExistingEvent {
  id: string;
  personId: string | null;
  familyId: string | null;
  type: string;
  subtype: string | null;
  value: string | null;
  date: string | null;
  year: number | null;
  place: string | null;
  note: string | null;
  sortOrder: number;
  extra: string;
}

interface ExistingChild {
  familyId: string;
  personId: string;
  sortOrder: number;
  relation: string | null;
}

interface ExistingCitation {
  sourceId: string;
  ownerType: string;
  ownerId: string;
  context: string | null;
  page: string | null;
}

interface ExistingMedia {
  id: string;
  treeId: string;
  personId: string;
  filename: string;
  thumbFilename: string;
  mimeType: string;
  width: number | null;
  height: number | null;
  size: number | null;
  caption: string | null;
  date: string | null;
  tags: string;
  originalName: string | null;
  isPrimary: number;
  sortOrder: number;
  createdAt: number;
}

function childrenOf(node: GedRecord | GedNode): GedNode[] {
  return node.children ?? [];
}

function firstChild(node: GedRecord | GedNode, tag: string): GedNode | undefined {
  return childrenOf(node).find((child) => child.tag === tag);
}

function allChildren(node: GedRecord | GedNode, tag: string): GedNode[] {
  return childrenOf(node).filter((child) => child.tag === tag);
}

function nodeValue(node: GedNode | undefined): string | null {
  return node?.value ?? null;
}

function pointerValue(value?: string): string | null {
  if (!value || value.toUpperCase() === '@VOID@') return null;
  const match = /^@([^@]+)@$/.exec(value.trim());
  return match?.[1] ?? null;
}

function cleanNodes(nodes: GedNode[], excluded: Set<string> = new Set()): GedNode[] {
  const result: GedNode[] = [];
  for (const original of nodes) {
    if (excluded.has(original.tag)) continue;
    const node: GedNode = { tag: original.tag };
    if (original.value !== undefined) node.value = original.value;
    if (original.children?.length) {
      const nested = cleanNodes(original.children);
      if (nested.length) node.children = nested;
    }
    result.push(node);
  }
  return result;
}

function stripCitations(node: GedNode): GedNode {
  const result: GedNode = { tag: node.tag };
  if (node.value !== undefined) result.value = node.value;
  const children = node.children?.filter((child) => child.tag !== 'SOUR').map(stripCitations);
  if (children?.length) result.children = children;
  return result;
}

function cleanNodesWithoutCitations(nodes: GedNode[], excluded: Set<string> = new Set()): GedNode[] {
  return cleanNodes(nodes, excluded).map(stripCitations);
}

/** Input is not a GEDCOM file; callers should report it as a bad request. */
export class GedcomFormatError extends Error {}

function parseName(value: string | null): { given: string; surname: string; suffix: string | null } {
  if (!value) return { given: '', surname: '', suffix: null };
  const match = /^([^/]*?)\/([^/]*?)\/(.*)$/.exec(value);
  if (!match) return { given: value.trim(), surname: '', suffix: null };
  return {
    given: match[1].trim(),
    surname: match[2].trim(),
    suffix: match[3].trim() || null,
  };
}

function readVital(node: GedNode | undefined): { date: string | null; place: string | null; year: number | null } {
  const date = nodeValue(node && firstChild(node, 'DATE'));
  const place = nodeValue(node && firstChild(node, 'PLAC'));
  return { date, place, year: parseYear(date) ?? null };
}
function fieldMetadata(node: GedNode, tag: string): GedNode[] {
  const metadata = node.children?.filter((child) => child.tag === tag).flatMap((child) => child.children ?? []) ?? [];
  return metadata.length ? [{ tag, children: cleanNodesWithoutCitations(metadata) }] : [];
}

function relationFromFamc(node: GedNode): string | null {
  const relation = nodeValue(firstChild(node, 'PEDI'))
    ?? nodeValue(firstChild(node, '_FREL'))
    ?? nodeValue(firstChild(node, '_MREL'));
  return relation?.toLowerCase() ?? null;
}

function parseRecordTree(doc: GedcomDocument): ParsedTree {
  const records = doc.records;
  const head = records.find((record) => record.tag === 'HEAD');
  const individualRecords = records.filter((record) => record.tag === 'INDI');
  const familyRecords = records.filter((record) => record.tag === 'FAM');
  if (!head || (individualRecords.length === 0 && familyRecords.length === 0)) {
    throw new GedcomFormatError('Unparseable GEDCOM: expected a HEAD and at least one INDI or FAM record');
  }

  const warnings = [...doc.warnings];
  const repositories = new Map<string, string>();
  const noteText = new Map<string, string>();
  for (const record of records) {
    if (!record.xref) continue;
    if (record.tag === 'REPO') {
      const name = nodeValue(firstChild(record, 'NAME'));
      if (name) repositories.set(record.xref, name);
    } else if (record.tag === 'NOTE' || record.tag === 'SNOTE') {
      noteText.set(record.xref, record.value ?? '');
    }
  }

  const sourceRecords = records.filter((record) => record.tag === 'SOUR');
  const sources: SourceData[] = sourceRecords.map((record) => {
    const repoPointer = pointerValue(nodeValue(firstChild(record, 'REPO')) ?? undefined);
    const repoRaw = nodeValue(firstChild(record, 'REPO'));
    const repository = repoPointer ? repositories.get(repoPointer) ?? repoRaw : repoRaw;
    return {
      xref: record.xref ?? '',
      title: nodeValue(firstChild(record, 'TITL')),
      author: nodeValue(firstChild(record, 'AUTH')),
      publication: nodeValue(firstChild(record, 'PUBL')),
      repository,
      extra: cleanNodes(childrenOf(record), new Set(['TITL', 'AUTH', 'PUBL', 'REPO'])),
    };
  });

  const sourceXrefs = new Set(sourceRecords.flatMap((record) => record.xref ? [record.xref] : []));
  const people: PersonData[] = [];
  const families: FamilyData[] = [];
  const citations: CitationData[] = [];
  let eventSequence = 0;
  const citationOrder = new Map<string, number>();

  const addCitation = (sourceNode: GedNode, ownerType: OwnerType, ownerKey: string, context: string): void => {
    const sourceXref = pointerValue(sourceNode.value ?? undefined);
    if (!sourceXref) return;
    if (!sourceXrefs.has(sourceXref)) {
      warnings.push(`Unresolved SOUR pointer @${sourceXref}@ in ${context}`);
      return;
    }
    const orderKey = `${ownerType}:${ownerKey}`;
    const sortOrder = citationOrder.get(orderKey) ?? 0;
    citationOrder.set(orderKey, sortOrder + 1);
    citations.push({
      sourceXref,
      ownerType,
      ownerKey,
      context,
      page: nodeValue(firstChild(sourceNode, 'PAGE')),
      extra: cleanNodes(childrenOf(sourceNode), new Set(['PAGE'])),
      sortOrder,
    });
  };

  const collectNestedCitations = (node: GedNode, ownerType: OwnerType, ownerKey: string): void => {
    for (const child of childrenOf(node)) {
      if (child.tag === 'SOUR') addCitation(child, ownerType, ownerKey, node.tag);
      else collectNestedCitations(child, ownerType, ownerKey);
    }
  };

  const inlineNote = (node: GedNode, tag: string): string | null => {
    const parts: string[] = [];
    for (const note of allChildren(node, tag)) {
      const pointer = pointerValue(note.value ?? undefined);
      if (pointer) {
        const resolved = noteText.get(pointer);
        if (resolved === undefined) warnings.push(`Unresolved ${tag} pointer @${pointer}@`);
        else parts.push(resolved);
      } else if (note.value) parts.push(note.value);
    }
    return parts.length ? parts.join('\n') : null;
  };

  for (const record of individualRecords) {
    const xref = record.xref ?? '';
    const nameNodes = allChildren(record, 'NAME');
    const firstName = nameNodes[0];
    const parsedName = parseName(firstName?.value ?? null);
    const getNameValue = (tag: string): string | null => nodeValue(firstName && firstChild(firstName, tag));
    const birth = readVital(firstChild(record, 'BIRT'));
    const death = readVital(firstChild(record, 'DEAT'));
    const burial = readVital(firstChild(record, 'BURI'));
    const person: PersonData = {
      xref,
      given: getNameValue('GIVN') ?? parsedName.given,
      surname: getNameValue('SURN') ?? parsedName.surname,
      prefix: getNameValue('NPFX'),
      suffix: getNameValue('NSFX') ?? parsedName.suffix,
      nickname: getNameValue('NICK'),
      sex: (nodeValue(firstChild(record, 'SEX')) ?? 'U').toUpperCase() === 'M'
        ? 'M'
        : (nodeValue(firstChild(record, 'SEX')) ?? '').toUpperCase() === 'F' ? 'F' : 'U',
      birthDate: birth.date,
      birthPlace: birth.place,
      birthYear: birth.year,
      deathDate: death.date,
      deathPlace: death.place,
      deathYear: death.year,
      deceased: firstChild(record, 'DEAT') || firstChild(record, 'BURI') ? 1 : 0,
      burialDate: burial.date,
      burialPlace: burial.place,
      confidence: (() => {
        const raw = nodeValue(firstChild(record, '_CONF'));
        const parsed = raw ? Number.parseInt(raw, 10) : NaN;
        if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 10) return parsed;
        return parseConfidenceFromNotes(inlineNote(record, 'NOTE') ?? inlineNote(record, 'SNOTE'));
      })(),
      notes: inlineNote(record, 'NOTE') ?? inlineNote(record, 'SNOTE'),
      extra: [],
      events: [],
    };

    for (const child of childrenOf(record)) {
      if (child.tag === 'SOUR') addCitation(child, 'person', xref, 'INDI');
      else if (child.tag === 'NAME') {
        collectNestedCitations(child, 'person', xref);
        if (child === firstName) {
          const extras = cleanNodesWithoutCitations(childrenOf(child), new Set([...NAME_FIELD_TAGS, 'SOUR']));
          if (extras.length) person.extra.push({ tag: '_PRIMARY_NAME', children: extras });
        } else {
          person.extra.push(stripCitations(child));
        }
      } else if (VITAL_PERSON_TAGS.has(child.tag)) {
        collectNestedCitations(child, 'person', xref);
        const extras = [
          ...fieldMetadata(child, 'DATE'),
          ...fieldMetadata(child, 'PLAC'),
          ...cleanNodesWithoutCitations(childrenOf(child), new Set(['DATE', 'PLAC', 'SOUR'])),
        ];
        if (extras.length || child.value !== undefined) person.extra.push({ tag: child.tag, ...(child.value !== undefined ? { value: child.value } : {}), ...(extras.length ? { children: extras } : {}) });
      } else if (child.tag === 'NOTE' || child.tag === 'SNOTE' || child.tag === 'SEX' || child.tag === 'FAMS' || child.tag === '_CONF') {
        collectNestedCitations(child, 'person', xref);
        const extras = cleanNodesWithoutCitations(childrenOf(child), new Set(['SOUR']));
        if (extras.length) person.extra.push({ tag: child.tag, children: extras });
      } else if (child.tag === 'FAMC') {
        collectNestedCitations(child, 'person', xref);
        const extras = cleanNodesWithoutCitations(childrenOf(child), new Set(['PEDI', 'SOUR']));
        if (extras.length) person.extra.push({ tag: 'FAMC', children: extras });
      } else if (isPersonEvent(child)) {
        const event: EventData = parseEvent(child, 'person', xref, `e${eventSequence++}`, person.events.length, inlineNote);
        person.events.push(event);
        collectNestedCitations(child, 'event', event.key);
      } else {
        collectNestedCitations(child, 'person', xref);
        person.extra.push(stripCitations(child));
      }
    }
    people.push(person);
  }

  for (const record of familyRecords) {
    const xref = record.xref ?? '';
    const marriage = readVital(firstChild(record, 'MARR'));
    const divorce = readVital(firstChild(record, 'DIV'));
    const family: FamilyData = {
      xref,
      husbandXref: pointerValue(nodeValue(firstChild(record, 'HUSB')) ?? undefined),
      wifeXref: pointerValue(nodeValue(firstChild(record, 'WIFE')) ?? undefined),
      marriageDate: marriage.date,
      marriagePlace: marriage.place,
      marriageYear: marriage.year,
      divorceDate: divorce.date,
      divorcePlace: divorce.place,
      notes: inlineNote(record, 'NOTE') ?? inlineNote(record, 'SNOTE'),
      extra: [],
      children: [],
      events: [],
    };

    let childOrder = 0;
    for (const child of childrenOf(record)) {
      if (child.tag === 'CHIL') {
        collectNestedCitations(child, 'family', xref);
        const childXref = pointerValue(child.value);
        if (childXref) family.children.push({ personXref: childXref, sortOrder: childOrder++, relation: null });
        const extras = cleanNodesWithoutCitations(childrenOf(child), new Set(['SOUR']));
        if (extras.length) family.extra.push({ tag: 'CHIL', children: extras });
      } else if (child.tag === 'SOUR') {
        addCitation(child, 'family', xref, 'FAM');
      } else if (VITAL_FAMILY_TAGS.has(child.tag)) {
        collectNestedCitations(child, 'family', xref);
        const extras = [
          ...fieldMetadata(child, 'DATE'),
          ...fieldMetadata(child, 'PLAC'),
          ...cleanNodesWithoutCitations(childrenOf(child), new Set(['DATE', 'PLAC', 'SOUR'])),
        ];
        family.extra.push({ tag: child.tag, ...(child.value !== undefined ? { value: child.value } : {}), ...(extras.length ? { children: extras } : {}) });
      } else if (child.tag === 'NOTE' || child.tag === 'SNOTE' || child.tag === 'HUSB' || child.tag === 'WIFE') {
        collectNestedCitations(child, 'family', xref);
        const extras = cleanNodesWithoutCitations(childrenOf(child), new Set(['SOUR']));
        if (extras.length) family.extra.push({ tag: child.tag, children: extras });
      } else if (isFamilyEvent(child)) {
        const event = parseEvent(child, 'family', xref, `e${eventSequence++}`, family.events.length, inlineNote);
        family.events.push(event);
        collectNestedCitations(child, 'event', event.key);
      } else {
        collectNestedCitations(child, 'family', xref);
        family.extra.push(stripCitations(child));
      }
    }
    families.push(family);
  }

  const personXrefs = new Set(people.map((person) => person.xref));
  const familyByXref = new Map<string, FamilyData>();
  const personByXref = new Map<string, PersonData>();
  for (const family of families) if (!familyByXref.has(family.xref)) familyByXref.set(family.xref, family);
  for (const person of people) if (!personByXref.has(person.xref)) personByXref.set(person.xref, person);

  for (const family of families) {
    if (family.husbandXref && !personXrefs.has(family.husbandXref)) {
      warnings.push(`Unresolved HUSB pointer @${family.husbandXref}@ in family @${family.xref}@`);
      family.husbandXref = null;
    }
    if (family.wifeXref && !personXrefs.has(family.wifeXref)) {
      warnings.push(`Unresolved WIFE pointer @${family.wifeXref}@ in family @${family.xref}@`);
      family.wifeXref = null;
    }
    family.children = family.children.filter((child) => {
      if (personXrefs.has(child.personXref)) return true;
      warnings.push(`Unresolved CHIL pointer @${child.personXref}@ in family @${family.xref}@`);
      return false;
    });
  }

  for (const record of individualRecords) {
    const personXref = record.xref ?? '';
    const person = personByXref.get(personXref);
    if (!person) continue;
    for (const familyNode of childrenOf(record).filter((node) => node.tag === 'FAMC')) {
      const familyXref = pointerValue(familyNode.value);
      if (!familyXref) continue;
      const family = familyByXref.get(familyXref);
      if (!family) {
        warnings.push(`Unresolved FAMC pointer @${familyXref}@ for person @${personXref}@`);
        continue;
      }
      if (!family.children.some((child) => child.personXref === personXref)) {
        family.children.push({ personXref, sortOrder: family.children.length, relation: relationFromFamc(familyNode) });
      } else {
        const child = family.children.find((entry) => entry.personXref === personXref)!;
        child.relation ??= relationFromFamc(familyNode);
      }
    }
    for (const familyNode of childrenOf(record).filter((node) => node.tag === 'FAMS')) {
      const familyXref = pointerValue(familyNode.value);
      if (!familyXref) continue;
      const family = familyByXref.get(familyXref);
      if (!family) {
        warnings.push(`Unresolved FAMS pointer @${familyXref}@ for person @${personXref}@`);
        continue;
      }
      if (family.husbandXref === personXref || family.wifeXref === personXref) continue;
      if (person.sex === 'M' && !family.husbandXref) family.husbandXref = personXref;
      else if (person.sex === 'F' && !family.wifeXref) family.wifeXref = personXref;
      else if (!family.husbandXref) family.husbandXref = personXref;
      else if (!family.wifeXref) family.wifeXref = personXref;
      else warnings.push(`Family @${familyXref}@ has no spouse slot for @${personXref}@`);
    }
  }

  const modeledTags = new Set(['HEAD', 'INDI', 'FAM', 'SOUR', 'TRLR']);
  const header = cleanNodes(childrenOf(head), new Set(['GEDC', 'CHAR', 'DATE', 'FILE']));
  const headDateChildren = cleanNodes(childrenOf(firstChild(head, 'DATE') ?? { tag: 'DATE' }));
  if (headDateChildren.length) header.push({ tag: 'DATE', children: headDateChildren });
  const rawRecords = records.filter((record) => !modeledTags.has(record.tag)).map((record) => ({
    tag: record.tag,
    ...(record.xref ? { xref: record.xref } : {}),
    ...(record.value !== undefined ? { value: record.value } : {}),
    ...(record.children?.length ? { children: record.children } : {}),
  }));
  const headTreeName = nodeValue(firstChild(head, '_TREE')) ?? undefined;

  return { header, rawRecords, people, families, sources, citations, warnings, headTreeName };
}

function parseEvent(
  node: GedNode,
  ownerType: 'person' | 'family',
  ownerXref: string,
  key: string,
  sortOrder: number,
  inlineNote: (node: GedNode, tag: string) => string | null,
): EventData {
  const date = nodeValue(firstChild(node, 'DATE'));
  const extra = [
    ...fieldMetadata(node, 'DATE'),
    ...fieldMetadata(node, 'PLAC'),
    ...fieldMetadata(node, 'TYPE'),
    ...['NOTE', 'SNOTE'].flatMap((tag) => {
      const metadata = allChildren(node, tag).flatMap((entry) => cleanNodesWithoutCitations(childrenOf(entry), new Set(['SOUR'])));
      return metadata.length ? [{ tag, children: metadata }] : [];
    }),
    ...cleanNodesWithoutCitations(childrenOf(node), new Set([...PERSON_EVENT_FIELDS, ...FAMILY_EVENT_FIELDS])),
  ];
  return {
    key,
    ownerType,
    ownerXref,
    type: node.tag,
    subtype: nodeValue(firstChild(node, 'TYPE')),
    value: node.value ?? null,
    date,
    year: parseYear(date) ?? null,
    place: nodeValue(firstChild(node, 'PLAC')),
    note: inlineNote(node, 'NOTE') ?? inlineNote(node, 'SNOTE'),
    sortOrder,
    extra,
  };
}

function isPersonEvent(node: GedNode): boolean {
  if (VITAL_PERSON_TAGS.has(node.tag) || node.tag === 'NOTE' || node.tag === 'SNOTE') return false;
  return PERSON_EVENT_TAGS.has(node.tag)
    || (node.tag.startsWith('_') && (firstChild(node, 'DATE') !== undefined || firstChild(node, 'PLAC') !== undefined))
    || (['TITL', 'RELI', 'EDUC'].includes(node.tag) && Boolean(node.value));
}

function isFamilyEvent(node: GedNode): boolean {
  if (VITAL_FAMILY_TAGS.has(node.tag) || node.tag === 'NOTE' || node.tag === 'SNOTE') return false;
  return FAMILY_EVENT_TAGS.has(node.tag)
    || (node.tag.startsWith('_') && (firstChild(node, 'DATE') !== undefined || firstChild(node, 'PLAC') !== undefined));
}

function normalizeName(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase().trim().replace(/\s+/g, ' ');
}

function nameYearKey(given: string, surname: string, year: number | null): string {
  return `${normalizeName(given)}\u0000${normalizeName(surname)}\u0000${year ?? ''}`;
}

function parseExtra(json: string): GedNode[] {
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? value as GedNode[] : [];
  } catch {
    return [];
  }
}

function jsonExtra(nodes: GedNode[]): string {
  return JSON.stringify(nodes);
}

function unionExtra(current: string, incoming: GedNode[]): { value: string; changed: boolean } {
  const nodes = parseExtra(current);
  const seen = new Set(nodes.map((node) => JSON.stringify(node)));
  let changed = false;
  for (const node of incoming) {
    const key = JSON.stringify(node);
    if (seen.has(key)) continue;
    seen.add(key);
    nodes.push(node);
    changed = true;
  }
  return { value: changed ? jsonExtra(nodes) : current, changed };
}

function incomingValue(value: Scalar): boolean {
  return value !== undefined && value !== null && (typeof value !== 'string' || value.trim() !== '');
}

function valueKey(values: Array<string | number | null | undefined>): string {
  return JSON.stringify(values);
}

function insertChunks<T>(rows: T[], columnCount: number, insert: (chunk: T[]) => unknown): void {
  if (!rows.length) return;
  const chunkSize = Math.max(1, Math.floor(SQLITE_VARIABLE_LIMIT / columnCount));
  for (let offset = 0; offset < rows.length; offset += chunkSize) {
    insert(rows.slice(offset, offset + chunkSize));
  }
}

function getTree(handle: DbHandle, treeId: string) {
  return handle.db.select().from(schema.trees).where(eq(schema.trees.id, treeId)).get();
}

function checkDuplicateXrefs<T extends { xref: string }>(items: T[], kind: string, warnings: string[]): void {
  const seen = new Set<string>();
  for (const item of items) {
    if (!item.xref) {
      warnings.push(`${kind} record without an xref was assigned a generated xref on export`);
      continue;
    }
    if (seen.has(item.xref)) warnings.push(`Duplicate ${kind} xref @${item.xref}@; references resolve to the first record`);
    seen.add(item.xref);
  }
}

function parseInput(data: Buffer | string): ParsedTree {
  const doc = parseGedcom(typeof data === 'string' ? data : decodeGedcom(data));
  const parsed = parseRecordTree(doc);
  checkDuplicateXrefs(parsed.people, 'INDI', parsed.warnings);
  checkDuplicateXrefs(parsed.families, 'FAM', parsed.warnings);
  checkDuplicateXrefs(parsed.sources, 'SOUR', parsed.warnings);
  return parsed;
}

function scalarChanges<T extends Record<string, unknown>>(
  existing: T,
  incoming: Record<string, Scalar>,
  fields: string[],
): { patch: Record<string, Scalar>; changed: boolean } {
  const patch: Record<string, Scalar> = {};
  for (const field of fields) {
    const value = incoming[field];
    if (!incomingValue(value)) continue;
    if (existing[field] !== value) patch[field] = value;
  }
  return { patch, changed: Object.keys(patch).length > 0 };
}

function mergeUniqueNodes(current: GedNode[], incoming: GedNode[]): { nodes: GedNode[]; changed: boolean } {
  const seen = new Set(current.map((node) => JSON.stringify(node)));
  const result = [...current];
  let changed = false;
  for (const node of incoming) {
    const key = JSON.stringify(node);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(node);
    changed = true;
  }
  return { nodes: result, changed };
}

function pickNewXref(xref: string, collision: boolean): string | null {
  return xref && !collision ? xref : null;
}

function makeWarningsOnce(warnings: string[]): string[] {
  return [...new Set(warnings)];
}

/** Import GEDCOM into the selected tree in one SQLite transaction. */
export function importGedcom(
  handle: DbHandle,
  opts: { data: Buffer | string; mode: ImportMode | 'new'; treeId?: string; name?: string; sourceFile?: string },
): ImportResult {
  const parsed = parseInput(opts.data);
  const warnings = parsed.warnings;
  const now = Date.now();
  let treeId = opts.treeId;
  let mode = opts.mode;
  let backupName: string | undefined;

  if (mode === 'new') {
    treeId = newId('t');
  } else {
    if (!treeId) throw new Error(`treeId is required for ${mode} import`);
    if (!getTree(handle, treeId)) throw new Error(`Tree ${treeId} does not exist`);
  }

  if (mode === 'overwrite') {
    const backupInfos = createBackup(handle, treeId!, 'pre-overwrite');
    backupName = backupInfos.find((info) => info.kind === 'sqlite')?.name;
  }

  const result: ImportResult = {
    treeId: treeId!,
    mode,
    peopleAdded: 0,
    peopleUpdated: 0,
    peopleUnchanged: 0,
    peopleRemoved: 0,
    familiesAdded: 0,
    familiesUpdated: 0,
    familiesRemoved: 0,
    sourcesAdded: 0,
    ...(backupName ? { backup: backupName } : {}),
    warnings,
  };

  const transaction = handle.sqlite.transaction(() => {
    const existingTree = getTree(handle, treeId!);
    const isNew = mode === 'new';
    const oldPeople = isNew ? [] : handle.db.select().from(schema.people).where(eq(schema.people.treeId, treeId!)).all() as ExistingPerson[];
    const oldFamilies = isNew ? [] : handle.db.select().from(schema.families).where(eq(schema.families.treeId, treeId!)).all() as ExistingFamily[];
    const oldSources = isNew ? [] : handle.db.select().from(schema.sources).where(eq(schema.sources.treeId, treeId!)).all() as ExistingSource[];
    const oldEvents = isNew ? [] : handle.db.select().from(schema.events).where(eq(schema.events.treeId, treeId!)).all() as ExistingEvent[];
    const oldChildren = isNew ? [] : handle.db.select().from(schema.familyChildren)
      .innerJoin(schema.families, eq(schema.familyChildren.familyId, schema.families.id))
      .where(eq(schema.families.treeId, treeId!)).all().map(({ family_children: child }) => child) as ExistingChild[];
    const oldCitations = isNew ? [] : handle.db.select().from(schema.citations).where(eq(schema.citations.treeId, treeId!)).all() as ExistingCitation[];
    const oldMedia = mode === 'overwrite'
      ? handle.db.select().from(schema.media).where(eq(schema.media.treeId, treeId!)).all() as ExistingMedia[]
      : [];

    if (isNew) {
      const guessedName = opts.name?.trim()
        || parsed.headTreeName?.trim()
        || (opts.sourceFile ? path.basename(opts.sourceFile, path.extname(opts.sourceFile)) : '')
        || 'Imported tree';
      handle.db.insert(schema.trees).values({
        id: treeId!,
        name: guessedName,
        description: null,
        sourceFile: opts.sourceFile ?? null,
        header: jsonExtra(parsed.header),
        rawRecords: JSON.stringify(parsed.rawRecords),
        createdAt: now,
        updatedAt: now,
      }).run();
    } else if (mode === 'overwrite') {
      const existingName = opts.name?.trim() || existingTree!.name;
      const mediaByXref = new Map<string, ExistingMedia[]>();
      const oldXrefByPersonId = new Map<string, string | null>();
      for (const person of oldPeople) oldXrefByPersonId.set(person.id, person.xref);
      for (const item of oldMedia) {
        const xref = oldXrefByPersonId.get(item.personId);
        if (xref) {
          const items = mediaByXref.get(xref) ?? [];
          items.push(item);
          mediaByXref.set(xref, items);
        }
      }
      result.peopleRemoved = oldPeople.filter((person) => !person.xref || !parsed.people.some((next) => next.xref === person.xref)).length;
      result.familiesRemoved = oldFamilies.length;
      const oldHomeXref = existingTree?.homePersonId
        ? oldPeople.find((person) => person.id === existingTree.homePersonId)?.xref ?? null
        : null;
      handle.db.delete(schema.events).where(eq(schema.events.treeId, treeId!)).run();
      handle.db.delete(schema.citations).where(eq(schema.citations.treeId, treeId!)).run();
      handle.db.delete(schema.families).where(eq(schema.families.treeId, treeId!)).run();
      handle.db.delete(schema.people).where(eq(schema.people.treeId, treeId!)).run();
      handle.db.delete(schema.sources).where(eq(schema.sources.treeId, treeId!)).run();
      handle.db.update(schema.trees).set({
        name: existingName,
        sourceFile: opts.sourceFile ?? existingTree!.sourceFile,
        homePersonId: null,
        header: jsonExtra(parsed.header),
        rawRecords: JSON.stringify(parsed.rawRecords),
        updatedAt: now,
      }).where(eq(schema.trees.id, treeId!)).run();
      result.peopleAdded = parsed.people.length;
      result.familiesAdded = parsed.families.length;
      result.sourcesAdded = parsed.sources.length;
      insertFreshTreeData(handle, treeId!, parsed, now, warnings, mediaByXref);
      if (oldHomeXref) {
        const restored = handle.db.select({ id: schema.people.id }).from(schema.people)
          .where(and(eq(schema.people.treeId, treeId!), eq(schema.people.xref, oldHomeXref))).get();
        if (restored) {
          handle.db.update(schema.trees).set({ homePersonId: restored.id }).where(eq(schema.trees.id, treeId!)).run();
        }
      }
      return;
    } else if (mode === 'merge') {
      mergeTreeData(handle, treeId!, parsed, now, result, oldPeople, oldFamilies, oldSources, oldEvents, oldChildren, oldCitations, warnings);
      handle.db.update(schema.trees).set({ updatedAt: now }).where(eq(schema.trees.id, treeId!)).run();
      return;
    }

    result.peopleAdded = parsed.people.length;
    result.familiesAdded = parsed.families.length;
    result.sourcesAdded = parsed.sources.length;
    insertFreshTreeData(handle, treeId!, parsed, now, warnings);
    handle.db.update(schema.trees).set({ updatedAt: now }).where(eq(schema.trees.id, treeId!)).run();
  });

  transaction();
  result.warnings = makeWarningsOnce(result.warnings);
  return result;
}

function insertFreshTreeData(
  handle: DbHandle,
  treeId: string,
  parsed: ParsedTree,
  now: number,
  warnings: string[],
  mediaByXref?: Map<string, ExistingMedia[]>,
): void {
  const firstPersonIds = new Map<string, string>();
  const personRows = parsed.people.map((person) => {
    const id = newId('p');
    if (!firstPersonIds.has(person.xref)) firstPersonIds.set(person.xref, id);
    return {
      id,
      treeId,
      xref: person.xref || null,
      given: person.given,
      surname: person.surname,
      prefix: person.prefix,
      suffix: person.suffix,
      nickname: person.nickname,
      sex: person.sex,
      birthDate: person.birthDate,
      birthPlace: person.birthPlace,
      birthYear: person.birthYear,
      deathDate: person.deathDate,
      deathPlace: person.deathPlace,
      deathYear: person.deathYear,
      deceased: person.deceased,
      burialDate: person.burialDate,
      burialPlace: person.burialPlace,
      confidence: person.confidence,
      notes: person.notes,
      extra: jsonExtra(person.extra),
      createdAt: now,
      updatedAt: now,
    };
  });
  insertChunks(personRows, 24, (chunk) => handle.db.insert(schema.people).values(chunk).run());

  const firstFamilyIds = new Map<string, string>();
  const familyRows = parsed.families.map((family) => {
    const id = newId('f');
    if (!firstFamilyIds.has(family.xref)) firstFamilyIds.set(family.xref, id);
    return {
      id,
      treeId,
      xref: family.xref || null,
      husbandId: family.husbandXref ? firstPersonIds.get(family.husbandXref) ?? null : null,
      wifeId: family.wifeXref ? firstPersonIds.get(family.wifeXref) ?? null : null,
      marriageDate: family.marriageDate,
      marriagePlace: family.marriagePlace,
      marriageYear: family.marriageYear,
      divorceDate: family.divorceDate,
      divorcePlace: family.divorcePlace,
      notes: family.notes,
      extra: jsonExtra(family.extra),
      createdAt: now,
      updatedAt: now,
    };
  });
  insertChunks(familyRows, 15, (chunk) => handle.db.insert(schema.families).values(chunk).run());

  const firstSourceIds = new Map<string, string>();
  const sourceRows = parsed.sources.map((source) => {
    const id = newId('s');
    if (!firstSourceIds.has(source.xref)) firstSourceIds.set(source.xref, id);
    return {
      id,
      treeId,
      xref: source.xref || null,
      title: source.title,
      author: source.author,
      publication: source.publication,
      repository: source.repository,
      extra: jsonExtra(source.extra),
    };
  });
  insertChunks(sourceRows, 8, (chunk) => handle.db.insert(schema.sources).values(chunk).run());

  const eventIds = new Map<string, string>();
  const eventRows = parsed.people.flatMap((person) => person.events)
    .concat(parsed.families.flatMap((family) => family.events))
    .map((event) => {
      const id = newId('e');
      eventIds.set(event.key, id);
      return eventRow(event, id, treeId, firstPersonIds, firstFamilyIds, warnings);
    });
  insertChunks(eventRows, 12, (chunk) => handle.db.insert(schema.events).values(chunk).run());

  const childRows: Array<{ familyId: string; personId: string; sortOrder: number; relation: string | null }> = [];
  for (const family of parsed.families) {
    const familyId = firstFamilyIds.get(family.xref);
    if (!familyId) continue;
    for (const child of family.children) {
      const personId = firstPersonIds.get(child.personXref);
      if (!personId) {
        warnings.push(`Unresolved child @${child.personXref}@ in family @${family.xref}@`);
        continue;
      }
      childRows.push({ familyId, personId, sortOrder: child.sortOrder, relation: child.relation });
    }
  }
  insertChunks(childRows, 4, (chunk) => handle.db.insert(schema.familyChildren).values(chunk).run());

  const citationRows = mapCitationRows(parsed.citations, firstSourceIds, firstPersonIds, firstFamilyIds, eventIds, treeId, warnings);
  insertChunks(citationRows, 9, (chunk) => handle.db.insert(schema.citations).values(chunk).run());

  if (mediaByXref?.size) {
    const mediaRows = [...mediaByXref.entries()].flatMap(([xref, entries]) => {
      const personId = firstPersonIds.get(xref);
      return personId ? entries.map((item) => ({ ...item, treeId, personId })) : [];
    });
    insertChunks(mediaRows, 16, (chunk) => handle.db.insert(schema.media).values(chunk).run());
  }
}

function eventRow(
  event: EventData,
  id: string,
  treeId: string,
  people: Map<string, string>,
  families: Map<string, string>,
  warnings: string[],
) {
  const personId = event.ownerType === 'person' ? people.get(event.ownerXref) ?? null : null;
  const familyId = event.ownerType === 'family' ? families.get(event.ownerXref) ?? null : null;
  if (!personId && !familyId) warnings.push(`Event ${event.type} has no resolved owner @${event.ownerXref}@`);
  return {
    id,
    treeId,
    personId,
    familyId,
    type: event.type,
    subtype: event.subtype,
    value: event.value,
    date: event.date,
    year: event.year,
    place: event.place,
    note: event.note,
    sortOrder: event.sortOrder,
    extra: jsonExtra(event.extra),
  };
}

function mapCitationRows(
  citations: CitationData[],
  sources: Map<string, string>,
  people: Map<string, string>,
  families: Map<string, string>,
  events: Map<string, string>,
  treeId: string,
  warnings: string[],
) {
  const rows: Array<{
    id: string; treeId: string; sourceId: string; ownerType: string; ownerId: string;
    context: string | null; page: string | null; extra: string; sortOrder: number;
  }> = [];
  for (const citation of citations) {
    const sourceId = sources.get(citation.sourceXref);
    const ownerId = citation.ownerType === 'person' ? people.get(citation.ownerKey)
      : citation.ownerType === 'family' ? families.get(citation.ownerKey)
        : events.get(citation.ownerKey);
    if (!sourceId) {
      warnings.push(`Unresolved SOUR pointer @${citation.sourceXref}@`);
      continue;
    }
    if (!ownerId) {
      warnings.push(`Citation for ${citation.ownerType} ${citation.ownerKey} has no resolved owner`);
      continue;
    }
    rows.push({
      id: newId('c'),
      treeId,
      sourceId,
      ownerType: citation.ownerType,
      ownerId,
      context: citation.context,
      page: citation.page,
      extra: jsonExtra(citation.extra),
      sortOrder: citation.sortOrder,
    });
  }
  return rows;
}

function mergeTreeData(
  handle: DbHandle,
  treeId: string,
  parsed: ParsedTree,
  now: number,
  result: ImportResult,
  oldPeople: ExistingPerson[],
  oldFamilies: ExistingFamily[],
  oldSources: ExistingSource[],
  oldEvents: ExistingEvent[],
  oldChildren: ExistingChild[],
  oldCitations: ExistingCitation[],
  warnings: string[],
): void {
  const personByXref = new Map<string, ExistingPerson>();
  const peopleByNameYear = new Map<string, ExistingPerson[]>();
  const allExistingXrefs = new Set<string>();
  for (const person of oldPeople) {
    if (person.xref && !personByXref.has(person.xref)) personByXref.set(person.xref, person);
    if (person.xref) allExistingXrefs.add(person.xref);
    const key = nameYearKey(person.given, person.surname, person.birthYear);
    const entries = peopleByNameYear.get(key) ?? [];
    entries.push(person);
    peopleByNameYear.set(key, entries);
  }

  const mappedPersonIds = new Map<string, string>();
  const newPersonRows: Array<Record<string, unknown>> = [];
  const personUpdates: Array<{ row: ExistingPerson; patch: Record<string, Scalar>; extra?: string }> = [];
  for (const incoming of parsed.people) {
    let match = incoming.xref ? personByXref.get(incoming.xref) : undefined;
    if (!match && incoming.birthYear !== null) {
      const candidates = peopleByNameYear.get(nameYearKey(incoming.given, incoming.surname, incoming.birthYear)) ?? [];
      if (candidates.length === 1) match = candidates[0];
      else if (candidates.length > 1) warnings.push(`Ambiguous person match for ${incoming.given} ${incoming.surname} (${incoming.birthYear}); imported as new`);
    }
    if (match) {
      mappedPersonIds.set(incoming.xref, match.id);
      const scalar = scalarChanges(match as unknown as Record<string, unknown>, {
        given: incoming.given,
        surname: incoming.surname,
        prefix: incoming.prefix,
        suffix: incoming.suffix,
        nickname: incoming.nickname,
        sex: incoming.sex === 'U' ? null : incoming.sex,
        birthDate: incoming.birthDate,
        birthPlace: incoming.birthPlace,
        birthYear: incoming.birthYear,
        deathDate: incoming.deathDate,
        deathPlace: incoming.deathPlace,
        deathYear: incoming.deathYear,
        deceased: incoming.deceased === 1 ? 1 : null,
        burialDate: incoming.burialDate,
        burialPlace: incoming.burialPlace,
        confidence: incoming.confidence,
        notes: incoming.notes,
      }, ['given', 'surname', 'prefix', 'suffix', 'nickname', 'sex', 'birthDate', 'birthPlace', 'birthYear', 'deathDate', 'deathPlace', 'deathYear', 'deceased', 'burialDate', 'burialPlace', 'confidence', 'notes']);
      const extra = unionExtra(match.extra, incoming.extra);
      if (scalar.changed || extra.changed) {
        personUpdates.push({ row: match, patch: scalar.patch, ...(extra.changed ? { extra: extra.value } : {}) });
        result.peopleUpdated += 1;
      } else result.peopleUnchanged += 1;
      continue;
    }

    const collision = Boolean(incoming.xref && allExistingXrefs.has(incoming.xref));
    const id = newId('p');
    mappedPersonIds.set(incoming.xref, id);
    newPersonRows.push({
      id,
      treeId,
      xref: pickNewXref(incoming.xref, collision),
      given: incoming.given,
      surname: incoming.surname,
      prefix: incoming.prefix,
      suffix: incoming.suffix,
      nickname: incoming.nickname,
      sex: incoming.sex,
      birthDate: incoming.birthDate,
      birthPlace: incoming.birthPlace,
      birthYear: incoming.birthYear,
      deathDate: incoming.deathDate,
      deathPlace: incoming.deathPlace,
      deathYear: incoming.deathYear,
      deceased: incoming.deceased,
      burialDate: incoming.burialDate,
      burialPlace: incoming.burialPlace,
      confidence: incoming.confidence,
      notes: incoming.notes,
      extra: jsonExtra(incoming.extra),
      createdAt: now,
      updatedAt: now,
    });
    result.peopleAdded += 1;
  }
  insertChunks(newPersonRows, 24, (chunk) => handle.db.insert(schema.people).values(chunk as (typeof schema.people.$inferInsert)[]).run());
  for (const update of personUpdates) {
    handle.db.update(schema.people).set({ ...update.patch, ...(update.extra ? { extra: update.extra } : {}), updatedAt: now } as Partial<typeof schema.people.$inferInsert>)
      .where(eq(schema.people.id, update.row.id)).run();
  }

  const familyByXref = new Map<string, ExistingFamily>();
  const existingFamilyPairs = new Map<string, ExistingFamily[]>();
  const allFamilyXrefs = new Set<string>();
  for (const family of oldFamilies) {
    if (family.xref && !familyByXref.has(family.xref)) familyByXref.set(family.xref, family);
    if (family.xref) allFamilyXrefs.add(family.xref);
    if (family.husbandId && family.wifeId) {
      const key = [family.husbandId, family.wifeId].sort().join('\u0000');
      const rows = existingFamilyPairs.get(key) ?? [];
      rows.push(family);
      existingFamilyPairs.set(key, rows);
    }
  }
  const mappedFamilyIds = new Map<string, string>();
  const familyUpdates: Array<{ row: ExistingFamily; patch: Record<string, Scalar>; extra?: string }> = [];
  const updatedFamilyIds = new Set<string>();
  const newFamilyRows: Array<Record<string, unknown>> = [];
  const existingChildKeys = new Set(oldChildren.map((child) => `${child.familyId}\u0000${child.personId}`));
  const nextChildOrder = new Map<string, number>();
  const oldChildByKey = new Map<string, ExistingChild>();
  for (const child of oldChildren) {
    oldChildByKey.set(`${child.familyId}\u0000${child.personId}`, child);
    nextChildOrder.set(child.familyId, Math.max(nextChildOrder.get(child.familyId) ?? 0, child.sortOrder + 1));
  }
  const childRows: Array<{ familyId: string; personId: string; sortOrder: number; relation: string | null }> = [];
  const familyTargetIds = new Map<string, string>();
  for (const incoming of parsed.families) {
    const husbandId = incoming.husbandXref ? mappedPersonIds.get(incoming.husbandXref) ?? null : null;
    const wifeId = incoming.wifeXref ? mappedPersonIds.get(incoming.wifeXref) ?? null : null;
    let match = incoming.xref ? familyByXref.get(incoming.xref) : undefined;
    if (!match && husbandId && wifeId) {
      const candidates = existingFamilyPairs.get([husbandId, wifeId].sort().join('\u0000')) ?? [];
      if (candidates.length === 1) match = candidates[0];
    }
    if (match) {
      mappedFamilyIds.set(incoming.xref, match.id);
      familyTargetIds.set(incoming.xref, match.id);
      const patch: Record<string, Scalar> = {};
      if (!match.husbandId && husbandId) patch.husbandId = husbandId;
      if (!match.wifeId && wifeId) patch.wifeId = wifeId;
      const scalar = scalarChanges(match as unknown as Record<string, unknown>, {
        marriageDate: incoming.marriageDate,
        marriagePlace: incoming.marriagePlace,
        marriageYear: incoming.marriageYear,
        divorceDate: incoming.divorceDate,
        divorcePlace: incoming.divorcePlace,
        notes: incoming.notes,
      }, ['marriageDate', 'marriagePlace', 'marriageYear', 'divorceDate', 'divorcePlace', 'notes']);
      Object.assign(patch, scalar.patch);
      const extra = unionExtra(match.extra, incoming.extra);
      const changed = Object.keys(patch).length > 0 || extra.changed;
      if (changed) {
        familyUpdates.push({ row: match, patch, ...(extra.changed ? { extra: extra.value } : {}) });
        updatedFamilyIds.add(match.id);
      }
    } else {
      const collision = Boolean(incoming.xref && allFamilyXrefs.has(incoming.xref));
      const id = newId('f');
      mappedFamilyIds.set(incoming.xref, id);
      familyTargetIds.set(incoming.xref, id);
      newFamilyRows.push({
        id,
        treeId,
        xref: pickNewXref(incoming.xref, collision),
        husbandId,
        wifeId,
        marriageDate: incoming.marriageDate,
        marriagePlace: incoming.marriagePlace,
        marriageYear: incoming.marriageYear,
        divorceDate: incoming.divorceDate,
        divorcePlace: incoming.divorcePlace,
        notes: incoming.notes,
        extra: jsonExtra(incoming.extra),
        createdAt: now,
        updatedAt: now,
      });
      result.familiesAdded += 1;
    }

    const targetFamilyId = familyTargetIds.get(incoming.xref)!;
    for (const child of incoming.children) {
      const personId = mappedPersonIds.get(child.personXref);
      if (!personId) {
        warnings.push(`Unresolved child @${child.personXref}@ in family @${incoming.xref}@`);
        continue;
      }
      const key = `${targetFamilyId}\u0000${personId}`;
      if (!existingChildKeys.has(key)) {
        const sortOrder = match ? nextChildOrder.get(targetFamilyId) ?? 0 : child.sortOrder;
        childRows.push({ familyId: targetFamilyId, personId, sortOrder, relation: child.relation });
        nextChildOrder.set(targetFamilyId, sortOrder + 1);
        existingChildKeys.add(key);
        if (match) updatedFamilyIds.add(match.id);
      } else if (child.relation) {
        const old = oldChildByKey.get(key);
        if (old && !old.relation) {
          handle.db.update(schema.familyChildren).set({ relation: child.relation })
            .where(and(eq(schema.familyChildren.familyId, targetFamilyId), eq(schema.familyChildren.personId, personId))).run();
          if (match) updatedFamilyIds.add(match.id);
        }
      }
    }
  }
  insertChunks(newFamilyRows, 15, (chunk) => handle.db.insert(schema.families).values(chunk as (typeof schema.families.$inferInsert)[]).run());
  for (const update of familyUpdates) {
    handle.db.update(schema.families).set({ ...update.patch, ...(update.extra ? { extra: update.extra } : {}), updatedAt: now } as Partial<typeof schema.families.$inferInsert>)
      .where(eq(schema.families.id, update.row.id)).run();
  }
  insertChunks(childRows, 4, (chunk) => handle.db.insert(schema.familyChildren).values(chunk).run());
  result.familiesUpdated = updatedFamilyIds.size;

  const sourceByXref = new Map<string, ExistingSource>();
  const sourceByTitle = new Map<string, ExistingSource[]>();
  const existingSourceXrefs = new Set<string>();
  for (const source of oldSources) {
    if (source.xref && !sourceByXref.has(source.xref)) sourceByXref.set(source.xref, source);
    if (source.xref) existingSourceXrefs.add(source.xref);
    if (source.title) {
      const rows = sourceByTitle.get(normalizeName(source.title)) ?? [];
      rows.push(source);
      sourceByTitle.set(normalizeName(source.title), rows);
    }
  }
  const mappedSourceIds = new Map<string, string>();
  const newSourceRows: Array<Record<string, unknown>> = [];
  const sourceUpdates: Array<{ row: ExistingSource; patch: Record<string, Scalar>; extra?: string }> = [];
  for (const source of parsed.sources) {
    let match = source.xref ? sourceByXref.get(source.xref) : undefined;
    if (!match && source.title) {
      const candidates = sourceByTitle.get(normalizeName(source.title)) ?? [];
      if (candidates.length === 1) match = candidates[0];
    }
    if (match) {
      mappedSourceIds.set(source.xref, match.id);
      const scalar = scalarChanges(match as unknown as Record<string, unknown>, {
        title: source.title,
        author: source.author,
        publication: source.publication,
        repository: source.repository,
      }, ['title', 'author', 'publication', 'repository']);
      const extra = unionExtra(match.extra, source.extra);
      if (scalar.changed || extra.changed) sourceUpdates.push({ row: match, patch: scalar.patch, ...(extra.changed ? { extra: extra.value } : {}) });
    } else {
      const collision = Boolean(source.xref && existingSourceXrefs.has(source.xref));
      const id = newId('s');
      mappedSourceIds.set(source.xref, id);
      newSourceRows.push({
        id,
        treeId,
        xref: pickNewXref(source.xref, collision),
        title: source.title,
        author: source.author,
        publication: source.publication,
        repository: source.repository,
        extra: jsonExtra(source.extra),
      });
      result.sourcesAdded += 1;
    }
  }
  insertChunks(newSourceRows, 8, (chunk) => handle.db.insert(schema.sources).values(chunk as (typeof schema.sources.$inferInsert)[]).run());
  for (const update of sourceUpdates) {
    handle.db.update(schema.sources).set({ ...update.patch, ...(update.extra ? { extra: update.extra } : {}) } as Partial<typeof schema.sources.$inferInsert>)
      .where(eq(schema.sources.id, update.row.id)).run();
  }

  const eventsByIncomingKey = new Map<string, string>();
  const oldEventSignature = new Map<string, ExistingEvent[]>();
  const nextEventOrder = new Map<string, number>();
  for (const event of oldEvents) {
    const ownerId = event.personId ?? event.familyId ?? '';
    const orderKey = `${event.personId ? 'person' : 'family'}:${ownerId}`;
    nextEventOrder.set(orderKey, Math.max(nextEventOrder.get(orderKey) ?? 0, event.sortOrder + 1));
    const key = valueKey([ownerId, event.type, event.date, event.place, event.value]);
    const rows = oldEventSignature.get(key) ?? [];
    rows.push(event);
    oldEventSignature.set(key, rows);
  }
  const allIncomingEvents = parsed.people.flatMap((person) => person.events).concat(parsed.families.flatMap((family) => family.events));
  const newEventRows: Array<Record<string, unknown>> = [];
  for (const event of allIncomingEvents) {
    const ownerId = event.ownerType === 'person' ? mappedPersonIds.get(event.ownerXref) : mappedFamilyIds.get(event.ownerXref);
    if (!ownerId) {
      warnings.push(`Event ${event.type} has no resolved owner @${event.ownerXref}@`);
      continue;
    }
    const key = valueKey([ownerId, event.type, event.date, event.place, event.value]);
    const duplicate = oldEventSignature.get(key)?.[0];
    if (duplicate) {
      eventsByIncomingKey.set(event.key, duplicate.id);
      continue;
    }
    const id = newId('e');
    eventsByIncomingKey.set(event.key, id);
    const orderKey = `${event.ownerType}:${ownerId}`;
    const sortOrder = nextEventOrder.get(orderKey) ?? 0;
    nextEventOrder.set(orderKey, sortOrder + 1);
    newEventRows.push({
      id,
      treeId,
      personId: event.ownerType === 'person' ? ownerId : null,
      familyId: event.ownerType === 'family' ? ownerId : null,
      type: event.type,
      subtype: event.subtype,
      value: event.value,
      date: event.date,
      year: event.year,
      place: event.place,
      note: event.note,
      sortOrder,
      extra: jsonExtra(event.extra),
    });
    const values = oldEventSignature.get(key) ?? [];
    values.push({ ...newEventRows[newEventRows.length - 1], id } as ExistingEvent);
    oldEventSignature.set(key, values);
  }
  insertChunks(newEventRows, 12, (chunk) => handle.db.insert(schema.events).values(chunk as (typeof schema.events.$inferInsert)[]).run());

  const existingCitationKeys = new Set(oldCitations.map((citation) => valueKey([
    citation.sourceId, citation.page, citation.ownerId, citation.context,
  ])));
  const newCitations: Array<Record<string, unknown>> = [];
  for (const citation of parsed.citations) {
    const sourceId = mappedSourceIds.get(citation.sourceXref);
    const ownerId = citation.ownerType === 'person' ? mappedPersonIds.get(citation.ownerKey)
      : citation.ownerType === 'family' ? mappedFamilyIds.get(citation.ownerKey)
        : eventsByIncomingKey.get(citation.ownerKey);
    if (!sourceId) {
      warnings.push(`Unresolved SOUR pointer @${citation.sourceXref}@`);
      continue;
    }
    if (!ownerId) {
      warnings.push(`Citation for ${citation.ownerType} ${citation.ownerKey} has no resolved owner`);
      continue;
    }
    const key = valueKey([sourceId, citation.page, ownerId, citation.context]);
    if (existingCitationKeys.has(key)) continue;
    existingCitationKeys.add(key);
    newCitations.push({
      id: newId('c'),
      treeId,
      sourceId,
      ownerType: citation.ownerType,
      ownerId,
      context: citation.context,
      page: citation.page,
      extra: jsonExtra(citation.extra),
      sortOrder: citation.sortOrder,
    });
  }
  insertChunks(newCitations, 9, (chunk) => handle.db.insert(schema.citations).values(chunk as (typeof schema.citations.$inferInsert)[]).run());

  const tree = getTree(handle, treeId)!;
  const header = mergeUniqueNodes(parseExtra(tree.header), parsed.header);
  const rawRecords = mergeUniqueNodes(JSON.parse(tree.rawRecords || '[]') as GedNode[], parsed.rawRecords as GedNode[]);
  if (header.changed || rawRecords.changed) {
    handle.db.update(schema.trees).set({
      ...(header.changed ? { header: jsonExtra(header.nodes) } : {}),
      ...(rawRecords.changed ? { rawRecords: JSON.stringify(rawRecords.nodes) } : {}),
    }).where(eq(schema.trees.id, treeId)).run();
  }
}
