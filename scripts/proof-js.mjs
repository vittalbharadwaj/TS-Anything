import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execa } from 'execa';

const root = fileURLToPath(new URL('..', import.meta.url));
const sample = join(root, 'examples/escape-string-regexp');
const unit = join(sample, 'ts-port/escape');
const scratch = await mkdtemp(join(unit, '.replay-proof-'));
try {
  const archive = process.env.ESCAPE_ARCHIVE || join(scratch, 'upstream.tgz');
  if (!process.env.ESCAPE_ARCHIVE) {
    await execa('curl', [
      '-fsSL',
      '-o',
      archive,
      'https://registry.npmjs.org/escape-string-regexp/-/escape-string-regexp-5.0.0.tgz',
    ]);
  }
  const digest = createHash('sha256')
    .update(await readFile(archive))
    .digest('hex');
  assert.equal(
    digest,
    'c8b662afe8aa2b852ecc27d766e584a502f8351fbbd890611f2509bf083d28e6',
  );
  const extracted = join(scratch, 'source');
  await mkdir(extracted);
  await execa('tar', [
    '-xzf',
    archive,
    '-C',
    extracted,
    '--strip-components=1',
  ]);
  await rm(join(sample, 'upstream'), { force: true, recursive: true });
  await rename(extracted, join(sample, 'upstream'));
  const inputs = join(scratch, 'inputs.json');
  await writeFile(
    inputs,
    JSON.stringify(
      [null, 1, false, [], {}, '', '/', '[a-z]', '📦^'].map((value) => ({
        target: 'default',
        args: [value],
      })),
    ),
  );
  const run = (command, args = []) =>
    execa(
      process.execPath,
      [join(root, 'packages/cli/dist/index.js'), command, unit, ...args],
      { cwd: root, stdio: 'inherit' },
    );
  await run('record', [
    '--pin-clock',
    '--messages',
    '--seed',
    '551',
    '--inputs',
    inputs,
  ]);
  const first = await readFile(join(unit, 'cases.json'));
  await run('record', [
    '--pin-clock',
    '--messages',
    '--seed',
    '551',
    '--inputs',
    inputs,
  ]);
  assert.ok(first.equals(await readFile(join(unit, 'cases.json'))));
  const unique = new Set(
    JSON.parse(first).cases.map(({ input }) => JSON.stringify(input)),
  ).size;
  assert.ok(unique >= 500);
  console.log(
    `Reproducible JavaScript recording · ${unique} distinct calls · archive sha256 ${digest}`,
  );
  await run('diff');
  await run('gate');
} finally {
  await rm(scratch, { force: true, recursive: true });
}
