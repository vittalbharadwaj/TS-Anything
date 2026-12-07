import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execa } from 'execa';

const root = fileURLToPath(new URL('..', import.meta.url));
const cli = join(root, 'packages/cli/dist/index.js');
const unit = join(root, 'examples/pyhumps/ts-port/humps');
const sample = dirname(dirname(unit));
const upstream = join(sample, 'upstream');
const archiveUrl =
  'https://files.pythonhosted.org/packages/c4/83/fa6f8fb7accb21f39e8f2b6a18f76f6d90626bdb0a5e5448e5cc9b8ab014/pyhumps-3.8.0.tar.gz';
const digest =
  '498026258f7ee1a8e447c2e28526c0bea9407f9a59c03260aee4bd6c04d681a3';
const argv = new Set(process.argv.slice(2));
const scratch = await mkdtemp(join(unit, '.replay-proof-'));

try {
  const archive =
    process.env.PYHUMPS_ARCHIVE || join(scratch, basename(archiveUrl));
  if (!process.env.PYHUMPS_ARCHIVE) {
    await execa('curl', [
      '--fail',
      '--silent',
      '--show-error',
      '--location',
      '--output',
      archive,
      archiveUrl,
    ]);
  }
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  if (hash.digest('hex') !== digest)
    throw new Error('pyhumps archive SHA-256 mismatch');
  const extracted = join(scratch, 'upstream');
  await mkdir(extracted);
  await execa('tar', [
    '-xzf',
    archive,
    '--strip-components=1',
    '-C',
    extracted,
  ]);
  await rm(upstream, { recursive: true, force: true });
  await rename(extracted, upstream);
  const optional = [
    ...(argv.has('--sandbox') ? ['--sandbox'] : []),
    ...(argv.has('--upstream-tests')
      ? ['--from-tests', '--', 'python', '-m', 'pytest', '-q']
      : []),
  ];
  const corpus = JSON.parse(
    await readFile(join(unit, 'proof-inputs.json'), 'utf8'),
  );
  const config = JSON.parse(
    await readFile(join(unit, 'ts-anything.json'), 'utf8'),
  );
  const inputs = join(scratch, 'inputs.json');
  await writeFile(
    inputs,
    JSON.stringify(
      corpus.flatMap((value) =>
        Object.keys(config.targets).map((target) => ({
          target,
          args: [value],
        })),
      ),
    ),
  );
  const capture = [
    'record',
    unit,
    '--inputs',
    inputs,
    '--pin-clock',
    '--messages',
    '--seed',
    '31284',
    ...optional,
  ];
  const run = (args) =>
    execa(process.execPath, [cli, ...args], { cwd: root, stdio: 'inherit' });
  await run(capture);
  const first = await readFile(join(unit, 'cases.json'));
  await run(capture);
  const second = await readFile(join(unit, 'cases.json'));
  if (!first.equals(second))
    throw new Error('Repeated capture produced different bytes');
  const cases = JSON.parse(first);
  const unique = new Set(cases.cases.map(({ input }) => JSON.stringify(input)));
  const targets = new Set(cases.cases.map(({ input }) => input.target));
  if (unique.size < 500 || targets.size !== 10)
    throw new Error('Proof coverage requirement was not met');
  console.log(
    `Reproducible recording · ${unique.size} distinct calls across ${targets.size} exports`,
  );
  await run(['diff', unit]);
  await run(['gate', unit]);
} finally {
  await rm(scratch, { recursive: true, force: true });
}
