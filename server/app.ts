import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { z } from 'zod';
import type { DbHandle } from './db/client.js';
import { config } from './config.js';
import adminRoutes from './routes/admin.js';
import publicRoutes from './routes/public.js';
import { ApiError } from './routes/common.js';
import { PeopleServiceError } from './services/people.js';

function errorField(value: unknown, key: string): unknown {
  return value !== null && typeof value === 'object' ? Reflect.get(value, key) : undefined;
}

export async function buildApp(handle: DbHandle, opts?: { logger?: boolean }): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts?.logger ?? false, trustProxy: true });
  app.setErrorHandler((error, request, reply) => {
    if (reply.sent) return;
    if (error instanceof ApiError) {
      reply.code(error.statusCode).send({ error: error.error, message: error.message });
      return;
    }
    if (error instanceof PeopleServiceError) {
      reply.code(error.statusCode).send({ error: error.statusCode === 409 ? 'conflict' : error.statusCode === 404 ? 'not_found' : 'validation_error', message: error.message });
      return;
    }
    if (error instanceof z.ZodError || errorField(error, 'validation')) {
      reply.code(400).send({ error: 'validation_error', message: (error as Error).message });
      return;
    }
    const statusValue = errorField(error, 'statusCode');
    const statusCode = typeof statusValue === 'number' ? statusValue : 500;
    if (statusCode === 413 || errorField(error, 'code') === 'FST_REQ_FILE_TOO_LARGE') {
      reply.code(413).send({ error: 'payload_too_large', message: 'The uploaded file exceeds the configured size limit.' });
      return;
    }
    if (statusCode >= 400 && statusCode < 500) {
      reply.code(statusCode).send({ error: 'bad_request', message: (error as Error).message || 'The request could not be processed.' });
      return;
    }
    request.log.error(error);
    reply.code(500).send({ error: 'internal_error', message: 'An unexpected error occurred.' });
  });

  await app.register(multipart, {
    limits: { fileSize: config.maxGedcomBytes, files: 20, fields: 20, parts: 40 },
  });
  await app.register(adminRoutes, { handle });
  await app.register(publicRoutes, { handle });

  if (fs.existsSync(config.webDir)) {
    await app.register(fastifyStatic, {
      root: config.webDir,
      prefix: '/',
      wildcard: true,
      // We set Cache-Control ourselves: hashed assets are immutable, everything else revalidates.
      cacheControl: false,
      setHeaders(response, filename) {
        const normalized = path.resolve(filename);
        const isAsset = normalized.startsWith(`${path.resolve(config.webDir)}${path.sep}assets${path.sep}`);
        response.setHeader('Cache-Control', isAsset ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
    app.setNotFoundHandler((request, reply) => {
      const pathname = request.url.split('?', 1)[0];
      if (request.method === 'GET' && pathname !== '/api' && !pathname.startsWith('/api/')) {
        reply.header('Cache-Control', 'no-cache');
        return reply.sendFile('index.html');
      }
      reply.code(404).send({ error: 'not_found', message: 'Route not found.' });
    });
  } else {
    app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'not_found', message: 'Route not found.' }));
  }
  return app;
}
