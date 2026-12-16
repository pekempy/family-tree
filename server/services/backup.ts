import fs from 'node:fs';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import type { BackupInfo } from '../../shared/types.js';
import { paths, ensureDataDirs } from '../config.js';
import type { DbHandle } from '../db/client.js';
import { schema } from '../db/client.js';
import { exportGedcom } from '../gedcom/exporter.js';

function slugify(value: string): string {
  const slug = value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug || 'family-tree';
}

function backupTimestamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function quoteSqlString(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/** Save a consistent SQLite snapshot and a matching GEDCOM export. */
export function createBackup(handle: DbHandle, treeId: string, label?: string): BackupInfo[] {
  ensureDataDirs();
  const tree = handle.db.select().from(schema.trees).where(eq(schema.trees.id, treeId)).get();
  if (!tree) throw new Error(`Tree ${treeId} does not exist`);
  const directory = paths.backups();
  const prefix = `${slugify(tree.name)}-${backupTimestamp(new Date())}-${slugify(label ?? 'backup')}`;
  let baseName = prefix;
  let suffix = 1;
  while (fs.existsSync(path.join(directory, `${baseName}.sqlite`)) || fs.existsSync(path.join(directory, `${baseName}.ged`))) {
    baseName = `${prefix}-${suffix++}`;
  }
  const sqliteName = `${baseName}.sqlite`;
  const gedcomName = `${baseName}.ged`;
  const sqlitePath = path.join(directory, sqliteName);
  handle.sqlite.prepare(`VACUUM INTO ${quoteSqlString(sqlitePath)}`).run();
  fs.writeFileSync(path.join(directory, gedcomName), exportGedcom(handle.db, treeId), 'utf8');
  return [sqliteName, gedcomName].map((name, index) => {
    const stat = fs.statSync(path.join(directory, name));
    return {
      name,
      size: stat.size,
      createdAt: stat.mtimeMs,
      kind: index === 0 ? 'sqlite' as const : 'gedcom' as const,
    };
  });
}

/** List backup artifacts in descending creation order. */
export function listBackups(treeSlugOrAll?: string): BackupInfo[] {
  ensureDataDirs();
  const directory = paths.backups();
  const filter = treeSlugOrAll && treeSlugOrAll.toLowerCase() !== 'all' ? `${slugify(treeSlugOrAll)}-` : null;
  const entries: BackupInfo[] = [];
  for (const name of fs.readdirSync(directory)) {
    const kind = name.endsWith('.sqlite') ? 'sqlite' : name.endsWith('.ged') ? 'gedcom' : null;
    if (!kind || (filter && !name.startsWith(filter))) continue;
    const stat = fs.statSync(path.join(directory, name));
    if (!stat.isFile()) continue;
    entries.push({ name, size: stat.size, createdAt: stat.mtimeMs, kind });
  }
  return entries.sort((a, b) => b.createdAt - a.createdAt || b.name.localeCompare(a.name));
}
