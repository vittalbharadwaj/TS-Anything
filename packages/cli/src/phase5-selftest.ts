import { equal, match } from 'node:assert/strict';
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execa } from 'execa';
import { goEnvironment, goExecutable } from '../../recorders/src/go.js';

const cli = fileURLToPath(new URL('./index.js', import.meta.url));

export async function phase5Selftest(log: (line: string) => void) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'tsa-phase5-')));
  const source =
    'package fixture\n\nfunc Count(value int) int { return value*2+1 }\n//go:noinline\nfunc Busy(value int) int { for i:=0;i<30000000;i++{value=value*31^i};return value }\n';
  const unit = join(root, 'ts-port', 'count');
  const entry = join(unit, 'src/port.ts');
  function fixture() {
    return [
      writeFile(
        join(root, 'go.mod'),
        'module example.test/fixture\n\ngo 1.22\n',
      ),
      writeFile(join(root, 'count.go'), source),
      writeFile(
        join(root, 'count_test.go'),
        'package fixture\nimport "testing"\nfunc TestCount(t *testing.T){if Count(15)!=31{t.Fatal("wrong count")}}\nfunc TestProfile(t *testing.T){for i:=0;i<12;i++{if Busy(i)==17{t.Fatal(i)}}}\n',
      ),
      writeFile(
        join(root, 'domains.json'),
        '{"Count":[{"kind":"integer","min":0,"max":100000}]}',
      ),
      writeFile(
        join(root, 'cmd', 'main.go'),
        'package main\nimport("fmt";"example.test/fixture")\nfunc main(){fmt.Println(fixture.Count(5))}\n',
      ),
    ];
  }
  async function run(args: string[], expected?: RegExp) {
    const result = await execa(process.execPath, [cli, ...args], {
      cwd: root,
      reject: false,
    });
    equal(result.exitCode, expected ? 1 : 0, result.stdout + result.stderr);
    if (expected) match(result.stdout + result.stderr, expected);
    return result.stdout;
  }
  try {
    await mkdir(join(root, 'cmd'));
    await Promise.all(fixture());
    const goPlan = await run(['analyze', root]);
    match(goPlan, /"language": "go"[\s\S]*"name": "Count"/);
    const measured = await run([
      'profile',
      root,
      '--',
      'go',
      'test',
      '-run',
      '^TestProfile$',
      '.',
    ]);
    match(measured, /"name": "Busy"/);
    await run([
      'bridge',
      root,
      'count.go',
      '--targets',
      'Count',
      '--domains',
      'domains.json',
    ]);
    match(
      await run([
        'record',
        unit,
        '--from-tests',
        '--',
        'go',
        'test',
        '-run',
        '^TestCount$',
        '.',
      ]),
      /1 from tests/,
    );
    await writeFile(
      entry,
      'export function Count(value: number) { return value * 2; }\n',
    );
    await run(['diff', unit], /0\/65/);
    await run(['gate', unit], /Recorded replay/);
    await run(['enable', unit], /gate\.json/);
    // The test-mode environment mark reveals which compiled implementation ran.
    const correct =
      'export function Count(value: number) { if (process.env.TSA_TEST_OVERLAY === "1") console.error("TypeScript overlay"); return value * 2 + 1; }\n';
    await writeFile(entry, correct);
    const config = join(unit, 'tsconfig.json');
    const previous = JSON.parse(await readFile(config, 'utf8')) as {
      compilerOptions: Record<string, unknown>;
    };
    const { createRequire } = await import('node:module');
    const { dirname } = await import('node:path');
    previous.compilerOptions.typeRoots = [
      dirname(
        dirname(
          createRequire(import.meta.url).resolve('@types/node/package.json'),
        ),
      ),
    ];
    previous.compilerOptions.types = ['node'];
    await writeFile(config, JSON.stringify(previous));
    await run(['gate', unit]);
    const enabled = await run(['enable', unit]);
    const overlay = enabled.trim().split('-overlay=')[1];
    if (!overlay) throw new Error('Go enable did not provide an overlay');
    const env = {
      ...goEnvironment(unit),
      TS_ANYTHING_ORIGINAL: '0',
      TSA_TEST_OVERLAY: '1',
    };
    const observed = await execa(
      goExecutable(),
      ['run', '-overlay', overlay, './cmd'],
      { cwd: root, env, timeout: 120_000 },
    );
    equal(observed.stdout, '11');
    equal(observed.stderr, 'TypeScript overlay');
    await run(['disable', unit]);
    equal(await readFile(join(root, 'count.go'), 'utf8'), source);
    const disabledOverlay = await execa(
      goExecutable(),
      ['run', '-overlay', overlay, './cmd'],
      { cwd: root, env, reject: false, timeout: 120_000 },
    );
    equal(disabledOverlay.exitCode, 1);
    await writeFile(entry, correct + '// stale\n');
    await run(['enable', unit], /Stale gate receipt/);
    log(
      'PASS Go analyzer, real CPU profiling, test capture, diff, gate, native overlay, disable, and stale-switch rejection',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
