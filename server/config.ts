import path from 'node:path';
import fs from 'node:fs';

const root = process.cwd();

export const config = {
  port: Number(process.env.PORT ?? 3001),
  host: process.env.HOST ?? '0.0.0.0',
  /** Root for the SQLite file, uploads and backups. Docker mounts a volume here. */
  dataDir: path.resolve(process.env.DATA_DIR ?? path.join(root, 'data')),
  /** Folder holding the seed .ged files imported on first start. */
  seedDir: path.resolve(process.env.SEED_DIR ?? path.join(root, 'data', 'seed')),
  seedFile: process.env.SEED_FILE ?? 'Sample Family Tree.ged',
  seedTreeName: process.env.SEED_TREE_NAME ?? 'Sample Family Tree',
  /** Built SPA. Served by Fastify in production. */
  webDir: path.resolve(process.env.WEB_DIR ?? path.join(root, 'dist', 'web')),
  maxUploadBytes: Number(process.env.MAX_UPLOAD_MB ?? 25) * 1024 * 1024,
  maxGedcomBytes: Number(process.env.MAX_GEDCOM_MB ?? 100) * 1024 * 1024,
  maxDnaBytes: Number(process.env.MAX_DNA_MB ?? 60) * 1024 * 1024,
  /** Header names set by Caddy + Authentik forward-auth. Only used for audit logging. */
  userHeader: (process.env.USER_HEADER ?? 'remote-user').toLowerCase(),
  emailHeader: (process.env.EMAIL_HEADER ?? 'remote-email').toLowerCase(),
};

export const paths = {
  db: () => path.join(config.dataDir, 'family-tree.sqlite'),
  uploads: () => path.join(config.dataDir, 'uploads'),
  backups: () => path.join(config.dataDir, 'backups'),
  dna: () => path.join(config.dataDir, 'dna'),
};

export function ensureDataDirs(): void {
  for (const dir of [config.dataDir, paths.uploads(), paths.backups(), paths.dna()]) fs.mkdirSync(dir, { recursive: true });
}
