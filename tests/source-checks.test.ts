import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from 'vitest';
import { checkSource } from '../packages/cli/src/source-checks.js';

test('parameter properties initialize state and empty ordinary methods still fail', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ts-anything-constructor-'));
  try {
    await mkdir(join(dir, 'src'));
    const port = join(dir, 'src/port.ts');
    await writeFile(
      port,
      'export class Box { constructor(public value: number) {} }',
    );
    await expect(checkSource({ dir }, [])).resolves.toBeUndefined();
    await writeFile(
      port,
      'export class Box { constructor(public value: number) {} store() {} }',
    );
    await expect(checkSource({ dir }, [])).rejects.toThrow(
      'empty implementation',
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
