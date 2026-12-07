import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { canonicalJson } from '../../core/src/index.js';

const entrySchema = z
  .object({
    time: z.string().datetime(),
    action: z.string(),
    unit: z.string(),
    details: z.record(z.unknown()),
  })
  .strict();

export async function audit(
  repo: string,
  action: string,
  unit: string,
  details: Record<string, unknown> = {},
) {
  const directory = join(repo, 'ts-port');
  await mkdir(directory, { recursive: true });
  const entry = entrySchema.parse({
    time: new Date().toISOString(),
    action,
    unit,
    details,
  });
  await appendFile(
    join(directory, 'audit.jsonl'),
    canonicalJson(entry) + '\n',
    { mode: 0o600 },
  );
}

export async function auditLog(repo: string) {
  const file = await readFile(
    join(repo, 'ts-port', 'audit.jsonl'),
    'utf8',
  ).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  return file
    .split('\n')
    .filter(Boolean)
    .map((line) => entrySchema.parse(JSON.parse(line)));
}
