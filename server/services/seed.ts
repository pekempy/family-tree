import fs from 'node:fs';
import path from 'node:path';
import type { DbHandle } from '../db/client.js';
import { schema } from '../db/client.js';
import { config } from '../config.js';
import { importGedcom } from '../gedcom/index.js';

export function seedIfEmpty(handle: DbHandle): void {
  const existing = handle.db.select({ id: schema.trees.id }).from(schema.trees).limit(1).get();
  if (existing) return;
  const seedFile = path.join(config.seedDir, config.seedFile);
  if (!fs.existsSync(seedFile)) {
    console.info(`Seed GEDCOM not found at ${seedFile}; import a tree from the app to get started.`);
    return;
  }
  const result = importGedcom(handle, {
    data: fs.readFileSync(seedFile),
    mode: 'new',
    name: config.seedTreeName,
    sourceFile: seedFile,
  });
  console.info(`Seeded “${config.seedTreeName}”: ${result.peopleAdded} people, ${result.familiesAdded} families.`);
}
