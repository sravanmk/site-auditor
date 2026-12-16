import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createApp } from './app.ts';
import { Auditor } from './auditor.ts';
import { createFetcher } from './net.ts';
import { Store } from './store.ts';

const number = (name: string, fallback: number) => {
  const value = Number(process.env[name] || fallback);
  if (!Number.isInteger(value) || value < 0) throw new Error(`${name} must be a whole number`);
  return value;
};

const dataDir = process.env.DATA_DIR || 'data';
mkdirSync(dataDir, { recursive: true });
const store = new Store(join(dataDir, 'audits.db'));
const auditor = new Auditor(store, createFetcher(), { maxPages: number('MAX_PAGES', 100) });

const keepDays = number('KEEP_DAYS', 90);
store.deleteOlderThan(keepDays);
setInterval(() => store.deleteOlderThan(keepDays), 86_400_000).unref();

const port = number('PORT', 4200);
createApp({ store, auditor, trustProxy: number('TRUST_PROXY', 0) })
  .listen(port, () => console.log(`Site Auditor is running at http://localhost:${port}`));
