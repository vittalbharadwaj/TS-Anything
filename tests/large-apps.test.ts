import { expect, test } from 'vitest';
import { cli } from '../proofs/v02/base58/app.js';
import { http } from '../proofs/v02/range/app.js';

test('a malformed range takes precedence over a missing file', async () => {
  const result = await http({
    method: 'HEAD',
    path: '/missing-4495',
    headers: { range: ['wrong=4495'] },
  });
  expect(result.status).toBe(400);
  expect(result.body).toBe('');
});

test('Base58Check preserves leading zero bytes and rejects a bad checksum', () => {
  const stdin = Buffer.from([0, 0, 1, 2, 3]).toString('base64');
  const encoded = cli({ argv: ['--check'], stdin }).stdout;
  expect(cli({ argv: ['-cd'], stdin: encoded }).stdout).toBe(stdin);
  expect(
    cli({ argv: ['-cd'], stdin: Buffer.from('123').toString('base64') }).code,
  ).toBe(1);
});
