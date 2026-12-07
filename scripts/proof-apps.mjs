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

const cli = fileURLToPath(
  new URL('../packages/cli/dist/index.js', import.meta.url),
);
const root = fileURLToPath(new URL('..', import.meta.url));
const scratch = await mkdtemp(join(root, '.replay-app-proof-'));
const unit = join(scratch, 'ts-port', 'is-docker');

try {
  const archive =
    process.env.IS_DOCKER_ARCHIVE || join(scratch, 'upstream.tgz');
  if (!process.env.IS_DOCKER_ARCHIVE) {
    await execa('curl', [
      '-fsSL',
      '-o',
      archive,
      'https://registry.npmjs.org/is-docker/-/is-docker-3.0.0.tgz',
    ]);
  }
  const hash = createHash('sha256')
    .update(await readFile(archive))
    .digest('hex');
  assert.equal(
    hash,
    '1a230b0b25c81eff06bdee3856a742fd17260169b0bf958de9368c4b3ce2ddee',
  );
  await mkdir(join(scratch, 'upstream'));
  await execa('tar', [
    '-xzf',
    archive,
    '-C',
    join(scratch, 'upstream'),
    '--strip-components=1',
  ]);
  await mkdir(unit, { recursive: true });
  await writeFile(
    join(unit, 'app.json'),
    JSON.stringify({
      kind: 'cli',
      original: [process.execPath, 'upstream/cli.js'],
    }),
  );
  const inputs = join(unit, 'inputs.json');
  await writeFile(
    inputs,
    JSON.stringify([
      { kind: 'cli', argv: [] },
      { kind: 'cli', argv: ['unused'] },
      {
        kind: 'cli',
        argv: [],
        stdin: Buffer.from('ignored data').toString('base64'),
      },
    ]),
  );
  const run = (args, fail = false) =>
    execa(process.execPath, [cli, ...args], {
      cwd: scratch,
      input: '',
      stdio: ['pipe', 'pipe', 'pipe'],
      reject: !fail,
    });
  console.log(`is-docker@3.0.0 CLI archive sha256 ${hash}`);
  await run(['app', 'front-door', unit]);
  await run(['app', 'record', unit, '--inputs', inputs]);
  const initial = await run(['app', 'replay', unit]);
  assert.match(initial.stdout, /fallback 3\/3 \(100.0%\)/);
  console.log(initial.stdout);
  assert.equal((await run(['app', 'lift', unit], true)).exitCode, 1);
  const path = join(unit, 'src/app.ts');
  const port = `
import { stat, readFile } from 'node:fs/promises';
export async function cli() {
  const marker = await stat('/.dockerenv').then(() => true, () => false);
  const groups = marker ? '' : await readFile('/proc/self/cgroup', 'utf8').catch(() => '');
  return { kind: 'cli', code: marker || groups.indexOf('docker') >= 0 ? 0 : 2, stdout: '', stderr: '', signal: null };
}
`;
  await run(['app', 'wire', unit, '*']);
  await writeFile(path, port.replace('? 0 : 2', '? 2 : 0'));
  const wrong = await run(['app', 'replay', unit], true);
  assert.equal(wrong.exitCode, 1);
  assert.match(wrong.stdout, /0\/3 app exchanges matched/);
  await writeFile(path, port);
  const final = await run(['app', 'replay', unit]);
  assert.match(final.stdout, /fallback 0\/3 \(0.0%\)/);
  console.log(final.stdout);
  for (const family of [
    'exports',
    'commands',
    'flags',
    'routes',
    'env',
    'failures',
  ]) {
    await run([
      'obligations',
      'attest',
      unit,
      family,
      '--reason',
      'Reviewed the pinned executable, its source library, and its process contract.',
    ]);
  }
  console.log((await run(['app', 'lift', unit])).stdout);
  const original = JSON.parse(
    await readFile(join(unit, 'app-cases.json'), 'utf8'),
  ).cases[0].expected.response;
  await rename(
    join(scratch, 'upstream/cli.js'),
    join(scratch, 'original.disabled'),
  );
  const lifted = await run(['app', 'front-door', unit, '--serve', '--'], true);
  assert.equal(lifted.exitCode, original.code);
  assert.equal(
    lifted.stdout,
    Buffer.from(original.stdout, 'base64').toString(),
  );
  assert.equal(
    lifted.stderr,
    Buffer.from(original.stderr, 'base64').toString(),
  );
  console.log(
    `Lifted CLI ran with its original entry removed (exit ${lifted.exitCode})`,
  );
} finally {
  await rm(scratch, { recursive: true, force: true });
}

await execa(process.execPath, [cli, 'selftest', '--phase', '4'], {
  cwd: root,
  stdio: 'inherit',
});
