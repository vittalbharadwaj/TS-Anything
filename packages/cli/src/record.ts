import { readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { z } from 'zod';
import {
  canonicalJson,
  caseFileSchema,
  encode,
  generateInputs,
  inputSchema,
  makeCase,
  sha256,
  type CaptureOptions,
  type Case,
  type CaseFile,
  type Input,
} from '../../core/src/index.js';
import {
  pythonRecorder,
  javascriptRecorder,
} from '../../recorders/src/index.js';
import { goRecorder } from '../../recorders/src/go.js';
import {
  jsonFile,
  sourceFingerprint,
  writeJson,
  type Project,
} from './project.js';

const givenSchema = z.array(
  z.union([
    inputSchema,
    z
      .object({ target: z.string(), args: z.array(z.unknown()) })
      .strict()
      .transform((value) => ({
        target: value.target,
        args: encode(value.args),
      }))
      .pipe(inputSchema),
  ]),
);

export function generated(
  project: Project,
  count: number,
  seed: number,
): Input[] {
  const targets = Object.entries(project.config.targets).flatMap(
    ([target, domains]) => (domains ? [[target, domains] as const] : []),
  );
  return generateInputs(Object.fromEntries(targets), count, seed);
}

export async function originalOutcomes(
  project: Project,
  inputs: Input[],
  capture: CaptureOptions,
  tests?: string[],
) {
  const runner =
    project.config.language === 'python'
      ? pythonRecorder(project.original, project.config.python)
      : project.config.language === 'go'
        ? goRecorder(project.original, project.dir)
        : javascriptRecorder(
            project.original,
            fileURLToPath(new URL('./replay-worker.js', import.meta.url)),
          );
  const targets = Object.keys(project.config.targets);
  const observations = await runner.record({
    module: project.config.module,
    targets,
    inputs,
    capture,
    ...(tests ? { tests } : {}),
  });
  if (
    observations.length < inputs.length ||
    (!tests && observations.length !== inputs.length) ||
    inputs.some(
      (input, index) =>
        canonicalJson(input) !== canonicalJson(observations[index]?.input),
    )
  ) {
    throw new Error(
      'Recorder did not return exactly the requested input observations',
    );
  }
  if (
    observations.some(
      (observation) =>
        !Object.hasOwn(project.config.targets, observation.input.target),
    )
  ) {
    throw new Error('Input names an unconfigured target');
  }
  return observations;
}

export async function record(
  project: Project,
  capture: CaptureOptions,
  inputsPath?: string,
  tests?: string[],
  checkStability = false,
): Promise<CaseFile> {
  const source = await sourceFingerprint(project);
  const regular = generated(
    project,
    project.config.casesPerTarget,
    capture.seed,
  );
  const given = inputsPath ? givenSchema.parse(await jsonFile(inputsPath)) : [];
  if (
    [...regular, ...given].some(
      (entry) => !Object.hasOwn(project.config.targets, entry.target),
    )
  ) {
    throw new Error('Input names an unconfigured target');
  }
  const observations = await originalOutcomes(
    project,
    [...regular, ...given],
    capture,
    tests,
  );
  if (checkStability) {
    const repeat = await originalOutcomes(
      project,
      [...regular, ...given],
      capture,
      tests,
    );
    if (repeat.length !== observations.length)
      throw new Error('Unstable original: capture length changed');
    const mismatch = observations.findIndex(
      (item, i) => canonicalJson(item) !== canonicalJson(repeat[i]),
    );
    if (mismatch >= 0)
      throw new Error(
        `Unstable original on repeat capture at call ${mismatch + 1}`,
      );
  }
  const cases = observations.map((observation, index) => {
    const origin: Case['origin'] =
      index < regular.length
        ? 'generated'
        : index < regular.length + given.length
          ? 'given'
          : 'tests';
    return makeCase(observation, origin, index);
  });
  const observed = new Set(cases.map((entry) => entry.input.target));
  for (const target of Object.keys(project.config.targets)) {
    if (!observed.has(target))
      throw new Error(`No captured cases for ${target}`);
  }
  if (
    source !== (await sourceFingerprint(project)) ||
    project.configuration !==
      sha256(await readFile(join(project.dir, 'ts-anything.json')))
  ) {
    throw new Error(
      'Original source or configuration changed during recording. Retry record.',
    );
  }
  const file = caseFileSchema.parse({
    version: 1,
    recorder: `${project.config.language}@1`,
    source,
    configuration: project.configuration,
    capture,
    cases,
  });
  await writeJson(join(project.dir, 'cases.json'), file);
  await rm(join(project.dir, 'gate.json'), { force: true });
  return file;
}
