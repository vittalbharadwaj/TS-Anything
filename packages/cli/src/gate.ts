import { access, readdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, normalize } from 'node:path';
import { execa } from 'execa';
import ts from 'typescript';
import {
  canonicalJson,
  describeMismatch,
  makeCase,
  sha256,
  type Diff,
} from '../../core/src/index.js';
import {
  currentCases,
  fingerprint,
  listFiles,
  openProject,
  sourceFingerprint,
  writeJson,
  type Project,
} from './project.js';
import { generated, originalOutcomes } from './record.js';
import { replay, sourceFiles } from './replay.js';
import { checkSource } from './source-checks.js';

const require = createRequire(import.meta.url);

function requireMatch(diff: Diff, label: string) {
  if (diff.mismatches.length) {
    throw new Error(
      `${label}: ${diff.matched}/${diff.total} matched\n${diff.mismatches.slice(0, 8).map(describeMismatch).join('\n')}`,
    );
  }
}

async function tool(
  project: Pick<Project, 'dir'>,
  label: string,
  packageName: string,
  entry: string,
  args: string[],
): Promise<void> {
  const result = await execa(
    process.execPath,
    [
      join(dirname(require.resolve(`${packageName}/package.json`)), entry),
      ...args,
    ],
    {
      cwd: project.dir,
      reject: false,
      timeout: 90_000,
      maxBuffer: 8 * 1024 * 1024,
      env: { CI: 'true', FORCE_COLOR: '0' },
    },
  );
  if (result.failed)
    throw new Error(
      `${label} failed\n${[result.stdout, result.stderr].filter(Boolean).join('\n') || result.shortMessage}`,
    );
}

export async function quality(
  project: Pick<Project, 'dir'>,
  log: (line: string) => void,
) {
  const configPath = join(project.dir, 'tsconfig.json');
  await access(configPath);
  const parsed = ts.getParsedCommandLineOfConfigFile(
    configPath,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(
          ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
        );
      },
    },
  );
  const strictOptions = [
    'alwaysStrict',
    'noImplicitAny',
    'noImplicitThis',
    'strictBindCallApply',
    'strictBuiltinIteratorReturn',
    'strictFunctionTypes',
    'strictNullChecks',
    'strictPropertyInitialization',
    'useUnknownInCatchVariables',
  ] as const;
  if (
    !parsed ||
    !parsed.options.strict ||
    strictOptions.some((option) => parsed.options[option] === false) ||
    parsed.options.noCheck
  ) {
    throw new Error(
      'Gate requires strict type checking in the unit tsconfig.json',
    );
  }
  const included = new Set(parsed.fileNames.map(normalize));
  const files = await sourceFiles(project);
  if (files.some((file) => !included.has(file)))
    throw new Error(
      'tsconfig.json must include every TypeScript port source file',
    );
  await tool(project, 'tsc --noEmit', 'typescript', 'lib/tsc.js', [
    '--noEmit',
    '-p',
    configPath,
  ]);
  log('PASS tsc --noEmit');
  await tool(project, 'ESLint', 'eslint', 'bin/eslint.js', [
    '--max-warnings',
    '0',
    ...files,
  ]);
  log('PASS ESLint');
  await tool(project, 'Vitest', 'vitest', 'vitest.mjs', [
    'run',
    '--root',
    project.dir,
    '--passWithNoTests=false',
  ]);
  log('PASS Vitest');
}

export async function unitFingerprint(project: Project): Promise<string> {
  const files = (await listFiles(project.dir)).filter(
    (file) =>
      !['gate.json', 'REPORT.md', 'PR-CARD.md'].some(
        (name) => file === join(project.dir, name),
      ),
  );
  const repo = dirname(dirname(project.dir));
  const inheritedConfig =
    /^(?:package\.json|pnpm-lock\.yaml|tsconfig(?:[.][\w-]+)?\.json|(?:eslint|vitest|vite)\.config\.[cm]?[jt]s)$/;
  for (const directory of [dirname(project.dir), repo]) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.isFile() && inheritedConfig.test(entry.name))
        files.push(join(directory, entry.name));
    }
  }
  return fingerprint(repo, files.sort());
}

export async function gate(dir: string, log: (line: string) => void) {
  const receipt = join(dir, 'gate.json');
  await rm(receipt, { force: true });
  const project = await openProject(dir);
  const unit = await unitFingerprint(project);
  const file = await currentCases(project);
  const diff = await replay(project, file.cases, file.capture);
  requireMatch(diff, 'Recorded replay');
  log(`PASS recorded replay ${diff.matched}/${diff.total}`);
  await checkSource(project, file.cases);
  log(
    'PASS source checks (any, suppressions, stubs, recorded-answer literals)',
  );
  const observed = new Set(file.cases.map(({ input }) => canonicalJson(input)));
  const inputs = generated(
    project,
    Math.min(32, project.config.casesPerTarget),
    (file.capture.seed ^ 0x9e3779b9) >>> 0,
  ).filter((input) => {
    const key = canonicalJson(input);
    if (observed.has(key)) return false;
    observed.add(key);
    return true;
  });
  if (inputs.length) {
    const probes = (await originalOutcomes(project, inputs, file.capture)).map(
      (item, index) => makeCase(item, 'generated', index),
    );
    const fresh = await replay(project, probes, file.capture);
    requireMatch(fresh, 'Fresh generated replay');
    log(`PASS fresh generated replay ${fresh.matched}/${fresh.total}`);
  } else {
    log('No unique fresh inputs in the configured domains');
  }
  await quality(project, log);
  if (
    unit !== (await unitFingerprint(project)) ||
    file.source !== (await sourceFingerprint(project))
  ) {
    throw new Error('Inputs changed during gate. Retry with stable files.');
  }
  const evidence = {
    version: 1,
    source: file.source,
    unit,
    cases: sha256(canonicalJson(file)),
    matched: diff.matched,
    freshMatched: inputs.length,
  };
  await writeJson(receipt, evidence);
  log('PASS gate');
  return evidence;
}
