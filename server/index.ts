import { buildApp } from './app.js';
import { config, ensureDataDirs } from './config.js';
import { openDatabase } from './db/client.js';
import { seedIfEmpty } from './services/seed.js';

async function start(): Promise<void> {
  ensureDataDirs();
  const handle = openDatabase();
  seedIfEmpty(handle);
  const app = await buildApp(handle);
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    try {
      await app.close();
    } finally {
      handle.sqlite.close();
    }
  };
  process.once('SIGTERM', () => { void shutdown(); });
  process.once('SIGINT', () => { void shutdown(); });
  await app.listen({ host: config.host, port: config.port });
}

start().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
