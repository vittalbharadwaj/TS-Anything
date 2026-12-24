import { deepStrictEqual, equal, match } from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execa } from 'execa';

const cli = fileURLToPath(new URL('./index.js', import.meta.url));

export async function phase2Selftest(log: (line: string) => void) {
  const root = await mkdtemp(join(tmpdir(), 'tsa-phase2-'));
  async function command(args: string[], failure?: RegExp) {
    const result = await execa(process.execPath, [cli, ...args], {
      cwd: root,
      reject: false,
    });
    if (failure) {
      equal(result.exitCode, 1, result.stdout + result.stderr);
      match(result.stdout + result.stderr, failure);
    } else {
      equal(result.exitCode, 0, result.stdout + result.stderr);
    }
    return result.stdout;
  }
  try {
    // Use LF for the fixture and its switched Python caller, just like Node.
    const py =
      'import sys\nsys.stdout.reconfigure(newline="\\n")\n' +
      'def add(value):\n    if value < 0: raise ValueError("negative")\n    print("call", value)\n    return value + 1\n';
    const js =
      'export function add(value) { if (value < 0) throw new RangeError("negative"); console.log("call", value); return value + 1; }\n';
    const fixture = join(root, 'input');
    await mkdir(fixture);
    await writeFile(join(fixture, 'source.py'), py);
    await writeFile(join(fixture, 'source.mjs'), js);
    await writeFile(
      join(fixture, 'suite.mjs'),
      'import assert from "node:assert/strict"; import {add} from "./source.mjs"; assert.equal(add(1048576), 1048577);\n',
    );
    const domains = join(root, 'domains.json');
    await writeFile(
      domains,
      JSON.stringify({ add: [{ kind: 'integer', min: 0, max: 1000000 }] }),
    );
    const inputs = join(root, 'inputs.json');
    await writeFile(inputs, JSON.stringify([{ target: 'add', args: [-1] }]));
    for (const [extension, name, source] of [
      ['mjs', 'js-port', js],
      ['py', 'py-port', py],
    ] as const) {
      const original = join(fixture, `source.${extension}`);
      const dir = join(root, 'ts-port', name);
      const entry = join(dir, 'src/port.ts');
      await command([
        'bridge',
        root,
        original,
        '--name',
        name,
        '--domains',
        domains,
      ]);
      await command(
        ['bridge', root, original, '--name', name, '--domains', domains],
        /EEXIST/,
      );
      const flags =
        extension === 'mjs' ? ['--from-tests', '--', 'node', 'suite.mjs'] : [];
      const captured = await command([
        'record',
        dir,
        '--messages',
        '--inputs',
        inputs,
        ...flags,
      ]);
      if (extension === 'mjs') match(captured, /1 from tests/);
      await command(['gate', dir], /Recorded replay/);
      await command(['enable', dir], /gate\.json/);
      const prefix =
        extension === 'py' ? 'class ValueError extends Error {}\n' : '';
      const guard = `if (value < 0) throw new ${extension === 'py' ? 'ValueError' : 'RangeError'}("negative"); console.log("call", value);`;
      const valid = `${prefix}function migrated(value: number) { ${guard} return value + 1; } export {migrated as add};\n`;
      await writeFile(entry, valid);
      const configPath = join(dir, 'ts-anything.json');
      const config = JSON.parse(await readFile(configPath, 'utf8')) as Record<
        string,
        unknown
      >;
      await writeFile(
        configPath,
        JSON.stringify({ ...config, casesPerTarget: 8 }),
      );
      await command([
        'record',
        dir,
        '--messages',
        '--inputs',
        inputs,
        ...flags,
      ]);
      await command(['gate', dir]);
      if (extension === 'py') {
        const slow = `${prefix}export async function add(value: number) { ${guard} await new Promise<void>((resolve) => setTimeout(resolve, 30)); return value + 1; }\n`;
        await writeFile(entry, slow);
        await command(['gate', dir]);
        const measured = await command(['bench', dir, '--rounds', '3']);
        match(measured, /port slower/);
        await command(['report', dir]);
        match(await readFile(join(dir, 'REPORT.md'), 'utf8'), /port slower/);
        log(measured);
      }
      await command(['report', dir]);
      match(await readFile(join(dir, 'PR-CARD.md'), 'utf8'), /Gate: passed/);
      await command(['enable', dir]);
      const active = await readFile(original, 'utf8');
      match(active, /ts-anything:begin/);
      const result =
        extension === 'py'
          ? await execa(
              process.platform === 'win32' ? 'python' : 'python3',
              [
                '-c',
                'from source import add; assert hasattr(add, "__wrapped__"); print(add(15)); exec("try:\\n add(-1)\\nexcept ValueError as error:\\n print(error)")',
              ],
              { cwd: fixture },
            )
          : await execa(
              process.execPath,
              [
                '--input-type=module',
                '-e',
                "import {add} from './source.mjs'; if (add.name !== 'migrated') throw Error('switch bypassed'); console.log(add(15)); try {add(-1)} catch(e) { if (!(e instanceof RangeError)) throw e; console.log(e.message); }",
              ],
              { cwd: fixture },
            );
      equal(result.stdout, 'call 15\n16\nnegative');
      await writeFile(
        original,
        active.replace('ts-anything:end', 'ts-anything:damaged'),
      );
      await command(['disable', dir], /modified or removed/);
      await writeFile(original, active);
      await command(['disable', dir]);
      equal(await readFile(original, 'utf8'), source);
      const good = await readFile(entry, 'utf8');
      const file = JSON.parse(
        await readFile(join(dir, 'cases.json'), 'utf8'),
      ) as { cases: { input: { args: { nodes: { v: number[] }[] } } }[] };
      const sampled = file.cases.map((item) => item.input.args.nodes[0]?.v[0]);
      await writeFile(
        entry,
        `${prefix}export function add(value: number) { ${guard} return ${JSON.stringify(sampled)}.includes(value) ? value + 1 : value - 1; }\n`,
      );
      await command(['diff', dir]);
      await command(['fuzz', dir, '--count', '12'], /Fuzz 0\/12/);
      match(
        await readFile(
          join(dir, '.ts-anything-state/fuzz-failures.json'),
          'utf8',
        ),
        /"target":"add"/,
      );
      await command(['enable', dir], /Stale gate receipt/);
      await command(['report', dir]);
      match(
        await readFile(join(dir, 'REPORT.md'), 'utf8'),
        /Gate: missing or stale/,
      );
      const status = JSON.parse(await command(['map', root])) as {
        unit: string;
        status: string;
        enabled: boolean;
      }[];
      const row = status.find((item) => item.unit === name);
      deepStrictEqual([row?.status, row?.enabled], ['missing or stale', false]);
      await writeFile(entry, good);
      log(
        `PASS ${name} rejected stub, ungated switch, modified marker, stale receipt, and 12 fresh fuzz failures`,
      );
    }
    const items = (await command(['log', root]))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { action: string });
    for (const action of [
      'bridge',
      'record',
      'gate',
      'enable',
      'disable',
      'fuzz',
      'bench',
    ]) {
      equal(
        items.some((item) => item.action === action),
        true,
      );
    }
    log(`PASS append-only audit retained ${items.length} events`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
