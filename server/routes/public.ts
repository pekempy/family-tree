import { eq, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type { ShareMeta, ShareOptions } from '../../shared/types.js';
import type { DbHandle } from '../db/client.js';
import { schema } from '../db/client.js';
import { readMediaFile } from '../services/media.js';
import { buildGraph } from '../services/graph.js';
import { buildPersonDetail } from '../services/detail.js';
import { livingSet } from '../services/privacy.js';

interface PublicOptions { handle: DbHandle }
const publicRoutes: FastifyPluginAsync<PublicOptions> = async (app, { handle }) => {
  const { db, sqlite } = handle;
  const { shares, trees, people, media } = schema;
  const publicHeaders = (reply: { header(name: string, value: string): unknown }) => {
    reply.header('Cache-Control', 'private, no-store');
    reply.header('X-Robots-Tag', 'noindex');
    reply.header('Referrer-Policy', 'no-referrer');
  };
  const findShare = (token: string) => {
    const row = db.select().from(shares).where(eq(shares.token, token)).get();
    return row && !row.revokedAt ? row : null;
  };
  const optionsFor = (row: typeof shares.$inferSelect): ShareOptions => ({
    redactLiving: Boolean(row.redactLiving), hideBirthDates: Boolean(row.hideBirthDates), hideNotes: Boolean(row.hideNotes),
    hidePlaces: Boolean(row.hidePlaces), hidePhotos: Boolean(row.hidePhotos),
  });
  const access = (token: string) => {
    const now = Date.now();
    sqlite.prepare(`UPDATE shares SET last_accessed_at = ?, access_count = access_count + 1 WHERE token = ? AND (last_accessed_at IS NULL OR last_accessed_at <= ?)`)
      .run(now, token, now - 60_000);
  };
  const deny = (reply: { code(statusCode: number): { send(payload: unknown): unknown } }) => reply.code(404).send({ error: 'not_found' });

  app.get<{ Params: { token: string } }>('/api/share/:token', async (request, reply) => {
    publicHeaders(reply);
    const share = findShare(request.params.token);
    if (!share) return deny(reply);
    const tree = db.select().from(trees).where(eq(trees.id, share.treeId)).get();
    if (!tree) return deny(reply);
    access(share.token);
    const response: ShareMeta = { treeName: tree.name, options: optionsFor(share) };
    return response;
  });
  app.get<{ Params: { token: string } }>('/api/share/:token/graph', async (request, reply) => {
    publicHeaders(reply);
    const share = findShare(request.params.token);
    if (!share) return deny(reply);
    if (!db.select({ id: trees.id }).from(trees).where(eq(trees.id, share.treeId)).get()) return deny(reply);
    access(share.token);
    return buildGraph(db, share.treeId, optionsFor(share));
  });
  app.get<{ Params: { token: string; id: string } }>('/api/share/:token/people/:id', async (request, reply) => {
    publicHeaders(reply);
    const share = findShare(request.params.token);
    if (!share) return deny(reply);
    const person = db.select().from(people).where(eq(people.id, request.params.id)).get();
    if (!person || person.treeId !== share.treeId) return deny(reply);
    access(share.token);
    return buildPersonDetail(db, person.id, optionsFor(share));
  });
  for (const variant of ['thumb', 'full'] as const) {
    app.get<{ Params: { token: string; id: string } }>(`/api/share/:token/media/:id/${variant}`, async (request, reply) => {
      publicHeaders(reply);
      reply.header('Cache-Control', 'private, max-age=3600');
      const share = findShare(request.params.token);
      if (!share) return deny(reply);
      const item = db.select().from(media).where(eq(media.id, request.params.id)).get();
      if (!item || item.treeId !== share.treeId) return deny(reply);
      const options = optionsFor(share);
      if (options.hidePhotos || (options.redactLiving && livingSet(db, share.treeId).has(item.personId))) return deny(reply);
      access(share.token);
      const filename = variant === 'thumb' ? item.thumbFilename : item.filename;
      try {
        return reply.type('image/webp').send(await readMediaFile(filename));
      } catch {
        return deny(reply);
      }
    });
  }
};

export default publicRoutes;
