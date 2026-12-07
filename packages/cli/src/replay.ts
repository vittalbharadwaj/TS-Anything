import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execa } from 'execa';
import ts from 'typescript';
import { z } from 'zod';
import {
  compare,
  outcomeSchema,
  type CaptureOptions,
  type Case,
} from '../../core/src/index.js';
import { listFiles, type Project } from './project.js';

export function sourceFiles(project: Pick<Project, 'dir'>): Promise<string[]> {
  return listFiles(join(project.dir, 'src')).then((files) =>
    files.filter((file) => /\.m?ts$/.test(file) && !/\.d\.m?ts$/.test(file)),
  );
}

function outputName(file: string): string {
  return file.replace(/\.mts$/, '.mjs').replace(/\.ts$/, '.js');
}

export async function buildPort(
  project: Pick<Project, 'dir' | 'entry'>,
  scratch: string,
): Promise<string> {
  await writeFile(join(scratch, 'package.json'), '{"type":"module"}');
  const files = await sourceFiles(project);
  if (!files.includes(project.entry))
    throw new Error('Port entry is missing or is a symlink');
  for (const file of files) {
    const output = ts.transpileModule(await readFile(file, 'utf8'), {
      fileName: file,
      reportDiagnostics: true,
      compilerOptions: {
        target: ts.ScriptTarget.ES2023,
        module: ts.ModuleKind.ESNext,
        rewriteRelativeImportExtensions: true,
        verbatimModuleSyntax: true,
      },
    });
    const errors =
      output.diagnostics?.filter(
        (item) => item.category === ts.DiagnosticCategory.Error,
      ) ?? [];
    if (errors.length)
      throw new Error(
        ts.formatDiagnosticsWithColorAndContext(errors, {
          getCanonicalFileName: (path) => path,
          getCurrentDirectory: () => project.dir,
          getNewLine: () => '\n',
        }),
      );
    const target = join(scratch, outputName(relative(project.dir, file)));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, output.outputText);
  }
  return join(scratch, outputName(relative(project.dir, project.entry)));
}

export async function runPort(
  project: Project,
  entry: string,
  cases: Case[],
  capture: CaptureOptions,
) {
  const worker = fileURLToPath(new URL('./replay-worker.js', import.meta.url));
  const child = await execa(process.execPath, [worker], {
    cwd: project.dir,
    input: JSON.stringify({
      entry,
      inputs: cases.map((item) => item.input),
      capture,
    }),
    reject: false,
    maxBuffer: 64 * 1024 * 1024,
    timeout: 30_000,
    env: { TZ: 'UTC' },
  });
  if (child.failed)
    throw new Error(
      `Port replay failed: ${child.stderr || child.shortMessage}`,
    );
  if (child.stderr.length)
    throw new Error(`Unexpected output outside a port case: ${child.stderr}`);
  try {
    return compare(
      cases,
      z.array(outcomeSchema).parse(JSON.parse(child.stdout)),
    );
  } catch (error) {
    throw new Error(
      'Port replay returned invalid outcomes or output outside a case',
      { cause: error },
    );
  }
}

export async function replay(
  project: Project,
  cases: Case[],
  capture: CaptureOptions,
) {
  const scratch = await mkdtemp(join(project.dir, '.replay-'));
  try {
    return await runPort(
      project,
      await buildPort(project, scratch),
      cases,
      capture,
    );
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
