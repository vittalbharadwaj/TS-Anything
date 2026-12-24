import { readFile, realpath } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import { canonicalJson, sha256 } from '../../core/src/index.js';
import {
  fingerprint,
  inside,
  jsonFile,
  listFiles,
  writeJson,
} from './project.js';

const kinds = ['cli', 'http'] as const;
const families = [
  'exports',
  'commands',
  'flags',
  'routes',
  'env',
  'failures',
] as const;
export const familySchema = z.enum(families);
export type Family = z.infer<typeof familySchema>;
export const obligationFamilies = families;
export const headersSchema = z.record(z.array(z.string()));
const base64 = z
  .string()
  .refine((value) => Buffer.from(value, 'base64').toString('base64') === value);
const command = z.tuple([z.string().min(1)]).rest(z.string());
const config = z
  .object({
    kind: z.enum(kinds),
    source: z.string().default('../..'),
    original: command,
    offers: z.record(familySchema, z.array(z.string().min(1))).default({}),
    environment: z.record(z.string()).default({}),
    effectEnv: z
      .object({
        http: z.string().optional(),
        smtpHost: z.string().optional(),
        smtpPort: z.string().optional(),
      })
      .default({}),
  })
  .strict();
export const runOptions = z
  .object({
    effects: z.array(z.enum(['http', 'smtp'])).default([]),
    dbDump: z.string().min(1).optional(),
  })
  .strict();
export type RunOptions = z.infer<typeof runOptions>;

export const cliInput = z
  .object({
    kind: z.literal('cli'),
    argv: z.array(z.string()),
    stdin: base64.default(''),
    env: z.record(z.string()).default({}),
  })
  .strict();
export const httpInput = z
  .object({
    kind: z.literal('http'),
    method: z
      .string()
      .regex(/^[A-Z]+$/)
      .default('GET'),
    path: z.string().regex(/^\/(?!\/)[^\r\n#]*$/),
    headers: headersSchema.default({}),
    body: base64.default(''),
    env: z.record(z.string()).default({}),
  })
  .strict();
export const inputSchema = z.discriminatedUnion('kind', [cliInput, httpInput]);
export type AppInput = z.infer<typeof inputSchema>;
export const cliResponse = z
  .object({
    kind: z.literal('cli'),
    code: z.number().int().min(0).max(255),
    stdout: base64,
    stderr: base64,
    signal: z.string().nullable().default(null),
  })
  .strict();
export const httpResponse = z
  .object({
    kind: z.literal('http'),
    status: z.number().int().min(200).max(599),
    headers: headersSchema,
    body: base64,
  })
  .strict();
export const responseSchema = z.discriminatedUnion('kind', [
  cliResponse,
  httpResponse,
]);
export type AppResponse = z.infer<typeof responseSchema>;

const effects = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('http'),
      method: z.string(),
      path: z.string(),
      headers: headersSchema,
      body: base64,
    })
    .strict(),
  z
    .object({
      kind: z.literal('smtp'),
      from: z.string(),
      recipients: z.array(z.string()),
      data: base64,
    })
    .strict(),
]);
export type Effect = z.infer<typeof effects>;
export const observationSchema = z
  .object({
    response: responseSchema,
    effects: z.array(effects),
    database: base64.optional(),
  })
  .strict();
export type AppObservation = z.infer<typeof observationSchema>;
const appCaseSchema = z
  .object({ input: inputSchema, expected: observationSchema })
  .strict();
const appCasesSchema = z
  .object({
    version: z.literal(1),
    source: z.string(),
    config: z.string(),
    kind: z.enum(kinds),
    capture: runOptions,
    cases: z.array(appCaseSchema).min(1),
  })
  .strict();
export type AppCases = z.infer<typeof appCasesSchema>;
export const wiringSchema = z
  .object({
    lifted: z.boolean(),
    artifact: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    routes: z.record(z.string(), z.string()),
  })
  .strict();
export type Wiring = z.infer<typeof wiringSchema>;
export type App = {
  dir: string;
  repo: string;
  source: string;
  config: z.infer<typeof config>;
  configHash: string;
  state: string;
};

export async function openApp(input: string): Promise<App> {
  const dir = await realpath(input);
  const repo = dirname(dirname(dir));
  const raw = await readFile(join(dir, 'app.json'), 'utf8');
  const value = config.parse(JSON.parse(raw));
  const source = await realpath(resolve(dir, value.source));
  if (!inside(repo, source) || inside(dirname(dir), source))
    throw new Error('App source must be in the repository outside ts-port/');
  return {
    dir,
    repo,
    source,
    config: value,
    configHash: sha256(raw),
    state: join(dir, '.ts-anything-state'),
  };
}

export function routeKey(input: AppInput): string {
  return input.kind === 'cli'
    ? input.argv[0] && !input.argv[0].startsWith('-')
      ? `cli ${input.argv[0]}`
      : 'cli'
    : `${input.method} ${new URL(input.path, 'http://127.0.0.1').pathname}`;
}

export async function readWiring(app: App): Promise<Wiring> {
  return wiringSchema.parse(
    await jsonFile(join(app.state, 'wiring.json')).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return { routes: {}, lifted: false };
        throw error;
      },
    ),
  );
}

export async function appOriginalHash(app: App) {
  return fingerprint(app.source, await listFiles(app.source));
}

export async function appRevision(
  app: App,
  recording: AppCases,
  routing: Wiring,
) {
  const source = join(app.dir, 'src');
  const files = await listFiles(source).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    },
  );
  return sha256(
    canonicalJson({
      recording,
      routing,
      port: await fingerprint(source, files),
      config: app.configHash,
    }),
  );
}

export async function saveAppCases(app: App, value: AppCases) {
  await writeJson(join(app.dir, 'app-cases.json'), appCasesSchema.parse(value));
}

export async function readAppCases(app: App) {
  const record = appCasesSchema.parse(
    await jsonFile(join(app.dir, 'app-cases.json')),
  );
  if (record.kind !== app.config.kind || record.config !== app.configHash)
    throw new Error('App recording configuration is stale');
  return record;
}

export function appName(app: App) {
  return basename(app.dir);
}
