import { sqliteTable, text, integer, index, primaryKey, uniqueIndex } from 'drizzle-orm/sqlite-core';

/**
 * All primary keys are opaque text ids generated with nanoid (see server/util/ids.ts).
 * Timestamps are epoch milliseconds. `extra` columns hold JSON arrays of GedNode
 * (shared/types.ts): raw GEDCOM substructures we do not model, kept so export round-trips.
 */

export const trees = sqliteTable('trees', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description'),
  sourceFile: text('source_file'),
  homePersonId: text('home_person_id'),
  /** JSON GedNode[]: HEAD record children worth keeping (SOUR, _TREE, SUBM pointer ...). */
  header: text('header').notNull().default('[]'),
  /** JSON RawRecord[]: level-0 records we do not model (SUBM, OBJE, REPO, NOTE, ...). */
  rawRecords: text('raw_records').notNull().default('[]'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const people = sqliteTable(
  'people',
  {
    id: text('id').primaryKey(),
    treeId: text('tree_id').notNull().references(() => trees.id, { onDelete: 'cascade' }),
    /** GEDCOM xref without the @ signs, e.g. "I123". Null for people created in the UI until export. */
    xref: text('xref'),
    given: text('given').notNull().default(''),
    surname: text('surname').notNull().default(''),
    prefix: text('prefix'),
    suffix: text('suffix'),
    nickname: text('nickname'),
    sex: text('sex').notNull().default('U'), // 'M' | 'F' | 'U'
    birthDate: text('birth_date'),
    birthPlace: text('birth_place'),
    birthYear: integer('birth_year'),
    deathDate: text('death_date'),
    deathPlace: text('death_place'),
    deathYear: integer('death_year'),
    /** 1 when a DEAT/BURI record exists even without a date. */
    deceased: integer('deceased').notNull().default(0),
    burialDate: text('burial_date'),
    burialPlace: text('burial_place'),
    /** Research confidence rating (1..10). */
    confidence: integer('confidence'),
    /** Free-text biography / notes. */
    notes: text('notes'),
    extra: text('extra').notNull().default('[]'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('people_tree_idx').on(t.treeId),
    index('people_xref_idx').on(t.treeId, t.xref),
    index('people_name_idx').on(t.treeId, t.surname, t.given),
  ],
);

export const families = sqliteTable(
  'families',
  {
    id: text('id').primaryKey(),
    treeId: text('tree_id').notNull().references(() => trees.id, { onDelete: 'cascade' }),
    xref: text('xref'),
    husbandId: text('husband_id').references(() => people.id, { onDelete: 'set null' }),
    wifeId: text('wife_id').references(() => people.id, { onDelete: 'set null' }),
    marriageDate: text('marriage_date'),
    marriagePlace: text('marriage_place'),
    marriageYear: integer('marriage_year'),
    divorceDate: text('divorce_date'),
    divorcePlace: text('divorce_place'),
    notes: text('notes'),
    extra: text('extra').notNull().default('[]'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('families_tree_idx').on(t.treeId),
    index('families_xref_idx').on(t.treeId, t.xref),
    index('families_husb_idx').on(t.husbandId),
    index('families_wife_idx').on(t.wifeId),
  ],
);

export const familyChildren = sqliteTable(
  'family_children',
  {
    familyId: text('family_id').notNull().references(() => families.id, { onDelete: 'cascade' }),
    personId: text('person_id').notNull().references(() => people.id, { onDelete: 'cascade' }),
    sortOrder: integer('sort_order').notNull().default(0),
    /** GEDCOM PEDI: 'birth' | 'adopted' | 'foster' | 'sealing' ... null = birth. */
    relation: text('relation'),
  },
  (t) => [primaryKey({ columns: [t.familyId, t.personId] }), index('fc_person_idx').on(t.personId)],
);

/** Non-vital events: RESI, CENS, BAPM, CHR, OCCU, EVEN, _MILT, ... (BIRT/DEAT/BURI/MARR/DIV live on people/families). */
export const events = sqliteTable(
  'events',
  {
    id: text('id').primaryKey(),
    treeId: text('tree_id').notNull().references(() => trees.id, { onDelete: 'cascade' }),
    personId: text('person_id').references(() => people.id, { onDelete: 'cascade' }),
    familyId: text('family_id').references(() => families.id, { onDelete: 'cascade' }),
    type: text('type').notNull(), // GEDCOM tag
    subtype: text('subtype'), // TYPE substructure
    value: text('value'), // text after the tag, e.g. occupation text or "Y"
    date: text('date'),
    year: integer('year'),
    place: text('place'),
    note: text('note'),
    sortOrder: integer('sort_order').notNull().default(0),
    extra: text('extra').notNull().default('[]'),
  },
  (t) => [index('events_person_idx').on(t.personId), index('events_family_idx').on(t.familyId), index('events_tree_idx').on(t.treeId)],
);

export const sources = sqliteTable(
  'sources',
  {
    id: text('id').primaryKey(),
    treeId: text('tree_id').notNull().references(() => trees.id, { onDelete: 'cascade' }),
    xref: text('xref'),
    title: text('title'),
    author: text('author'),
    publication: text('publication'),
    repository: text('repository'),
    extra: text('extra').notNull().default('[]'),
  },
  (t) => [index('sources_tree_idx').on(t.treeId, t.xref)],
);

/** A SOUR citation hanging off a person, family or event. `context` = parent GEDCOM tag (NAME, BIRT, ...). */
export const citations = sqliteTable(
  'citations',
  {
    id: text('id').primaryKey(),
    treeId: text('tree_id').notNull().references(() => trees.id, { onDelete: 'cascade' }),
    sourceId: text('source_id').notNull().references(() => sources.id, { onDelete: 'cascade' }),
    ownerType: text('owner_type').notNull(), // 'person' | 'family' | 'event'
    ownerId: text('owner_id').notNull(),
    context: text('context'),
    page: text('page'),
    extra: text('extra').notNull().default('[]'),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => [index('cit_owner_idx').on(t.ownerType, t.ownerId), index('cit_tree_idx').on(t.treeId)],
);

export const media = sqliteTable(
  'media',
  {
    id: text('id').primaryKey(),
    treeId: text('tree_id').notNull().references(() => trees.id, { onDelete: 'cascade' }),
    personId: text('person_id').notNull().references(() => people.id, { onDelete: 'cascade' }),
    /** File names relative to <DATA_DIR>/uploads/. */
    filename: text('filename').notNull(),
    thumbFilename: text('thumb_filename').notNull(),
    mimeType: text('mime_type').notNull(),
    width: integer('width'),
    height: integer('height'),
    size: integer('size'),
    caption: text('caption'),
    date: text('date'),
    /** JSON array of tag strings; see shared/media.ts. */
    tags: text('tags').notNull().default('[]'),
    /** File name as uploaded, shown for documents and used as the download name. */
    originalName: text('original_name'),
    isPrimary: integer('is_primary').notNull().default(0),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('media_person_idx').on(t.personId), index('media_tree_idx').on(t.treeId)],
);

export const shares = sqliteTable(
  'shares',
  {
    /** The unguessable token IS the public id used in /share/<token>. */
    token: text('token').primaryKey(),
    treeId: text('tree_id').notNull().references(() => trees.id, { onDelete: 'cascade' }),
    label: text('label'),
    /** Privacy options: 1/0 flags. */
    redactLiving: integer('redact_living').notNull().default(1),
    hideBirthDates: integer('hide_birth_dates').notNull().default(0),
    hideNotes: integer('hide_notes').notNull().default(0),
    hidePlaces: integer('hide_places').notNull().default(0),
    hidePhotos: integer('hide_photos').notNull().default(0),
    /** Certificates, records and PDFs. Hidden unless the link owner turns this off. */
    hideDocuments: integer('hide_documents').notNull().default(1),
    createdAt: integer('created_at').notNull(),
    createdBy: text('created_by'),
    revokedAt: integer('revoked_at'),
    lastAccessedAt: integer('last_accessed_at'),
    accessCount: integer('access_count').notNull().default(0),
  },
  (t) => [index('shares_tree_idx').on(t.treeId)],
);

export const auditLog = sqliteTable(
  'audit_log',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    treeId: text('tree_id'),
    userName: text('user_name'),
    userEmail: text('user_email'),
    action: text('action').notNull(),
    entityType: text('entity_type'),
    entityId: text('entity_id'),
    detail: text('detail'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('audit_tree_idx').on(t.treeId, t.createdAt)],
);

/** Admin-only local DNA kit analysis results. Raw gzipped file lives in <DATA_DIR>/dna/<filename>. */
export const dnaProfiles = sqliteTable(
  'dna_profiles',
  {
    id: text('id').primaryKey(),
    treeId: text('tree_id').notNull().references(() => trees.id, { onDelete: 'cascade' }),
    personId: text('person_id').notNull().references(() => people.id, { onDelete: 'cascade' }),
    vendor: text('vendor').notNull(),
    build: text('build').notNull().default('GRCh37'),
    originalName: text('original_name'),
    filename: text('filename').notNull(),
    fileSize: integer('file_size').notNull(),
    totalSnps: integer('total_snps').notNull(),
    calledSnps: integer('called_snps').notNull(),
    inferredSex: text('inferred_sex').notNull().default('U'),
    reportJson: text('report_json').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('dna_person_uidx').on(t.personId),
    index('dna_tree_idx').on(t.treeId),
  ],
);
