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
const sample = join(root, 'examples/levenshtein');
const unit = join(sample, 'ts-port/distance');
const scratch = await mkdtemp(join(unit, '.replay-proof-'));
try {
  const version = 'v1.2.1';
  const archive =
    process.env.LEVENSHTEIN_ARCHIVE || join(scratch, 'module.zip');
  if (!process.env.LEVENSHTEIN_ARCHIVE) {
    await execa('curl', [
      '-fsSL',
      '-o',
      archive,
      `https://proxy.golang.org/github.com/agnivade/levenshtein/@v/${version}.zip`,
    ]);
  }
  const hash = createHash('sha256')
    .update(await readFile(archive))
    .digest('hex');
  assert.equal(
    hash,
    '26bdb12f38a5ca1c45a666e8dea1c409189a383443fa14f4ff04f75af7022534',
  );
  const directory = join(scratch, 'source');
  await mkdir(directory);
  await execa(process.platform === 'win32' ? 'python' : 'python3', [
    '-m',
    'zipfile',
    '-e',
    archive,
    directory,
  ]);
  await rm(join(sample, 'upstream'), { recursive: true, force: true });
  await rename(
    join(directory, `github.com/agnivade/levenshtein@${version}`),
    join(sample, 'upstream'),
  );
  const path = join(scratch, 'inputs.json');
  const pairs = [
    ['', ''],
    ['', '🦉𐐨'],
    ['foo', 'foo'],
    ['café', 'cafe'],
    ['replay', 'reply'],
    ['abcd', 'acbd'],
  ];
  await writeFile(
    path,
    JSON.stringify(pairs.map((args) => ({ target: 'ComputeDistance', args }))),
  );
  const run = (action, args = []) =>
    execa(
      process.execPath,
      [join(root, 'packages/cli/dist/index.js'), action, unit, ...args],
      { cwd: root, stdio: 'inherit' },
    );
  await run('record', ['--inputs', path, '--seed', '812']);
  const first = await readFile(join(unit, 'cases.json'));
  await run('record', ['--inputs', path, '--seed', '812']);
  assert.ok(first.equals(await readFile(join(unit, 'cases.json'))));
  const distinct = new Set(
    JSON.parse(first).cases.map((item) => JSON.stringify(item.input)),
  ).size;
  assert.ok(distinct >= 500);
  console.log(
    `Reproducible Go recording · ${distinct} distinct calls · archive sha256 ${hash}`,
  );
  await run('diff');
  await run('gate');
} finally {
  await rm(scratch, { recursive: true, force: true });
}
