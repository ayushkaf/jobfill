/**
 * Prisma has no `provider = env(...)` support, so we rewrite the single
 * `datasource` provider line to match whatever DATABASE_URL points at.
 *
 * The schema is authored Postgres-first; SQLite is only a dev convenience for
 * machines with no Postgres running. Because of that, the schema deliberately
 * avoids Postgres-only features that SQLite would reject (native `enum` types,
 * `@db.*` column attributes, array columns).
 *
 * Runs automatically via the pre* npm scripts — you should never need it by hand.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const schemaPath = join(here, '..', 'prisma', 'schema.prisma');

/** Read DATABASE_URL from the environment, falling back to .env then .env.example. */
function resolveDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;

  for (const name of ['.env', '.env.example']) {
    const envPath = join(here, '..', name);
    if (!existsSync(envPath)) continue;
    const line = readFileSync(envPath, 'utf8')
      .split(/\r?\n/)
      .find((l) => /^\s*DATABASE_URL\s*=/.test(l));
    if (!line) continue;
    const value = line.slice(line.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '');
    if (value) return value;
  }
  return '';
}

const url = resolveDatabaseUrl();
const provider = /^postgres(ql)?:\/\//i.test(url) ? 'postgresql' : 'sqlite';

const schema = readFileSync(schemaPath, 'utf8');
const updated = schema.replace(
  /(datasource\s+db\s*\{[^}]*?provider\s*=\s*)"[^"]*"/s,
  `$1"${provider}"`,
);

if (updated !== schema) {
  writeFileSync(schemaPath, updated);
  console.log(`[db] schema.prisma provider -> ${provider}`);
} else {
  console.log(`[db] schema.prisma provider already ${provider}`);
}
