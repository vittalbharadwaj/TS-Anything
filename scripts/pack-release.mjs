import { createHash } from 'node:crypto';
import { copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execa } from 'execa';

const root = fileURLToPath(new URL('..', import.meta.url));
const pkg = join(root, 'packages/cli');
const directory = resolve(process.argv[2] ?? join(root, 'release'));
const manifest = JSON.parse(await readFile(join(pkg, 'package.json')));
await mkdir(directory, { recursive: true });
for (const name of ['README.md', 'LICENSE', 'llms.txt'])
  await copyFile(join(root, name), join(pkg, name));
await cp(join(root, 'docs'), join(pkg, 'docs'), { recursive: true });
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
await execa(pnpm, ['pack', '--pack-destination', directory], {
  cwd: pkg,
  stdio: 'inherit',
});
const filename = `${manifest.name}-${manifest.version}.tgz`;
const bytes = await readFile(join(directory, filename));
const sha = createHash('sha256').update(bytes).digest('hex');
await writeFile(join(directory, filename + '.sha256'), `${sha}  ${filename}\n`);
const url = `https://registry.npmjs.org/${manifest.name}/-/${filename}`;
for (const [template, output] of [
  ['homebrew.rb.in', 'ts-anything.rb'],
  ['scoop.json.in', 'ts-anything.json'],
]) {
  const content = await readFile(join(root, 'packaging', template), 'utf8');
  await writeFile(
    join(directory, output),
    content
      .replaceAll('@VERSION@', manifest.version)
      .replaceAll('@URL@', url)
      .replaceAll('@SHA256@', sha),
  );
}
console.log(`Packed ${filename} · SHA-256 ${sha}`);
