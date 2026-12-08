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
const formula = [
  'class TsAnything < Formula',
  '  desc "Record source behavior and verify TypeScript ports"',
  '  homepage "https://www.npmjs.com/package/ts-anything"',
  `  url "https://registry.npmjs.org/ts-anything/-/${filename}"`,
  `  sha256 "${sha}"`,
  '  license "MIT"',
  '',
  '  depends_on "node"',
  '  depends_on "python@3.12"',
  '  depends_on "go"',
  '',
  '  def install',
  '    system "npm", "pack", "--pack-destination", buildpath',
  `    system "npm", "install", "--global", "--no-audit", "--prefix", libexec, buildpath/"${filename}"`,
  '    bin.install_symlink libexec/"bin/ts-anything"',
  '  end',
  '',
  '  test do',
  `    assert_match "${manifest.version}", shell_output("#{bin}/ts-anything --version")`,
  '  end',
  'end',
  '',
].join('\n');
await writeFile(join(directory, 'ts-anything.rb'), formula);
console.log(`Packed ${filename} · SHA-256 ${sha}`);
