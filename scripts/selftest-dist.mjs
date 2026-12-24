import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const directory = resolve(process.argv[2] ?? 'release');
const { name, version } = JSON.parse(
  await readFile(new URL('../packages/cli/package.json', import.meta.url)),
);
const file = name + '-' + version + '.tgz';
const archive = await readFile(join(directory, file));
const sidecar = await readFile(join(directory, file + '.sha256'), 'utf8');
const formula = await readFile(join(directory, 'ts-anything.rb'), 'utf8');
const scoop = JSON.parse(await readFile(join(directory, 'ts-anything.json')));

function verify(bytes, ruby, manifest) {
  const digest = createHash('sha256').update(bytes).digest('hex');
  const url = 'https://registry.npmjs.org/' + name + '/-/' + file;
  assert.equal(sidecar.trim(), digest + '  ' + file, 'checksum mismatch');
  assert.ok(
    ruby.includes('sha256 "' + digest + '"'),
    'formula checksum mismatch',
  );
  assert.ok(ruby.includes('url "' + url + '"'));
  assert.equal(manifest.hash, digest, 'Scoop checksum mismatch');
  assert.equal(manifest.url, url);
  assert.equal(manifest.version, version);
}

verify(archive, formula, scoop);
const corrupt = Buffer.from(archive);
corrupt[0] ^= 1;
assert.throws(() => verify(corrupt, formula, scoop), /checksum mismatch/);
assert.throws(
  () => verify(archive, formula.replace('sha256', 'wrong'), scoop),
  /formula checksum/,
);
assert.throws(
  () => verify(archive, formula, { ...scoop, hash: 'wrong' }),
  /Scoop checksum/,
);
console.log(
  'PASS archive and both manifests agree; rejected 3/3 corrupt distributions',
);
