import type {
  AddRelativeInput, BackupInfo, DnaComparisonDTO, DnaKitSummary, DnaProfileDTO, DnaRsidLookup,
  EventInput, FamilyInput, ImportMode, ImportResult, MediaDTO, Me,
  PersonDetail, PersonInput, ShareDTO, ShareMeta, ShareOptions, TreeGraph, TreeSummary,
} from '@shared/types';

/**
 * Typed HTTP client. When a share token is set (the /share/<token> page), reads go through the public
 * /api/share/<token>/... routes and mutations are impossible by construction.
 */

let shareToken: string | null = null;
export const setShareToken = (t: string | null) => { shareToken = t; };
export const getShareToken = () => shareToken;

export class ApiRequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, headers: {} };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) { (init.headers as Record<string, string>)['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
  const res = await fetch(url, init);
  if (!res.ok) {
    let msg = res.statusText;
    try { const j = await res.json(); msg = j.message ?? j.error ?? msg; } catch { /* not json */ }
    throw new ApiRequestError(res.status, msg);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

const get = <T,>(u: string) => request<T>('GET', u);
const post = <T,>(u: string, b?: unknown) => request<T>('POST', u, b ?? {});
const patch = <T,>(u: string, b: unknown) => request<T>('PATCH', u, b);
const del = <T,>(u: string) => request<T>('DELETE', u);

const pub = () => `/api/share/${shareToken}`;

export const api = {
  // ------------------------------------------------------------ session
  me: () => get<Me>('/api/me'),

  // ------------------------------------------------------------ read (admin or share)
  shareMeta: (token: string) => get<ShareMeta>(`/api/share/${token}`),
  graph: (treeId: string) => (shareToken ? get<TreeGraph>(`${pub()}/graph`) : get<TreeGraph>(`/api/trees/${treeId}/graph`)),
  person: (id: string) => (shareToken ? get<PersonDetail>(`${pub()}/people/${id}`) : get<PersonDetail>(`/api/people/${id}`)),

  // ------------------------------------------------------------ admin: trees, import/export
  trees: () => get<TreeSummary[]>('/api/trees'),
  renameTree: (id: string, name: string) => patch<TreeSummary>(`/api/trees/${id}`, { name }),
  setHomePerson: (id: string, homePersonId: string | null) => patch<TreeSummary>(`/api/trees/${id}`, { homePersonId }),
  importGedcom: (treeId: string, file: File, mode: ImportMode) => {
    const fd = new FormData(); fd.append('mode', mode); fd.append('file', file);
    return post<ImportResult>(`/api/trees/${treeId}/import`, fd);
  },
  importAsNewTree: (file: File, name?: string) => {
    const fd = new FormData(); if (name) fd.append('name', name); fd.append('file', file);
    return post<ImportResult>('/api/import', fd);
  },
  exportUrl: (treeId: string) => `/api/trees/${treeId}/export`,
  backups: (treeId: string) => get<BackupInfo[]>(`/api/trees/${treeId}/backups`),
  backupUrl: (name: string) => `/api/backups/${encodeURIComponent(name)}`,

  // ------------------------------------------------------------ admin: people
  createPerson: (treeId: string, input: PersonInput) => post<PersonDetail>(`/api/trees/${treeId}/people`, input),
  updatePerson: (id: string, input: PersonInput) => patch<PersonDetail>(`/api/people/${id}`, input),
  deletePerson: (id: string) => del<{ ok: true }>(`/api/people/${id}`),
  addRelative: (personId: string, input: AddRelativeInput) => post<PersonDetail>(`/api/people/${personId}/relatives`, input),

  // events (all return the owning person's fresh detail)
  addEvent: (personId: string, input: EventInput) => post<PersonDetail>(`/api/people/${personId}/events`, input),
  updateEvent: (eventId: string, input: Partial<EventInput>) => patch<PersonDetail>(`/api/events/${eventId}`, input),
  deleteEvent: (eventId: string) => del<PersonDetail>(`/api/events/${eventId}`),

  // families
  updateFamily: (id: string, input: FamilyInput) => patch<{ ok: true; deleted: boolean }>(`/api/families/${id}`, input),
  deleteFamily: (id: string) => del<{ ok: true }>(`/api/families/${id}`),
  addFamilyChild: (familyId: string, personId: string, relation?: string) => post<{ ok: true }>(`/api/families/${familyId}/children`, { personId, relation }),
  removeFamilyChild: (familyId: string, personId: string) => del<{ ok: true }>(`/api/families/${familyId}/children/${personId}`),

  // ------------------------------------------------------------ admin: media
  uploadMedia: (personId: string, files: File[], opts: { caption?: string; tags?: string[] } = {}) => {
    const fd = new FormData();
    if (opts.caption) fd.append('caption', opts.caption);
    if (opts.tags?.length) fd.append('tags', JSON.stringify(opts.tags));
    for (const f of files) fd.append('files', f);
    return post<MediaDTO[]>(`/api/people/${personId}/media`, fd);
  },
  updateMedia: (id: string, input: { caption?: string | null; date?: string | null; tags?: string[]; isPrimary?: boolean; sortOrder?: number }) => patch<MediaDTO>(`/api/media/${id}`, input),
  deleteMedia: (id: string) => del<{ ok: true }>(`/api/media/${id}`),

  // ------------------------------------------------------------ admin: shares
  shares: (treeId: string) => get<ShareDTO[]>(`/api/trees/${treeId}/shares`),
  createShare: (treeId: string, input: Partial<ShareOptions> & { label?: string }) => post<ShareDTO>(`/api/trees/${treeId}/shares`, input),
  updateShare: (token: string, input: Partial<ShareOptions> & { label?: string }) => patch<ShareDTO>(`/api/shares/${token}`, input),
  revokeShare: (token: string) => del<ShareDTO>(`/api/shares/${token}`),

  // ------------------------------------------------------------ admin: DNA (never on shares)
  personDna: (personId: string) => get<DnaProfileDTO | null>(`/api/people/${personId}/dna`),
  uploadPersonDna: (personId: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return post<DnaProfileDTO>(`/api/people/${personId}/dna`, fd);
  },
  deletePersonDna: (personId: string) => del<{ ok: true }>(`/api/people/${personId}/dna`),
  lookupPersonRsid: (personId: string, rsid: string) => get<DnaRsidLookup>(`/api/people/${personId}/dna/rsid/${encodeURIComponent(rsid)}`),
  treeDnaKits: (treeId: string) => get<DnaKitSummary[]>(`/api/trees/${treeId}/dna`),
  compareTreeDna: (treeId: string, a: string, b: string) => get<DnaComparisonDTO>(`/api/trees/${treeId}/dna/compare?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`),
};

/** Image URL for a media id, routed through the share endpoint when viewing a public link. */
export function mediaUrl(id: string, variant: 'thumb' | 'full' = 'thumb'): string {
  return shareToken ? `/api/share/${shareToken}/media/${id}/${variant}` : `/api/media/${id}/${variant}`;
}

export const shareUrl = (token: string) => `${location.origin}/share/${token}`;
