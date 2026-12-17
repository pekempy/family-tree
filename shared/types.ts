/**
 * Contracts shared by server and client. Anything crossing the HTTP boundary is typed here.
 */

export type Sex = 'M' | 'F' | 'U';

export type RecentUpdateKind = 'photo' | 'doc' | 'person' | 'info' | 'dna';

/** A raw GEDCOM node preserved verbatim for round-tripping (custom tags, unmodelled substructures). */
export interface GedNode {
  tag: string;
  /** Text after the tag. Pointers keep their @...@ form. CONC/CONT are already folded into value with \n. */
  value?: string;
  children?: GedNode[];
}

/** A level-0 record we do not model (SUBM, OBJE, REPO, NOTE ...). */
export interface RawRecord {
  tag: string;
  xref?: string; // without @
  value?: string;
  children?: GedNode[];
}

// ---------------------------------------------------------------- Graph (rendering payload)

/** Compact person for the renderer + search. One per individual. Kept small: 5k+ people travel in one request. */
export interface GraphPerson {
  id: string;
  /** Display name "Given Surname" (or "Living" when redacted). */
  n: string;
  g: string; // given
  s: string; // surname
  x: Sex;
  b?: number; // birth year
  d?: number; // death year
  bd?: string; // raw birth date
  dd?: string; // raw death date
  bp?: string; // birth place
  dp?: string; // death place
  /** Primary photo media id (thumb served from /media/:id/thumb). */
  ph?: string;
  /** 1 = deceased flag without or with date. */
  dc?: 1;
  /** 1 = redacted as living (share view only). */
  lv?: 1;
  /** Epoch ms of most recent addition/edit within the last 30 days. */
  nu?: number;
  /** Categories of recent activity within the last 30 days. */
  nk?: RecentUpdateKind[];
  /** Research confidence rating (1..10). */
  cf?: number;
}

export interface GraphFamily {
  id: string;
  h?: string; // husband person id
  w?: string; // wife person id
  c: string[]; // ordered child person ids
  my?: number; // marriage year
  md?: string; // marriage raw date
  mp?: string; // marriage place
}

export interface TreeGraph {
  tree: { id: string; name: string };
  people: GraphPerson[];
  families: GraphFamily[];
  /** Home person for this tree (user-selected, or first person in the tree). */
  homeId?: string;
}

// ---------------------------------------------------------------- Person detail

export interface PersonRef {
  id: string;
  name: string;
  sex: Sex;
  birthYear?: number;
  deathYear?: number;
}

export interface EventDTO {
  id: string;
  type: string; // GEDCOM tag, e.g. RESI
  label: string; // human label, e.g. "Residence"
  subtype?: string;
  value?: string;
  date?: string;
  place?: string;
  note?: string;
}

export interface CitationDTO {
  id: string;
  sourceId: string;
  sourceTitle?: string;
  author?: string;
  publication?: string;
  page?: string;
  context?: string;
}

export interface MediaDTO {
  id: string;
  personId: string;
  mimeType: string;
  width?: number;
  height?: number;
  size?: number;
  caption?: string;
  date?: string;
  /** Free-text labels such as "Birth certificate"; see shared/media.ts. */
  tags: string[];
  /** Name of the uploaded file. */
  fileName?: string;
  isPrimary: boolean;
  sortOrder: number;
  /** Upload timestamp (epoch ms). */
  createdAt?: number;
}

/** A family the person belongs to as a child. */
export interface ParentFamilyDTO {
  familyId: string;
  father?: PersonRef;
  mother?: PersonRef;
  relation?: string;
}

/** A family the person belongs to as a spouse/partner. */
export interface SpouseFamilyDTO {
  familyId: string;
  spouse?: PersonRef;
  marriageDate?: string;
  marriagePlace?: string;
  divorceDate?: string;
  divorcePlace?: string;
  notes?: string;
  children: PersonRef[];
}

export interface PersonDetail {
  id: string;
  treeId: string;
  xref?: string;
  given: string;
  surname: string;
  prefix?: string;
  suffix?: string;
  nickname?: string;
  sex: Sex;
  birthDate?: string;
  birthPlace?: string;
  deathDate?: string;
  deathPlace?: string;
  deceased: boolean;
  burialDate?: string;
  burialPlace?: string;
  confidence?: number;
  notes?: string;
  events: EventDTO[];
  media: MediaDTO[];
  citations: CitationDTO[];
  parents: ParentFamilyDTO[];
  families: SpouseFamilyDTO[];
  /** Full siblings + half siblings as refs (share parents with this person). */
  siblings: PersonRef[];
  /** Share view only: person is redacted as living; most fields are blank. */
  redacted?: boolean;
  /** Epoch ms of most recent addition/edit within the last 30 days. */
  recentAt?: number;
  /** Categories of recent activity within the last 30 days. */
  recentKinds?: RecentUpdateKind[];
}

/** Editable scalar fields of a person (PATCH / POST body). All optional on PATCH; null clears. */
export interface PersonInput {
  given?: string;
  surname?: string;
  prefix?: string | null;
  suffix?: string | null;
  nickname?: string | null;
  sex?: Sex;
  birthDate?: string | null;
  birthPlace?: string | null;
  deathDate?: string | null;
  deathPlace?: string | null;
  deceased?: boolean;
  burialDate?: string | null;
  burialPlace?: string | null;
  confidence?: number | null;
  notes?: string | null;
}

export interface EventInput {
  type: string;
  subtype?: string | null;
  value?: string | null;
  date?: string | null;
  place?: string | null;
  note?: string | null;
}

export type RelativeKind = 'father' | 'mother' | 'spouse' | 'child';

export interface AddRelativeInput {
  kind: RelativeKind;
  /** Link an existing person… */
  personId?: string;
  /** …or create a new one. */
  person?: PersonInput;
  /** For 'child': which spouse family to add the child to (required when several exist). For 'spouse' ignored. */
  familyId?: string;
}

export interface FamilyInput {
  husbandId?: string | null;
  wifeId?: string | null;
  marriageDate?: string | null;
  marriagePlace?: string | null;
  divorceDate?: string | null;
  divorcePlace?: string | null;
  notes?: string | null;
}

// ---------------------------------------------------------------- Trees, import/export

export interface TreeSummary {
  id: string;
  name: string;
  homePersonId?: string;
  peopleCount: number;
  familyCount: number;
  mediaCount: number;
  updatedAt: number;
}

export type ImportMode = 'overwrite' | 'merge';

export interface ImportResult {
  treeId: string;
  mode: ImportMode | 'new';
  peopleAdded: number;
  peopleUpdated: number;
  peopleUnchanged: number;
  peopleRemoved: number;
  familiesAdded: number;
  familiesUpdated: number;
  familiesRemoved: number;
  sourcesAdded: number;
  /** Name of the backup written before an overwrite (see GET /api/trees/:id/backups). */
  backup?: string;
  warnings: string[];
}

export interface BackupInfo {
  name: string;
  size: number;
  createdAt: number;
  kind: 'sqlite' | 'gedcom';
}

// ---------------------------------------------------------------- Sharing

export interface ShareOptions {
  /** Show only "Living" (no name/dates/places/notes/photos) for people with no death info born < 100 years ago. */
  redactLiving: boolean;
  /** Hide all birth/death/marriage dates (years included). */
  hideBirthDates: boolean;
  hideNotes: boolean;
  hidePlaces: boolean;
  hidePhotos: boolean;
  /** Hide PDFs and anything tagged as a certificate or record. */
  hideDocuments: boolean;
}

export interface ShareDTO extends ShareOptions {
  token: string;
  treeId: string;
  label?: string;
  createdAt: number;
  createdBy?: string;
  revokedAt?: number;
  lastAccessedAt?: number;
  accessCount: number;
}

export interface ShareMeta {
  treeName: string;
  options: ShareOptions;
}

export interface Me {
  user?: string;
  email?: string;
  readOnly: boolean;
}

export interface ApiError {
  error: string;
  message?: string;
}

// ---------------------------------------------------------------- DNA (admin only, never exposed on shares)

export type DnaVendor = 'ancestry' | '23andme' | 'myheritage' | 'ftdna' | 'unknown';
export type DnaMarkerCategory = 'ancestry' | 'trait' | 'health' | 'carrier' | 'pgx';
export type DnaPopulation = 'AFR' | 'AMR' | 'EAS' | 'EUR' | 'SAS';

export interface DnaChromStat {
  chrom: string;
  total: number;
  called: number;
  noCall: number;
  het: number;
  hetRate: number;
}

export interface DnaQcSummary {
  vendor: DnaVendor;
  build: string;
  totalSnps: number;
  calledSnps: number;
  noCallSnps: number;
  callRate: number;
  autosomalSnps: number;
  autosomalHetRate: number;
  xTotal: number;
  xCalled: number;
  xHetRate: number | null;
  yTotal: number;
  yCalled: number;
  yCallRate: number | null;
  mtTotal: number;
  mtCalled: number;
  inferredSex: Sex;
  inferredSexDetail: string;
  flags: string[];
  chroms: DnaChromStat[];
}

export interface DnaRohRun {
  chrom: string;
  start: number;
  end: number;
  lengthMb: number;
  snps: number;
  hetCount: number;
}

export interface DnaRohSummary {
  runs: DnaRohRun[];
  count: number;
  totalMb: number;
  longestMb: number;
  fRoh: number;
  interpretation: string;
}

export interface DnaMarkerCall {
  rsid: string;
  matchedRsid?: string;
  category: DnaMarkerCategory;
  gene: string;
  label: string;
  ref: string;
  effect: string;
  chrom?: string;
  pos?: number;
  genotype: string;
  status: 'called' | 'no_call' | 'not_on_array' | 'mismatch';
  effectCount?: number;
  ploidy?: number;
  flipped?: boolean;
  interpretation: string;
  note?: string;
  freq?: Partial<Record<DnaPopulation, number>>;
}

export interface DnaComboCall {
  id: string;
  category: 'trait' | 'health';
  title: string;
  reading: string;
  note: string;
}

export interface DnaReport {
  qc: DnaQcSummary;
  roh: DnaRohSummary;
  markers: DnaMarkerCall[];
  combos: DnaComboCall[];
  analyzedAt: number;
}

export interface DnaProfileDTO {
  id: string;
  treeId: string;
  personId: string;
  vendor: DnaVendor;
  build: string;
  originalName?: string;
  fileSize: number;
  totalSnps: number;
  calledSnps: number;
  inferredSex: Sex;
  report: DnaReport;
  createdAt: number;
  updatedAt: number;
}

export interface DnaKitSummary {
  personId: string;
  personName: string;
  sex: Sex;
  vendor: DnaVendor;
  totalSnps: number;
  calledSnps: number;
  inferredSex: Sex;
  updatedAt: number;
}

export interface DnaRsidLookup {
  rsid: string;
  found: boolean;
  chrom?: string;
  pos?: number;
  genotype?: string;
  panel?: DnaMarkerCall;
}

export interface DnaSharedSegment {
  chrom: string;
  start: number;
  end: number;
  lengthMb: number;
  cm: number;
  snps: number;
  ibd: 1 | 2;
}

export interface DnaComparisonDTO {
  personAId: string;
  personBId: string;
  sharedSnps: number;
  ibd0Rate: number;
  ibd1Rate: number;
  ibd2Rate: number;
  totalCm: number;
  ibd1Cm: number;
  ibd2Cm: number;
  largestSegmentCm: number;
  segmentCount: number;
  estimatedRelation: string;
  segments: DnaSharedSegment[];
  chromLengthsMb: Record<string, number>;
}
