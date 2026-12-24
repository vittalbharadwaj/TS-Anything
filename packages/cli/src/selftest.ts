import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describeMismatch } from '../../core/src/index.js';
import { gate } from './gate.js';
import { openProject } from './project.js';
import { record } from './record.js';
import { replay } from './replay.js';

const require = createRequire(import.meta.url);

const original = `
import datetime, random, sys

# Match the Node fixture's LF output even on Windows.
sys.stdout.reconfigure(newline="\\n")
sys.stderr.reconfigure(newline="\\n")

def clock():
    return [datetime.datetime.now(datetime.timezone.utc), random.random()]

def convert(value):
    if value < 0:
        raise ValueError("negative input")
    print("out", value)
    print("err", value, file=sys.stderr)
    shared = {"ready": True}
    return [value + 71, -0.0, float("nan"), {"state": "ready"}, [shared, shared]]
`;

const correct = `
class ValueError extends Error {}
export function clock(): [Date, number] {
  return [new Date(), Math.random()];
}
export function convert(value: number): unknown {
  if (value < 0) throw new ValueError('negative input');
  console.log('out', value);
  console.error('err', value);
  const shared = { ready: true };
  return [value + 71, -0, Number.NaN, { state: 'ready' }, [shared, shared]];
}
`;

const behavior = [
  ['wrong value', 'value + 71', 'value + 72', '/result/value/'],
  [
    'wrong error type',
    'throw new ValueError',
    'throw new TypeError',
    '/result/type',
  ],
  [
    'wrong error message',
    'negative input',
    'negative value',
    '/result/message',
  ],
  ['lost stdout', "console.log('out', value);", '', '/stdout'],
  ['lost stderr', "console.error('err', value);", '', '/stderr'],
  [
    'changed stderr newline',
    "console.error('err', value);",
    "console.error('err', value + '\\r');",
    '/stderr',
  ],
  ['changed signed zero', ', -0,', ', 0,', '/result/value/'],
  ['changed NaN', 'Number.NaN', 'null', '/result/value/'],
  ['changed shape', "state: 'ready'", "status: 'ready'", '/result/value/'],
  [
    'lost alias',
    '[shared, shared]',
    '[shared, { ready: true }]',
    '/result/value/',
  ],
  [
    'extra output',
    "console.log('out', value);",
    "console.log('out', value, '!');",
    '/stdout',
  ],
] as const;

const qualityCases = [
  [
    'explicit any',
    '\nexport function passthrough(value: any) { return value; }',
    'explicit any is forbidden',
  ],
  [
    'TypeScript suppression',
    '\n// @ts-ignore\nexport const marker = 1;',
    'suppression comments are forbidden',
  ],
  [
    'stub',
    "\nexport function future() { throw new Error('Not implemented'); }",
    'unimplemented stub',
  ],
  [
    'pasted answers',
    '\nexport const answers = { a: 71, b: 72, c: 73 };',
    'lookup table contains multiple recorded answers',
  ],
  [
    'type error',
    '\nexport const marker: number = "text";',
    'tsc --noEmit failed',
  ],
  [
    'lint error',
    '\nexport function broken() { debugger; return true; }',
    'ESLint failed',
  ],
] as const;

async function mustReject(action: () => Promise<unknown>, expected: string) {
  try {
    await action();
  } catch (error) {
    if (error instanceof Error && error.message.includes(expected)) return;
    throw error;
  }
  throw new Error(`Gate unexpectedly accepted mutant expecting ${expected}`);
}

export async function selftest(log: (line: string) => void) {
  const root = await mkdtemp(join(tmpdir(), 'ts-anything-selftest-'));
  const source = join(root, 'original');
  const unit = join(root, 'ts-port', 'unit');
  const port = join(unit, 'src', 'port.ts');
  const testFile = join(unit, 'port.test.mjs');
  const goodTest =
    'import { convert } from "./src/port.ts"; test("calls the port", () => { expect(convert(2)[0]).toBe(73); });\n';
  try {
    await mkdir(source);
    await mkdir(join(unit, 'src'), { recursive: true });
    await writeFile(join(source, 'original.py'), original);
    await writeFile(
      join(unit, 'ts-anything.json'),
      JSON.stringify({
        source: '../../original',
        module: 'original',
        targets: { clock: [], convert: [{ kind: 'integer', min: -1, max: 3 }] },
      }),
    );
    await writeFile(
      join(unit, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: { strict: true, target: 'ES2023', module: 'NodeNext' },
        include: ['src/**/*.ts'],
      }),
    );
    const parser = pathToFileURL(
      require.resolve('@typescript-eslint/parser'),
    ).href;
    await writeFile(
      join(unit, 'eslint.config.mjs'),
      `import parser from ${JSON.stringify(parser)};
export default [{ files: ['**/*.ts'], languageOptions: { parser }, rules: { 'no-debugger': 'error' } }];\n`,
    );
    await writeFile(
      join(unit, 'vitest.config.mjs'),
      'export default { test: { globals: true } };\n',
    );
    await writeFile(testFile, goodTest);
    await writeFile(port, correct);
    const project = await openProject(unit);
    const file = await record(project, {
      seed: 42,
      pinClock: true,
      messages: true,
      sandbox: false,
    });
    await gate(unit, () => undefined);
    log('PASS control port passed gate');

    for (const [label, from, to, channel] of behavior) {
      await writeFile(port, correct.replace(from, to));
      const diff = await replay(project, file.cases, file.capture);
      if (!diff.mismatches.some((item) => item.path.includes(channel))) {
        throw new Error(
          `Diff missed ${label}: ${diff.mismatches.map(describeMismatch).join(', ')}`,
        );
      }
      await mustReject(() => gate(unit, () => undefined), 'Recorded replay');
      log(`PASS diff and gate rejected ${label}`);
    }

    for (const [label, addition, reason] of qualityCases) {
      await writeFile(port, correct + addition);
      await mustReject(() => gate(unit, () => undefined), reason);
      log(`PASS gate rejected ${label}`);
    }
    await writeFile(port, correct);
    await writeFile(testFile, 'test("fails", () => { expect(1).toBe(2); });\n');
    await mustReject(() => gate(unit, () => undefined), 'Vitest failed');
    log('PASS gate rejected failing tests');
    await mustReject(() => readFile(join(unit, 'gate.json')), 'ENOENT');
    log(
      `Selftest passed: ${behavior.length}/${behavior.length} wrong ports rejected by diff and gate, ${qualityCases.length + 1}/${qualityCases.length + 1} quality failures rejected by gate`,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
