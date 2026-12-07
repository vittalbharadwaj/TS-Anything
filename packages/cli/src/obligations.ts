import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { sha256 } from '../../core/src/index.js';
import {
  appName,
  appOriginalHash,
  familySchema,
  obligationFamilies,
  openApp,
  readAppCases,
  routeKey,
  type App,
  type AppInput,
  type Family,
} from './app-model.js';
import { audit } from './audit.js';
import { jsonFile, listFiles } from './project.js';

const decisionSchema = z
  .object({
    kind: z.enum(['attest', 'waive']),
    subject: z.string(),
    why: z.string(),
    source: z.string(),
    config: z.string(),
    at: z.string().datetime(),
  })
  .strict();
type Decision = z.infer<typeof decisionSchema>;
const decisionsPath = (app: App) => join(app.dir, 'adrs');
type Offer = {
  id: string;
  family: Family;
  value: string;
  evidence: number[];
  waiver?: string;
};

function touched(
  input: AppInput,
  response:
    | { kind: 'http'; status: number }
    | { kind: 'cli'; code: number; signal: string | null },
) {
  const entries: [Family, string][] = [];
  if (input.kind === 'cli') {
    entries.push(['commands', routeKey(input)]);
    for (const argument of input.argv.filter((arg) =>
      /^--?[a-z][\w-]*(=|$)/i.test(arg),
    ))
      entries.push(['flags', argument.split('=')[0] ?? argument]);
  } else {
    entries.push(['routes', routeKey(input)]);
  }
  for (const key of Object.keys(input.env)) entries.push(['env', key]);
  if (
    response.kind === 'cli'
      ? response.code !== 0 || response.signal !== null
      : response.status >= 400
  ) {
    entries.push([
      'failures',
      routeKey(input) +
        ' ' +
        (response.kind === 'cli'
          ? (response.signal ?? response.code)
          : response.status),
    ]);
  }
  return entries;
}

async function inventory(app: App) {
  const file = await readAppCases(app);
  const all = new Map<string, Offer>();
  function track(family: Family, value: string, index?: number) {
    const id = `${family}:${value}`;
    const entry = all.get(id) ?? { id, family, value, evidence: [] };
    if (index !== undefined) entry.evidence.push(index);
    all.set(id, entry);
  }
  for (const [family, offers] of Object.entries(app.config.offers)) {
    for (const value of offers) track(familySchema.parse(family), value);
  }
  for (const [index, item] of file.cases.entries()) {
    for (const [family, value] of touched(item.input, item.expected.response))
      track(family, value, index + 1);
  }
  const files = (await listFiles(app.source)).filter((path) =>
    /\.(?:[cm]?js|py|go)$/.test(path),
  );
  for (const path of files) {
    const source = await readFile(path, 'utf8');
    for (const result of source.matchAll(
      /\b(?:process\.env\.|os\.environ\.get\(['"])([A-Z][A-Z0-9_]*)/g,
    )) {
      if (
        result[1] &&
        !result[1].startsWith('TS_ANYTHING_') &&
        result[1] !== 'PORT'
      )
        track('env', result[1]);
    }
    if (app.config.kind === 'cli') {
      for (const result of source.matchAll(
        /\b(?:add_argument|option)\(\s*['"](--?[a-z][\w-]*)/gi,
      )) {
        if (result[1]) track('flags', result[1]);
      }
    } else {
      for (const result of source.matchAll(
        /\.(get|post|put|patch|delete|head|options)\(\s*['"](\/[^'"]*)['"]/gi,
      )) {
        if (result[1] && result[2])
          track('routes', result[1].toUpperCase() + ' ' + result[2]);
      }
    }
  }
  return [...all.values()].sort((a, b) => a.id.localeCompare(b.id));
}

async function decisions(app: App): Promise<Decision[]> {
  const directory = decisionsPath(app);
  const files = await readdir(directory).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    },
  );
  const source = await appOriginalHash(app);
  return (
    await Promise.all(
      files
        .filter((name) => name.endsWith('.json'))
        .map(async (name) =>
          decisionSchema.parse(await jsonFile(join(directory, name))),
        ),
    )
  ).filter((item) => item.source === source && item.config === app.configHash);
}

export async function obligations(app: App) {
  const items = await inventory(app);
  const accepted = await decisions(app);
  const missingFamilies = obligationFamilies.filter(
    (family) =>
      !accepted.some(
        (item) => item.kind === 'attest' && item.subject === family,
      ),
  );
  const uncovered: string[] = [];
  for (const item of items) {
    const waiver = accepted.find(
      (record) => record.kind === 'waive' && record.subject === item.id,
    );
    if (waiver) item.waiver = waiver.why;
    if (!waiver && !item.evidence.length) uncovered.push(item.id);
  }
  const blockers = [
    ...missingFamilies.map((family) => `Attest the ${family} inventory`),
    ...uncovered.map((key) => `Capture or waive ${key}`),
  ];
  return { unit: appName(app), items, blockers };
}

export async function decide(
  app: App,
  kind: Decision['kind'],
  subject: string,
  reason: string,
) {
  const why = z.string().trim().min(3).max(5000).parse(reason);
  if (kind === 'attest') familySchema.parse(subject);
  else if (!(await inventory(app)).some((item) => item.id === subject))
    throw new Error('Unknown obligation ID');
  const value = decisionSchema.parse({
    kind,
    subject,
    why,
    source: await appOriginalHash(app),
    config: app.configHash,
    at: new Date().toISOString(),
  });
  const id = `${value.at.replaceAll(/[:.]/g, '-')}-${sha256(JSON.stringify(value)).slice(0, 8)}`;
  const directory = decisionsPath(app);
  await mkdir(directory, { recursive: true });
  const adr = join(directory, id + '.md');
  await writeFile(
    adr,
    `# ${kind}: ${subject}\n\n${why}\n\nSource SHA-256: ${value.source}\n`,
    { flag: 'wx' },
  );
  await writeFile(join(directory, id + '.json'), JSON.stringify(value) + '\n', {
    flag: 'wx',
  });
  await audit(app.repo, `obligations ${kind}`, appName(app), {
    subject,
    adr: id,
  });
  return adr;
}

export async function appObligations(target: string) {
  const own = await openApp(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return;
    throw error;
  });
  if (own) return [await obligations(own)];
  const directory = join(target, 'ts-port');
  const paths = await readdir(directory, { withFileTypes: true });
  const results = [];
  for (const file of paths
    .filter((entry) => entry.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name))) {
    const project = await openApp(join(directory, file.name)).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return;
        throw error;
      },
    );
    if (project) results.push(await obligations(project));
  }
  if (!results.length) throw new Error('No recorded apps found');
  return results;
}
