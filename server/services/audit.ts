import type { FastifyRequest } from 'fastify';
import type { Db } from '../db/client.js';
import { schema } from '../db/client.js';
import { config } from '../config.js';

export interface AuditEntry {
  treeId?: string | null;
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  detail?: string | null;
}

function headerValue(request: FastifyRequest, name: string): string | null {
  const value = request.headers[name];
  const text = Array.isArray(value) ? value[0] : value;
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  return trimmed ? trimmed.slice(0, 200) : null;
}

export function audit(db: Db, request: FastifyRequest, entry: AuditEntry): void {
  db.insert(schema.auditLog).values({
    treeId: entry.treeId ?? null,
    userName: headerValue(request, config.userHeader),
    userEmail: headerValue(request, config.emailHeader),
    action: entry.action.slice(0, 100),
    entityType: entry.entityType?.slice(0, 100) ?? null,
    entityId: entry.entityId?.slice(0, 200) ?? null,
    detail: entry.detail?.slice(0, 2000) ?? null,
    createdAt: Date.now(),
  }).run();
}

