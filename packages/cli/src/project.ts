import { createReadStream } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import {
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path';
import { z } from 'zod';
import {
  canonicalJson,
  caseFileSchema,
  domainSchema,
  sha256,
  targetSchema,
} from '../../core/src/index.js';

const configSchema = z
  .object({
    source: z.string().min(1),
    language: z.enum(['python', 'javascript', 'go']).default('python'),
    module: z.string().min(1),
    targets: z
      .record(targetSchema, z.array(domainSchema).nullable())
      .refine(
        (targets) =>
          Object.keys(targets).length > 0 &&
          !Object.hasOwn(targets, '__proto__'),
        'Configure at least one valid target',
      ),
    port: z.string().default('src/port.ts'),
    goFile: z.string().optional(),
    python: z
      .string()
      .min(1)
      .default(process.platform === 'win32' ? 'python' : 'python3'),
    casesPerTarget: z.number().int().min(1).max(10_000).default(64),
  })
  .strict()
  .superRefine((config, context) => {
    if (
      config.language === 'python' &&
      !/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(config.module)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Invalid Python module name',
      });
    }
  });

export type Project = {
  dir: string;
  original: string;
  entry: string;
  config: z.infer<typeof configSchema>;
  configuration: string;
};

export function inside(parent: string, path: string): boolean {
  const rel = relative(parent, path);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

export async function jsonFile(path: string): Promise<unknown> {
  const file = await open(path, 'r');
  const limit = 256 * 1024 * 1024;
  try {
    if ((await file.stat()).size > limit)
      throw new Error('JSON exceeds 256 MiB');
    const chunks: Buffer[] = [];
    let bytes = 0;
    for (;;) {
      const chunk = Buffer.allocUnsafe(64 * 1024);
      const { bytesRead } = await file.read(chunk);
      if (!bytesRead) break;
      bytes += bytesRead;
      if (bytes > limit) throw new Error('JSON exceeds 256 MiB');
      chunks.push(chunk.subarray(0, bytesRead));
    }
    return JSON.parse(Buffer.concat(chunks, bytes).toString('utf8')) as unknown;
  } finally {
    await file.close();
  }
}

export async function packageDirectory(pkg: string): Promise<string> {
  const dir = await realpath(resolve(pkg));
  if (basename(dirname(dir)) !== 'ts-port') {
    throw new Error('Package must be directly under <repo>/ts-port/');
  }
  return dir;
}

export async function openProject(dir: string): Promise<Project> {
  dir = await realpath(dir);
  const path = join(dir, 'ts-anything.json');
  const contents = await readFile(path, 'utf8');
  const config = configSchema.parse(JSON.parse(contents));
  const repo = dirname(dirname(dir));
  const original = await realpath(resolve(dir, config.source));
  if (!inside(repo, original) || inside(dirname(dir), original)) {
    throw new Error(
      'Original source must be inside the repository and outside ts-port/',
    );
  }
  const entry = resolve(dir, config.port);
  if (
    !inside(join(dir, 'src'), entry) ||
    !/\.m?ts$/.test(entry) ||
    entry.endsWith('.d.ts')
  ) {
    throw new Error('Port entry must be a TypeScript file under src/');
  }
  return { dir, original, entry, config, configuration: sha256(contents) };
}

const ignored = new Set([
  '.git',
  '.venv',
  'venv',
  'node_modules',
  '__pycache__',
  'coverage',
  'ts-port',
  '.ts-anything-state',
]);

export async function listFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  async function walk(path: string) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const child = join(path, entry.name);
      if (
        entry.isSymbolicLink() ||
        ignored.has(entry.name) ||
        entry.name.startsWith('.replay-') ||
        entry.name.startsWith('.write-')
      )
        continue;
      if (entry.isDirectory()) await walk(child);
      if (entry.isFile()) files.push(child);
    }
  }
  await walk(root);
  return files.sort();
}

export async function fingerprint(
  root: string,
  files: string[],
  switches = new Map<string, string>(),
): Promise<string> {
  const entries = [];
  for (const file of files) {
    const marker = switches.get(file);
    const hash = createHash('sha256');
    if (marker !== undefined)
      hash.update((await readFile(file, 'utf8')).replace(marker, ''));
    else for await (const chunk of createReadStream(file)) hash.update(chunk);
    entries.push([
      relative(root, file).split(sep).join('/'),
      hash.digest('hex'),
    ]);
  }
  return sha256(canonicalJson(entries));
}

export async function sourceFingerprint(project: Project): Promise<string> {
  const files = await listFiles(project.original);
  const extension =
    project.config.language === 'python'
      ? /\.py$/
      : project.config.language === 'go'
        ? /\.go$/
        : /\.[cm]?js$/;
  if (!files.some((file) => extension.test(file)))
    throw new Error(
      `Original source contains no ${project.config.language} files`,
    );
  const ports = dirname(project.dir);
  const switches = new Map<string, string>();
  for (const unit of await readdir(ports, { withFileTypes: true })) {
    if (!unit.isDirectory()) continue;
    const file = join(
      ports,
      unit.name,
      '.ts-anything-state',
      'activation.json',
    );
    const state = await jsonFile(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
    if (state === undefined) continue;
    const active = z
      .object({ file: z.string().min(1), block: z.string().min(1) })
      .parse(state);
    const source = resolve(dirname(ports), active.file);
    if (inside(project.original, source)) switches.set(source, active.block);
  }
  return fingerprint(project.original, files, switches);
}

export async function currentCases(project: Project) {
  const cases = caseFileSchema.parse(
    await jsonFile(join(project.dir, 'cases.json')),
  );
  if (cases.recorder !== `${project.config.language}@1`)
    throw new Error('Recording uses a different source plugin');
  if (
    cases.configuration !== project.configuration ||
    cases.source !== (await sourceFingerprint(project))
  ) {
    throw new Error(
      'Recording is stale. Run record against the current original and configuration.',
    );
  }
  const observed = new Set(cases.cases.map((entry) => entry.input.target));
  const configured = Object.keys(project.config.targets);
  if (
    configured.some((target) => !observed.has(target)) ||
    [...observed].some(
      (target) => !Object.hasOwn(project.config.targets, target),
    )
  ) {
    throw new Error('Recording must cover exactly the configured targets');
  }
  return cases;
}

export async function writeJson(path: string, value: unknown): Promise<void> {
  const temporary = join(dirname(path), `.write-${randomUUID()}`);
  try {
    await writeFile(temporary, `${canonicalJson(value)}\n`, {
      flag: 'wx',
      mode: 0o600,
    });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}
