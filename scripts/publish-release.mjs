import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execa } from 'execa';

const root = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(
  await readFile(join(root, 'packages/cli/package.json'), 'utf8'),
);
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
const dry = process.argv.includes('--dry-run');
const current = await execa(
  npm,
  ['view', `${manifest.name}@${manifest.version}`, 'version'],
  { reject: false },
);
if (!current.failed && current.stdout.trim() === manifest.version && !dry) {
  console.log(`${manifest.name}@${manifest.version} is already published`);
} else {
  if (
    current.failed &&
    !/E404|No match found|not in this registry/i.test(current.stderr)
  ) {
    throw new Error(`Unable to check registry version: ${current.stderr}`);
  }
  await execa(pnpm, ['build'], { cwd: root, stdio: 'inherit' });
  await execa(pnpm, ['pack:release'], { cwd: root, stdio: 'inherit' });
  const archive = join(
    root,
    'release',
    `${manifest.name}-${manifest.version}.tgz`,
  );
  await execa(
    npm,
    [
      'publish',
      archive,
      '--access',
      'public',
      '--provenance',
      ...(dry ? ['--dry-run'] : []),
    ],
    {
      cwd: root,
      stdio: 'inherit',
    },
  );
}
