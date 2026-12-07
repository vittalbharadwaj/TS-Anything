import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { z } from 'zod';
import {
  canonicalJson,
  describeMismatch,
  makeCase,
} from '../../core/src/index.js';
import { audit } from './audit.js';
import { activation, readReceipt } from './bridge.js';
import { unitFingerprint } from './gate.js';
import {
  currentCases,
  jsonFile,
  openProject,
  writeJson,
  type Project,
} from './project.js';
import { generated, originalOutcomes } from './record.js';
import { buildPort, replay, runPort } from './replay.js';

const state = (project: Project) => join(project.dir, '.ts-anything-state');
const repo = (project: Project) => dirname(dirname(project.dir));
const unit = (project: Project) => basename(project.dir);

export async function fuzz(project: Project, count: number, seed: number) {
  const file = await currentCases(project);
  const seen = new Set(file.cases.map(({ input }) => canonicalJson(input)));
  const inputs = generated(project, count, seed).filter((input) => {
    const key = canonicalJson(input);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (!inputs.length)
    throw new Error(
      'No new inputs from these domains. Widen the domains or choose another seed.',
    );
  const cases = (await originalOutcomes(project, inputs, file.capture)).map(
    (item, index) => makeCase(item, 'generated', index),
  );
  const diff = await replay(project, cases, file.capture);
  const failures = new Set(diff.mismatches.map(({ id }) => id));
  if (failures.size) {
    await mkdir(state(project), { recursive: true });
    await writeJson(
      join(state(project), 'fuzz-failures.json'),
      cases.filter(({ id }) => failures.has(id)).map(({ input }) => input),
    );
  } else {
    await rm(join(state(project), 'fuzz-failures.json'), { force: true });
  }
  await audit(repo(project), 'fuzz', unit(project), {
    matched: diff.matched,
    total: diff.total,
    seed,
  });
  return {
    ...diff,
    examples: diff.mismatches.slice(0, 8).map(describeMismatch),
  };
}

const benchmarkSchema = z.object({
  unit: z.string(),
  originalMs: z.number().positive(),
  portMs: z.number().positive(),
  rounds: z.number().int().min(3),
  cases: z.number().int().positive(),
});

export function formatBench(result: z.infer<typeof benchmarkSchema>) {
  const { originalMs, portMs, cases, rounds } = result;
  const label =
    portMs > originalMs ? 'slower' : portMs < originalMs ? 'faster' : 'equal';
  return `Median per batch (${cases} cases, ${rounds} rounds, process startup included): original ${originalMs.toFixed(3)} ms, port ${portMs.toFixed(3)} ms; port ${label} (${(portMs / originalMs).toFixed(3)}× original time)`;
}

export async function bench(project: Project, rounds: number) {
  const file = await currentCases(project);
  const fingerprint = await unitFingerprint(project);
  const scratch = await mkdtemp(join(project.dir, '.replay-bench-'));
  const inputs = file.cases.map((entry) => entry.input);
  const original: number[] = [];
  const port: number[] = [];
  async function time(action: () => Promise<unknown>, values: number[]) {
    const start = performance.now();
    await action();
    values.push(performance.now() - start);
  }
  try {
    const entry = await buildPort(project, scratch);
    const sourceRun = async () =>
      originalOutcomes(project, inputs, file.capture);
    const portRun = async () => {
      const result = await runPort(project, entry, file.cases, file.capture);
      if (result.mismatches.length)
        throw new Error('Benchmark requires a matching port');
      return result;
    };
    await sourceRun();
    await portRun();
    for (let index = 0; index < rounds; index++) {
      if (index % 2 === 0) {
        await time(sourceRun, original);
        await time(portRun, port);
      } else {
        await time(portRun, port);
        await time(sourceRun, original);
      }
    }
    if (fingerprint !== (await unitFingerprint(project)))
      throw new Error('Port changed during benchmark');
    await currentCases(project);
    const median = (samples: number[]) => {
      const sorted = samples.toSorted((a, b) => a - b);
      const middle = Math.floor(sorted.length / 2);
      const value = sorted[middle] ?? 0;
      return sorted.length % 2
        ? value
        : ((sorted[middle - 1] ?? 0) + value) / 2;
    };
    const result = benchmarkSchema.parse({
      unit: fingerprint,
      originalMs: median(original),
      portMs: median(port),
      rounds,
      cases: inputs.length,
    });
    await mkdir(state(project), { recursive: true });
    await writeJson(join(state(project), 'bench.json'), result);
    await audit(repo(project), 'bench', unit(project), result);
    return result;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export async function portStatus(project: Project) {
  const gate = await readReceipt(project).catch(() => undefined);
  const switched = await activation(project);
  return {
    unit: unit(project),
    source: project.config.module,
    language: project.config.language,
    targets: Object.keys(project.config.targets).sort(),
    status: gate ? 'passed' : 'missing or stale',
    enabled: Boolean(switched),
    matched: gate?.matched ?? 0,
    fresh: gate?.freshMatched ?? 0,
    evidence: gate?.unit,
  };
}

export async function migrationMap(root: string) {
  const dir = join(root, 'ts-port');
  const entries = await readdir(dir, { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    },
  );
  const results: Awaited<ReturnType<typeof portStatus>>[] = [];
  for (const entry of entries
    .filter((entry) => entry.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name))) {
    const unit = join(dir, entry.name);
    const project = await openProject(unit).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      },
    );
    if (project) results.push(await portStatus(project));
  }
  return results;
}

export async function report(project: Project) {
  const status = await portStatus(project);
  const benchmark = benchmarkSchema.safeParse(
    await jsonFile(join(state(project), 'bench.json')).catch(() => undefined),
  );
  const measure =
    benchmark.success && benchmark.data.unit === status.evidence
      ? formatBench(benchmark.data)
      : undefined;
  const card = [
    `- Original module: \`${status.source}\` (${status.language})`,
    `- Gate: ${status.status}`,
    `- Recorded cases matched: ${status.matched}`,
    `- Fresh cases matched: ${status.fresh}`,
    `- Switch: ${status.enabled ? 'enabled' : 'disabled'}`,
    ...(measure ? [`- ${measure}`] : []),
  ].join('\n');
  await Promise.all([
    writeFile(
      join(project.dir, 'REPORT.md'),
      `# ${status.unit}\n\n${card}\n\nExports: ${status.targets.join(', ')}\n`,
    ),
    writeFile(
      join(project.dir, 'PR-CARD.md'),
      `## TypeScript port\n\n${card}\n`,
    ),
  ]);
  return status;
}
