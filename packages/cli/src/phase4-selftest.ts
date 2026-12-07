import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { equal, match } from 'node:assert/strict';
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execa } from 'execa';
import { ledger, ledgerPort } from './phase4-fixture.js';

const cli = fileURLToPath(new URL('./index.js', import.meta.url));

export async function phase4Selftest(log: (line: string) => void) {
  const root = await mkdtemp(join(tmpdir(), 'tsa-phase4-'));
  const unit = join(root, 'ts-port', 'ledger');
  const source = join(root, 'ledger.py');
  const handler = join(unit, 'src/app.ts');
  const inputs = join(unit, 'inputs.json');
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
    await mkdir(unit, { recursive: true });
    await writeFile(source, ledger);
    await writeFile(
      join(root, 'dump.cjs'),
      'const { existsSync, readFileSync } = require("node:fs"); const p = require("node:path").join(process.env.TS_ANYTHING_STATE, "ledger.json"); process.stdout.write(existsSync(p) ? readFileSync(p) : "[]");\n',
    );
    await writeFile(
      join(unit, 'app.json'),
      JSON.stringify({
        kind: 'http',
        original: [
          process.platform === 'win32' ? 'python' : 'python3',
          'ledger.py',
        ],
        offers: { routes: ['GET /retired'] },
      }),
    );
    await writeFile(
      inputs,
      JSON.stringify([
        { kind: 'http', path: '/items' },
        {
          kind: 'http',
          method: 'POST',
          path: '/items',
          body: Buffer.from('new widget').toString('base64'),
        },
        { kind: 'http', path: '/items' },
        { kind: 'http', method: 'POST', path: '/items' },
        { kind: 'http', path: '/missing' },
      ]),
    );
    await run(['app', 'front-door', unit]);
    await run([
      'app',
      'record',
      unit,
      '--inputs',
      inputs,
      '--effects',
      'http,smtp',
      '--db-dump',
      'node dump.cjs',
    ]);
    const recorded = JSON.parse(
      await readFile(join(unit, 'app-cases.json'), 'utf8'),
    ) as {
      cases: { expected: { effects: { kind: string }[]; database: string } }[];
    };
    equal(
      recorded.cases[1]?.expected.effects
        .map((effect) => effect.kind)
        .join(','),
      'http,smtp',
    );
    equal(
      Buffer.from(
        recorded.cases[1]?.expected.database ?? '',
        'base64',
      ).toString(),
      '["new widget"]',
    );
    const before = await run(['app', 'replay', unit]);
    match(before, /5\/5 app exchanges matched; fallback 5\/5 \(100.0%\)/);
    log(before);
    await run(['app', 'lift', unit], /zero fallback/);
    await run(['app', 'wire', unit, 'GET /unrecorded'], /recorded case/);
    await run(['app', 'wire', unit, 'GET /items']);
    await run(['app', 'replay', unit], /Not implemented/);
    await writeFile(handler, ledgerPort);
    const partial = await run(['app', 'replay', unit]);
    match(partial, /5\/5 app exchanges matched; fallback 3\/5 \(60.0%\)/);
    log(partial);
    for (const selector of ['POST /items', 'GET /missing'])
      await run(['app', 'wire', unit, selector]);
    for (const [old, next, field] of [
      [
        'await webhook(process.env.TS_ANYTHING_HTTP, label)',
        'await webhook(process.env.TS_ANYTHING_HTTP, label + "!")',
        'effects',
      ],
      ['await sendMail(label)', 'await sendMail(label + "!")', 'effects'],
      [
        'await writeFile(database, JSON.stringify([...current, label]))',
        'await writeFile(database, JSON.stringify(current))',
        'database',
      ],
    ]) {
      if (!old || !next || !field) throw new Error('Invalid ledger mutant');
      await writeFile(handler, ledgerPort.replace(old, next));
      await run(
        ['app', 'replay', unit],
        new RegExp(`Case 2 POST /items ${field}`),
      );
    }
    await writeFile(handler, ledgerPort);
    const after = await run(['app', 'replay', unit]);
    match(after, /5\/5 app exchanges matched; fallback 0\/5 \(0.0%\)/);
    log(after);
    await writeFile(handler, ledgerPort + '\n// changed revision\n');
    await run(['app', 'lift', unit], /evidence is stale/);
    await writeFile(handler, ledgerPort);
    await run(['app', 'lift', unit], /Attest the/);
    await run(
      ['obligations', root, '--check'],
      /Capture or waive routes:GET \/retired/,
    );
    const families = [
      'exports',
      'commands',
      'flags',
      'routes',
      'env',
      'failures',
    ];
    for (const family of families)
      await run([
        'obligations',
        'attest',
        unit,
        family,
        '--reason',
        'Reviewed the ledger entry points and effects.',
      ]);
    await run(
      [
        'obligations',
        'waive',
        unit,
        'routes:GET /typo',
        '--reason',
        'Unavailable',
      ],
      /Unknown obligation/,
    );
    const adr = await run([
      'obligations',
      'waive',
      unit,
      'routes:GET /retired',
      '--reason',
      'This historical path is deliberately retired.',
    ]);
    match(
      await readFile(adr.trim(), 'utf8'),
      /historical path is deliberately retired/,
    );
    await run(['obligations', root, '--check']);
    const lifted = await run(['app', 'lift', unit]);
    match(lifted, /fallback 0\/5/);
    await run(['app', 'wire', unit, '*'], /immutable/);
    await writeFile(source, ledger.replace('"missing"', '"changed"'));
    await run(['app', 'drift', unit], /Case 5 GET \/missing response/);
    await writeFile(source, ledger);
    await rename(source, join(root, 'ledger.disabled'));
    const child = spawn(
      process.execPath,
      [cli, 'app', 'front-door', unit, '--serve'],
      {
        cwd: root,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    const ended = once(child, 'exit');
    const output = createInterface({ input: child.stdout });
    try {
      const [line] = await once(output, 'line', {
        signal: AbortSignal.timeout(10_000),
      });
      const listening =
        typeof line === 'string' && line.startsWith('Listening on ')
          ? line.slice(13)
          : '';
      match(listening, /^http:\/\/127\.0\.0\.1:/);
      const result = await fetch(listening + '/items', {
        signal: AbortSignal.timeout(5000),
      });
      equal(result.status, 200);
      equal(await result.text(), '');
      const unknown = await fetch(listening + '/not-wired', {
        signal: AbortSignal.timeout(5000),
      });
      equal(unknown.status, 502);
      match(await unknown.text(), /no handler/);
    } finally {
      output.close();
      child.kill('SIGTERM');
      await ended;
    }
    log(
      'PASS HTTP/SMTP/database mutants rejected, ADRs checked, drift detected, and lifted HTTP server ran without the original',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
