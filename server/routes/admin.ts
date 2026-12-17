import fs from 'node:fs';
import path from 'node:path';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { asc, count, desc, eq, max } from 'drizzle-orm';
import { z } from 'zod';
import type { AddRelativeInput, BackupInfo, EventInput, FamilyInput, ImportMode, PersonInput, ShareOptions, TreeSummary } from '../../shared/types.js';
import { parseYear } from '../../shared/dates.js';
import { newId, newShareToken } from '../util/ids.js';
import { config, paths } from '../config.js';
import type { DbHandle } from '../db/client.js';
import { schema } from '../db/client.js';
import { exportGedcom, GedcomFormatError, importGedcom } from '../gedcom/index.js';
import { listBackups } from '../services/backup.js';
import { audit } from '../services/audit.js';
import { buildGraph } from '../services/graph.js';
import { buildPersonDetail } from '../services/detail.js';
import { canBePrimary, normalizeTags, parseStoredTags } from '../../shared/media.js';
import { deleteMediaFiles, ensurePrimary, InvalidMediaError, mediaDto, mediaFileFor, readMediaFile, storeMedia, type StoredMedia } from '../services/media.js';
import { addFamilyChild, addRelative, createPerson, deleteFamily, deletePerson, unlinkFamilyChild, updateFamily } from '../services/people.js';
import { comparePeopleDna, deleteDnaFiles, deletePersonDna, getPersonDna, listTreeDnaKits, lookupPersonRsid, storePersonDna } from '../dna/service.js';
import { InvalidDnaFormatError } from '../dna/parser.js';
import { ApiError, eventInputSchema, eventPatchSchema, familyInputSchema, mediaPatchSchema, optionalText, parseBody, personInputSchema, relativeInputSchema, shareInputSchema } from './common.js';

interface AdminOptions { handle: DbHandle }
/** Runs an import and reports malformed input as a client error rather than a server fault. */
function runImport<T>(fn: () => T): T {
  try { return fn(); } catch (e) {
    if (e instanceof GedcomFormatError) throw new ApiError(400, 'invalid_gedcom', e.message);
    throw e;
  }
}

const adminRoutes: FastifyPluginAsync<AdminOptions> = async (app, { handle }) => {
  const { db, sqlite } = handle;
  const { trees, people, families, events, media, shares, dnaProfiles } = schema;
  const required = (value: string | null | undefined, entity: string) => {
    if (!value) throw new ApiError(404, 'not_found', `${entity} not found`);
    return value;
  };
  const touchTree = (treeId: string) => db.update(trees).set({ updatedAt: Date.now() }).where(eq(trees.id, treeId)).run();
  const personRow = (id: string) => db.select().from(people).where(eq(people.id, id)).get();
  const familyRow = (id: string) => db.select().from(families).where(eq(families.id, id)).get();
  const shareDto = (row: typeof shares.$inferSelect) => ({
    token: row.token,
    treeId: row.treeId,
    ...(row.label ? { label: row.label } : {}),
    redactLiving: Boolean(row.redactLiving), hideBirthDates: Boolean(row.hideBirthDates), hideNotes: Boolean(row.hideNotes),
    hidePlaces: Boolean(row.hidePlaces), hidePhotos: Boolean(row.hidePhotos), hideDocuments: Boolean(row.hideDocuments),
    createdAt: row.createdAt, ...(row.createdBy ? { createdBy: row.createdBy } : {}),
    ...(row.revokedAt !== null ? { revokedAt: row.revokedAt } : {}),
    ...(row.lastAccessedAt !== null ? { lastAccessedAt: row.lastAccessedAt } : {}), accessCount: row.accessCount,
  });
  const shareColumns = (options: Partial<ShareOptions>) => ({
    ...(options.redactLiving !== undefined ? { redactLiving: options.redactLiving ? 1 : 0 } : {}),
    ...(options.hideBirthDates !== undefined ? { hideBirthDates: options.hideBirthDates ? 1 : 0 } : {}),
    ...(options.hideNotes !== undefined ? { hideNotes: options.hideNotes ? 1 : 0 } : {}),
    ...(options.hidePlaces !== undefined ? { hidePlaces: options.hidePlaces ? 1 : 0 } : {}),
    ...(options.hidePhotos !== undefined ? { hidePhotos: options.hidePhotos ? 1 : 0 } : {}),
    ...(options.hideDocuments !== undefined ? { hideDocuments: options.hideDocuments ? 1 : 0 } : {}),
  });
  const currentUser = (request: FastifyRequest) => {
    const value = request.headers[config.userHeader];
    const header = Array.isArray(value) ? value[0] : value;
    return typeof header === 'string' ? header.trim().slice(0, 200) || null : null;
  };
  const ensureTree = (id: string) => required(db.select({ id: trees.id }).from(trees).where(eq(trees.id, id)).get()?.id, 'Tree');
  const treeSummary = (id: string): TreeSummary => {
    const tree = db.select().from(trees).where(eq(trees.id, id)).get();
    if (!tree) throw new ApiError(404, 'not_found', 'Tree not found');
    return {
      id: tree.id, name: tree.name, ...(tree.homePersonId ? { homePersonId: tree.homePersonId } : {}), updatedAt: tree.updatedAt,
      peopleCount: db.select({ value: count() }).from(people).where(eq(people.treeId, id)).get()!.value,
      familyCount: db.select({ value: count() }).from(families).where(eq(families.treeId, id)).get()!.value,
      mediaCount: db.select({ value: count() }).from(media).where(eq(media.treeId, id)).get()!.value,
    };
  };
  const parsePerson = (value: unknown) => parseBody(personInputSchema, value) as PersonInput;

  app.get('/api/health', async () => ({ ok: true }));
  app.get('/api/me', async (request) => {
    const user = request.headers[config.userHeader];
    const email = request.headers[config.emailHeader];
    const me = {
      ...(typeof user === 'string' && user.trim() ? { user: user.trim().slice(0, 200) } : {}),
      ...(typeof email === 'string' && email.trim() ? { email: email.trim().slice(0, 200) } : {}),
      readOnly: false,
    };
    return me;
  });

  app.get('/api/trees', async (): Promise<TreeSummary[]> => {
    const treeRows = db.select().from(trees).orderBy(asc(trees.createdAt)).all();
    const peopleCounts = db.select({ treeId: people.treeId, count: count() }).from(people).groupBy(people.treeId).all();
    const familyCounts = db.select({ treeId: families.treeId, count: count() }).from(families).groupBy(families.treeId).all();
    const mediaCounts = db.select({ treeId: media.treeId, count: count() }).from(media).groupBy(media.treeId).all();
    const countMap = (rows: Array<{ treeId: string; count: number }>) => new Map(rows.map((row) => [row.treeId, row.count]));
    const p = countMap(peopleCounts), f = countMap(familyCounts), m = countMap(mediaCounts);
    return treeRows.map((tree) => ({ id: tree.id, name: tree.name, ...(tree.homePersonId ? { homePersonId: tree.homePersonId } : {}), peopleCount: p.get(tree.id) ?? 0, familyCount: f.get(tree.id) ?? 0, mediaCount: m.get(tree.id) ?? 0, updatedAt: tree.updatedAt }));
  });

  app.patch<{ Params: { id: string } }>('/api/trees/:id', async (request) => {
    const input = parseBody(
      z.object({
        name: z.string().trim().min(1).max(200).optional(),
        homePersonId: z.string().trim().min(1).max(200).nullable().optional(),
      }).refine((v) => v.name !== undefined || v.homePersonId !== undefined, { message: 'Provide name or homePersonId' }),
      request.body,
    );
    const treeId = ensureTree(request.params.id);
    const patch: Partial<typeof trees.$inferInsert> = { updatedAt: Date.now() };
    if (input.name !== undefined) patch.name = input.name;
    if (input.homePersonId !== undefined) {
      if (input.homePersonId !== null) {
        const person = personRow(input.homePersonId);
        if (!person || person.treeId !== treeId) throw new ApiError(404, 'not_found', 'Person not found in this tree');
      }
      patch.homePersonId = input.homePersonId;
    }
    db.update(trees).set(patch).where(eq(trees.id, treeId)).run();
    if (input.name !== undefined) audit(db, request, { treeId, action: 'rename', entityType: 'tree', entityId: treeId, detail: input.name });
    if (input.homePersonId !== undefined) audit(db, request, { treeId, action: 'set_home_person', entityType: 'tree', entityId: treeId, detail: input.homePersonId ?? 'default' });
    return treeSummary(treeId);
  });
  app.get<{ Params: { id: string } }>('/api/trees/:id/graph', async (request) => {
    ensureTree(request.params.id);
    return buildGraph(db, request.params.id);
  });

  app.get<{ Params: { id: string } }>('/api/people/:id', async (request) => {
    required(personRow(request.params.id)?.id, 'Person');
    return buildPersonDetail(db, request.params.id);
  });
  app.post<{ Params: { treeId: string } }>('/api/trees/:treeId/people', async (request) => {
    const treeId = ensureTree(request.params.treeId);
    const id = createPerson(handle, treeId, parsePerson(request.body));
    touchTree(treeId);
    audit(db, request, { treeId, action: 'create', entityType: 'person', entityId: id });
    return buildPersonDetail(db, id);
  });
  app.patch<{ Params: { id: string } }>('/api/people/:id', async (request) => {
    const current = personRow(request.params.id);
    if (!current) throw new ApiError(404, 'not_found', 'Person not found');
    const input = parsePerson(request.body);
    const birthDate = input.birthDate === undefined ? current.birthDate : input.birthDate;
    const deathDate = input.deathDate === undefined ? current.deathDate : input.deathDate;
    const deathPlace = input.deathPlace === undefined ? current.deathPlace : input.deathPlace;
    const burialDate = input.burialDate === undefined ? current.burialDate : input.burialDate;
    const burialPlace = input.burialPlace === undefined ? current.burialPlace : input.burialPlace;
    const deceased = Boolean(current.deceased || input.deceased || deathDate || deathPlace || burialDate || burialPlace);
    const patch: Partial<typeof people.$inferInsert> = {
      birthYear: parseYear(birthDate) ?? null, deathYear: parseYear(deathDate) ?? null, deceased: deceased ? 1 : 0, updatedAt: Date.now(),
    };
    if (input.given !== undefined) patch.given = input.given;
    if (input.surname !== undefined) patch.surname = input.surname;
    if (input.prefix !== undefined) patch.prefix = input.prefix;
    if (input.suffix !== undefined) patch.suffix = input.suffix;
    if (input.nickname !== undefined) patch.nickname = input.nickname;
    if (input.sex !== undefined) patch.sex = input.sex;
    if (input.birthDate !== undefined) patch.birthDate = input.birthDate;
    if (input.birthPlace !== undefined) patch.birthPlace = input.birthPlace;
    if (input.deathDate !== undefined) patch.deathDate = input.deathDate;
    if (input.deathPlace !== undefined) patch.deathPlace = input.deathPlace;
    if (input.deceased !== undefined) patch.deceased = deceased ? 1 : 0;
    if (input.burialDate !== undefined) patch.burialDate = input.burialDate;
    if (input.burialPlace !== undefined) patch.burialPlace = input.burialPlace;
    if (input.confidence !== undefined) patch.confidence = input.confidence;
    if (input.notes !== undefined) patch.notes = input.notes;
    db.update(people).set(patch).where(eq(people.id, current.id)).run();
    touchTree(current.treeId);
    audit(db, request, { treeId: current.treeId, action: 'update', entityType: 'person', entityId: current.id });
    return buildPersonDetail(db, current.id);
  });
  app.delete<{ Params: { id: string } }>('/api/people/:id', async (request) => {
    const treeId = await deletePerson(handle, request.params.id);
    touchTree(treeId);
    audit(db, request, { treeId, action: 'delete', entityType: 'person', entityId: request.params.id });
    return { ok: true as const };
  });
  app.post<{ Params: { id: string } }>('/api/people/:id/relatives', async (request) => {
    const input = parseBody(relativeInputSchema, request.body) as AddRelativeInput;
    const treeId = addRelative(handle, request.params.id, input);
    touchTree(treeId);
    audit(db, request, { treeId, action: 'add_relative', entityType: 'person', entityId: request.params.id, detail: input.kind });
    return buildPersonDetail(db, request.params.id);
  });

  app.post<{ Params: { id: string } }>('/api/people/:id/events', async (request) => {
    const owner = personRow(request.params.id);
    if (!owner) throw new ApiError(404, 'not_found', 'Person not found');
    const input = parseBody(eventInputSchema, request.body) as EventInput;
    const last = db.select({ value: max(events.sortOrder) }).from(events).where(eq(events.personId, owner.id)).get();
    const id = newId('e');
    db.insert(events).values({
      id, treeId: owner.treeId, personId: owner.id, familyId: null,
      type: input.type.toUpperCase(), subtype: input.subtype ?? null, value: input.value ?? null,
      date: input.date ?? null, year: parseYear(input.date) ?? null, place: input.place ?? null, note: input.note ?? null,
      sortOrder: (last?.value ?? -1) + 1, extra: '[]',
    }).run();
    db.update(people).set({ updatedAt: Date.now() }).where(eq(people.id, owner.id)).run();
    touchTree(owner.treeId);
    audit(db, request, { treeId: owner.treeId, action: 'create', entityType: 'event', entityId: id });
    return buildPersonDetail(db, owner.id);
  });
  app.patch<{ Params: { id: string } }>('/api/events/:id', async (request) => {
    const event = db.select().from(events).where(eq(events.id, request.params.id)).get();
    if (!event?.personId) throw new ApiError(404, 'not_found', 'Event not found');
    const input = parseBody(eventPatchSchema, request.body);
    const patch: Partial<typeof events.$inferInsert> = {};
    if (input.type !== undefined) patch.type = input.type.toUpperCase();
    if (input.subtype !== undefined) patch.subtype = input.subtype;
    if (input.value !== undefined) patch.value = input.value;
    if (input.date !== undefined) patch.date = input.date;
    if (input.place !== undefined) patch.place = input.place;
    if (input.note !== undefined) patch.note = input.note;
    if (input.date !== undefined) patch.year = parseYear(input.date) ?? null;
    if (Object.keys(patch).length) {
      db.update(events).set(patch).where(eq(events.id, event.id)).run();
      db.update(people).set({ updatedAt: Date.now() }).where(eq(people.id, event.personId)).run();
    }
    touchTree(event.treeId);
    audit(db, request, { treeId: event.treeId, action: 'update', entityType: 'event', entityId: event.id });
    return buildPersonDetail(db, event.personId);
  });
  app.delete<{ Params: { id: string } }>('/api/events/:id', async (request) => {
    const event = db.select().from(events).where(eq(events.id, request.params.id)).get();
    if (!event?.personId) throw new ApiError(404, 'not_found', 'Event not found');
    db.delete(events).where(eq(events.id, event.id)).run();
    touchTree(event.treeId);
    audit(db, request, { treeId: event.treeId, action: 'delete', entityType: 'event', entityId: event.id });
    return buildPersonDetail(db, event.personId);
  });

  app.patch<{ Params: { id: string } }>('/api/families/:id', async (request) => {
    const input = parseBody(familyInputSchema, request.body) as FamilyInput;
    const result = updateFamily(handle, request.params.id, input);
    touchTree(result.treeId);
    audit(db, request, { treeId: result.treeId, action: 'update', entityType: 'family', entityId: request.params.id });
    return { ok: true as const, deleted: result.deleted };
  });
  app.delete<{ Params: { id: string } }>('/api/families/:id', async (request) => {
    const treeId = deleteFamily(handle, request.params.id);
    touchTree(treeId);
    audit(db, request, { treeId, action: 'delete', entityType: 'family', entityId: request.params.id });
    return { ok: true as const };
  });
  app.post<{ Params: { id: string } }>('/api/families/:id/children', async (request) => {
    const body = parseBody(z.object({ personId: z.string().trim().min(1), relation: optionalText(100) }), request.body);
    const family = familyRow(request.params.id);
    if (!family) throw new ApiError(404, 'not_found', 'Family not found');
    addFamilyChild(handle, family.id, body.personId, body.relation);
    touchTree(family.treeId);
    audit(db, request, { treeId: family.treeId, action: 'add_child', entityType: 'family', entityId: family.id, detail: body.personId });
    return { ok: true as const };
  });
  app.delete<{ Params: { id: string; personId: string } }>('/api/families/:id/children/:personId', async (request) => {
    const family = familyRow(request.params.id);
    if (!family) throw new ApiError(404, 'not_found', 'Family not found');
    unlinkFamilyChild(handle, family.id, request.params.personId);
    touchTree(family.treeId);
    audit(db, request, { treeId: family.treeId, action: 'remove_child', entityType: 'family', entityId: family.id, detail: request.params.personId });
    return { ok: true as const };
  });

  app.post<{ Params: { id: string } }>('/api/people/:id/media', async (request, reply) => {
    const person = personRow(request.params.id);
    if (!person) throw new ApiError(404, 'not_found', 'Person not found');
    const uploads: Array<{ buffer: Buffer; fileName: string | null }> = [];
    let caption: string | null = null;
    let tags: string[] = [];
    for await (const part of request.parts({ limits: { fileSize: config.maxUploadBytes, files: 20, fields: 10 } })) {
      if (part.type === 'field' && part.fieldname === 'caption') {
        if (typeof part.value !== 'string') throw new ApiError(400, 'validation_error', 'Invalid caption');
        caption = part.value.trim().slice(0, 2000) || null;
      } else if (part.type === 'field' && part.fieldname === 'tags') {
        let parsed: unknown;
        try { parsed = JSON.parse(String(part.value)); } catch { parsed = null; }
        if (!Array.isArray(parsed)) throw new ApiError(400, 'validation_error', 'Tags must be a JSON array of strings');
        tags = normalizeTags(parsed);
      } else if (part.type === 'file') {
        if (part.fieldname !== 'files') throw new ApiError(400, 'validation_error', 'Files must use the files field');
        const buffer = await part.toBuffer();
        if (part.file.truncated || buffer.length > config.maxUploadBytes) throw new ApiError(413, 'payload_too_large', 'Uploaded file exceeds the size limit');
        uploads.push({ buffer, fileName: part.filename || null });
      }
    }
    if (!uploads.length) throw new ApiError(400, 'validation_error', 'At least one image or PDF is required');
    const stored: StoredMedia[] = [];
    try {
      // Caption and tags apply to the whole batch whichever order the form fields arrived in.
      for (const upload of uploads) stored.push(await storeMedia(handle, person.id, person.treeId, upload.buffer, { caption, tags, fileName: upload.fileName }));
    } catch (error) {
      for (const item of stored) {
        db.delete(media).where(eq(media.id, item.media.id)).run();
        await deleteMediaFiles([item.filename, item.thumbFilename]);
      }
      ensurePrimary(handle, person.id);
      if (error instanceof InvalidMediaError) throw new ApiError(415, 'unsupported_media_type', error.message);
      throw error;
    }
    touchTree(person.treeId);
    audit(db, request, { treeId: person.treeId, action: 'upload', entityType: 'media', entityId: person.id, detail: `${stored.length} file(s)` });
    // Primary may have moved while the batch was stored, so report the settled state.
    return reply.send(stored.map((item) => mediaDto(db.select().from(media).where(eq(media.id, item.media.id)).get()!)));
  });
  app.patch<{ Params: { id: string } }>('/api/media/:id', async (request) => {
    const item = db.select().from(media).where(eq(media.id, request.params.id)).get();
    if (!item) throw new ApiError(404, 'not_found', 'Media not found');
    const input = parseBody(mediaPatchSchema, request.body);
    const nextTags = input.tags !== undefined ? normalizeTags(input.tags) : parseStoredTags(item.tags);
    if (input.isPrimary && !canBePrimary(item.mimeType, nextTags)) {
      throw new ApiError(400, 'validation_error', 'Only photos can be used as the profile photo, not documents or certificates');
    }
    sqlite.transaction(() => {
      if (input.isPrimary) db.update(media).set({ isPrimary: 0 }).where(eq(media.personId, item.personId)).run();
      const patch: Partial<typeof media.$inferInsert> = {};
      if (input.caption !== undefined) patch.caption = input.caption;
      if (input.date !== undefined) patch.date = input.date;
      if (input.tags !== undefined) patch.tags = JSON.stringify(nextTags);
      if (input.isPrimary !== undefined) patch.isPrimary = input.isPrimary ? 1 : 0;
      if (input.sortOrder !== undefined) patch.sortOrder = input.sortOrder;
      if (Object.keys(patch).length) db.update(media).set(patch).where(eq(media.id, item.id)).run();
      // Retagging the profile photo as a document, or un-setting it, must not leave the person with no or a wrong avatar.
      ensurePrimary(handle, item.personId);
    })();
    touchTree(item.treeId);
    audit(db, request, { treeId: item.treeId, action: 'update', entityType: 'media', entityId: item.id });
    return mediaDto(db.select().from(media).where(eq(media.id, item.id)).get()!);
  });
  app.delete<{ Params: { id: string } }>('/api/media/:id', async (request) => {
    const item = db.select().from(media).where(eq(media.id, request.params.id)).get();
    if (!item) throw new ApiError(404, 'not_found', 'Media not found');
    sqlite.transaction(() => {
      db.delete(media).where(eq(media.id, item.id)).run();
      ensurePrimary(handle, item.personId);
    })();
    await deleteMediaFiles([item.filename, item.thumbFilename]);
    touchTree(item.treeId);
    audit(db, request, { treeId: item.treeId, action: 'delete', entityType: 'media', entityId: item.id });
    return { ok: true as const };
  });
  for (const variant of ['thumb', 'full'] as const) {
    app.get<{ Params: { id: string } }>(`/api/media/:id/${variant}`, async (request, reply) => {
      const item = db.select().from(media).where(eq(media.id, request.params.id)).get();
      if (!item) throw new ApiError(404, 'not_found', 'Media not found');
      const file = mediaFileFor(item, variant);
      if (!file) throw new ApiError(404, 'not_found', 'This file has no preview');
      const data = await readMediaFile(file.filename);
      reply.type(file.contentType).header('X-Content-Type-Options', 'nosniff').header('Cache-Control', 'public, max-age=31536000, immutable');
      if (file.contentDisposition) reply.header('Content-Disposition', file.contentDisposition);
      return reply.send(data);
    });
  }

  app.get<{ Params: { id: string } }>('/api/trees/:id/shares', async (request) => {
    ensureTree(request.params.id);
    return db.select().from(shares).where(eq(shares.treeId, request.params.id)).orderBy(desc(shares.createdAt)).all().map(shareDto);
  });
  app.post<{ Params: { id: string } }>('/api/trees/:id/shares', async (request) => {
    const treeId = ensureTree(request.params.id);
    const input = parseBody(shareInputSchema, request.body);
    const token = newShareToken();
    db.insert(shares).values({
      token, treeId, label: input.label ?? null, redactLiving: input.redactLiving === false ? 0 : 1,
      hideBirthDates: input.hideBirthDates ? 1 : 0, hideNotes: input.hideNotes ? 1 : 0,
      hidePlaces: input.hidePlaces ? 1 : 0, hidePhotos: input.hidePhotos ? 1 : 0, hideDocuments: input.hideDocuments === false ? 0 : 1,
      createdAt: Date.now(), createdBy: currentUser(request), revokedAt: null, lastAccessedAt: null, accessCount: 0,
    }).run();
    audit(db, request, { treeId, action: 'create', entityType: 'share', entityId: token });
    return shareDto(db.select().from(shares).where(eq(shares.token, token)).get()!);
  });
  app.patch<{ Params: { token: string } }>('/api/shares/:token', async (request) => {
    const row = db.select().from(shares).where(eq(shares.token, request.params.token)).get();
    if (!row) throw new ApiError(404, 'not_found', 'Share not found');
    const input = parseBody(shareInputSchema, request.body);
    db.update(shares).set({ label: input.label === undefined ? row.label : input.label, ...shareColumns(input) }).where(eq(shares.token, row.token)).run();
    audit(db, request, { treeId: row.treeId, action: 'update', entityType: 'share', entityId: row.token });
    return shareDto(db.select().from(shares).where(eq(shares.token, row.token)).get()!);
  });
  app.delete<{ Params: { token: string } }>('/api/shares/:token', async (request) => {
    const row = db.select().from(shares).where(eq(shares.token, request.params.token)).get();
    if (!row) throw new ApiError(404, 'not_found', 'Share not found');
    const revokedAt = row.revokedAt ?? Date.now();
    db.update(shares).set({ revokedAt }).where(eq(shares.token, row.token)).run();
    audit(db, request, { treeId: row.treeId, action: 'revoke', entityType: 'share', entityId: row.token });
    return shareDto(db.select().from(shares).where(eq(shares.token, row.token)).get()!);
  });

  app.post<{ Params: { id: string } }>('/api/trees/:id/import', async (request) => {
    const treeId = ensureTree(request.params.id);
    let file: Buffer | null = null;
    let filename = '';
    let mode: ImportMode | null = null;
    for await (const part of request.parts({ limits: { fileSize: config.maxGedcomBytes, files: 1, fields: 10 } })) {
      if (part.type === 'field' && part.fieldname === 'mode') {
        if (part.value === 'overwrite' || part.value === 'merge') mode = part.value;
      } else if (part.type === 'file' && part.fieldname === 'file') {
        filename = path.basename(part.filename || 'import.ged');
        file = await part.toBuffer();
        if (part.file.truncated || file.length > config.maxGedcomBytes) throw new ApiError(413, 'payload_too_large', 'GEDCOM file exceeds the size limit');
      }
    }
    if (!file) throw new ApiError(400, 'validation_error', 'A GEDCOM file is required');
    if (!mode) throw new ApiError(400, 'validation_error', 'Import mode must be overwrite or merge');
    let previousMedia: Array<{ filename: string; thumbFilename: string }> = [];
    let previousDna: Array<{ filename: string }> = [];
    if (mode === 'overwrite') {
      previousMedia = db.select({ filename: media.filename, thumbFilename: media.thumbFilename }).from(media).where(eq(media.treeId, treeId)).all();
      previousDna = db.select({ filename: dnaProfiles.filename }).from(dnaProfiles).where(eq(dnaProfiles.treeId, treeId)).all();
    }
    const result = runImport(() => importGedcom(handle, { data: file, mode, treeId, sourceFile: filename }));
    if (mode === 'overwrite') {
      const retained = new Set(db.select({ filename: media.filename, thumbFilename: media.thumbFilename }).from(media).where(eq(media.treeId, treeId)).all()
        .flatMap((item) => [item.filename, item.thumbFilename]));
      const removed = previousMedia.flatMap((item) => [item.filename, item.thumbFilename]).filter((name) => !retained.has(name));
      await deleteMediaFiles(removed);
      const retainedDna = new Set(db.select({ filename: dnaProfiles.filename }).from(dnaProfiles).where(eq(dnaProfiles.treeId, treeId)).all().map((item) => item.filename));
      await deleteDnaFiles(previousDna.map((item) => item.filename).filter((name) => !retainedDna.has(name)));
    }
    touchTree(treeId);
    audit(db, request, { treeId, action: 'import', entityType: 'tree', entityId: treeId, detail: mode });
    return result;
  });
  app.post('/api/import', async (request) => {
    let file: Buffer | null = null;
    let filename = '';
    let name: string | undefined;
    for await (const part of request.parts({ limits: { fileSize: config.maxGedcomBytes, files: 1, fields: 10 } })) {
      if (part.type === 'field' && part.fieldname === 'name' && typeof part.value === 'string') name = part.value.trim().slice(0, 200) || undefined;
      else if (part.type === 'file' && part.fieldname === 'file') {
        filename = path.basename(part.filename || 'import.ged');
        file = await part.toBuffer();
        if (part.file.truncated || file.length > config.maxGedcomBytes) throw new ApiError(413, 'payload_too_large', 'GEDCOM file exceeds the size limit');
      }
    }
    if (!file) throw new ApiError(400, 'validation_error', 'A GEDCOM file is required');
    const result = runImport(() => importGedcom(handle, { data: file, mode: 'new', name, sourceFile: filename }));
    touchTree(result.treeId);
    audit(db, request, { treeId: result.treeId, action: 'import', entityType: 'tree', entityId: result.treeId, detail: 'new' });
    return result;
  });
  app.get<{ Params: { id: string } }>('/api/trees/:id/export', async (request, reply) => {
    const treeId = ensureTree(request.params.id);
    const tree = db.select().from(trees).where(eq(trees.id, treeId)).get()!;
    const content = exportGedcom(db, treeId);
    audit(db, request, { treeId, action: 'export', entityType: 'tree', entityId: treeId });
    const filename = `${tree.name.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'family-tree'}.ged`;
    return reply.type('application/x-gedcom; charset=utf-8').header('Content-Disposition', `attachment; filename="${filename}"`).send(content);
  });
  app.get<{ Params: { id: string } }>('/api/trees/:id/backups', async (request) => {
    ensureTree(request.params.id);
    return listBackups(db.select().from(trees).where(eq(trees.id, request.params.id)).get()!.name);
  });
  app.get<{ Params: { name: string } }>('/api/backups/:name', async (request, reply) => {
    const name = request.params.name;
    if (!/^[a-zA-Z0-9._-]+$/.test(name) || path.basename(name) !== name) throw new ApiError(404, 'not_found', 'Backup not found');
    const known = listBackups().some((item: BackupInfo) => item.name === name);
    const target = path.resolve(paths.backups(), name);
    if (!known || !target.startsWith(`${path.resolve(paths.backups())}${path.sep}`) || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
      throw new ApiError(404, 'not_found', 'Backup not found');
    }
    return reply.type('application/octet-stream').header('Content-Disposition', `attachment; filename="${name}"`).send(fs.createReadStream(target));
  });

  // ------------------------------------------------------------ DNA (admin only, never exposed on shares)
  app.get<{ Params: { id: string } }>('/api/people/:id/dna', async (request, reply) => {
    required(personRow(request.params.id)?.id, 'Person');
    const profile = getPersonDna(db, request.params.id);
    reply.header('Cache-Control', 'private, no-store');
    return profile;
  });
  app.post<{ Params: { id: string } }>('/api/people/:id/dna', async (request, reply) => {
    const person = personRow(request.params.id);
    if (!person) throw new ApiError(404, 'not_found', 'Person not found');
    let file: Buffer | null = null;
    let filename: string | null = null;
    for await (const part of request.parts({ limits: { fileSize: config.maxDnaBytes, files: 1, fields: 5 } })) {
      if (part.type === 'file' && part.fieldname === 'file') {
        filename = path.basename(part.filename || 'dna.txt');
        file = await part.toBuffer();
        if (part.file.truncated || file.length > config.maxDnaBytes) {
          throw new ApiError(413, 'payload_too_large', 'DNA file exceeds the size limit');
        }
      }
    }
    if (!file || !file.length) throw new ApiError(400, 'validation_error', 'A raw DNA file is required');
    try {
      const profile = await storePersonDna(handle, person, file, filename);
      touchTree(person.treeId);
      audit(db, request, { treeId: person.treeId, action: 'upload', entityType: 'dna', entityId: person.id, detail: `${profile.vendor} (${profile.totalSnps} SNPs)` });
      reply.header('Cache-Control', 'private, no-store');
      return profile;
    } catch (error) {
      if (error instanceof InvalidDnaFormatError) throw new ApiError(400, 'invalid_dna', error.message);
      throw error;
    }
  });
  app.delete<{ Params: { id: string } }>('/api/people/:id/dna', async (request) => {
    const person = personRow(request.params.id);
    if (!person) throw new ApiError(404, 'not_found', 'Person not found');
    const treeId = await deletePersonDna(handle, person.id);
    if (treeId) {
      touchTree(treeId);
      audit(db, request, { treeId, action: 'delete', entityType: 'dna', entityId: person.id });
    }
    return { ok: true as const };
  });
  app.get<{ Params: { id: string; rsid: string } }>('/api/people/:id/dna/rsid/:rsid', async (request, reply) => {
    required(personRow(request.params.id)?.id, 'Person');
    const rsid = request.params.rsid.trim();
    if (!/^[A-Za-z0-9._-]{2,40}$/.test(rsid)) throw new ApiError(400, 'validation_error', 'Invalid rsID');
    const result = await lookupPersonRsid(db, request.params.id, rsid);
    if (!result) throw new ApiError(404, 'not_found', 'No DNA profile found for this person');
    reply.header('Cache-Control', 'private, no-store');
    return result;
  });
  app.get<{ Params: { id: string } }>('/api/trees/:id/dna', async (request, reply) => {
    const treeId = ensureTree(request.params.id);
    reply.header('Cache-Control', 'private, no-store');
    return listTreeDnaKits(db, treeId);
  });
  app.get<{ Params: { id: string }; Querystring: { a?: string; b?: string } }>('/api/trees/:id/dna/compare', async (request, reply) => {
    const treeId = ensureTree(request.params.id);
    const a = request.query.a?.trim();
    const b = request.query.b?.trim();
    if (!a || !b) throw new ApiError(400, 'validation_error', 'Both query parameters a and b are required');
    if (a === b) throw new ApiError(400, 'validation_error', 'Select two different people to compare');
    const comparison = await comparePeopleDna(db, treeId, a, b);
    if (!comparison) throw new ApiError(404, 'not_found', 'Both people must have uploaded DNA kits in this tree');
    reply.header('Cache-Control', 'private, no-store');
    return comparison;
  });
};

export default adminRoutes;
