import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { expect, test } from 'vitest';
import ts from 'typescript';
import { switchBlock, replaceSource } from '../packages/bridges/src/index.js';
import { encode, makeCase } from '../packages/core/src/index.js';
import { createMcpServer } from '../packages/mcp/src/index.js';
import {
  recordedPairs,
  checkRecordedPairs,
} from '../packages/cli/src/recorded-pairs.js';

test('matches decoded answers to recorded keys and leaves unrelated lookup data alone', () => {
  const values = [
    ['first', 12],
    ['second', 34],
    ['third', 56],
  ] as const;
  const pairs = recordedPairs(
    values.map(([key, value], i) =>
      makeCase(
        {
          input: { target: 'score', args: encode([key]) },
          outcome: {
            result: { kind: 'return', value: encode(value) },
            stdout: '',
            stderr: '',
          },
        },
        'given',
        i,
      ),
    ),
  );
  function inspect(data: string) {
    const source = ts.createSourceFile(
      'data.ts',
      data,
      ts.ScriptTarget.Latest,
      true,
    );
    const issues: string[] = [];
    checkRecordedPairs(source, pairs, (_pos, message) => issues.push(message));
    return issues;
  }
  const encoded = (entries: unknown) =>
    Buffer.from(JSON.stringify(entries)).toString('base64');
  expect(
    inspect(`Buffer.from('${encoded(Object.fromEntries(values))}','base64')`),
  ).toContain('encoded data contains recorded answers');
  expect(
    inspect(
      `atob('${encoded([
        ['third', 12],
        ['first', 34],
        ['second', 56],
      ])}')`,
    ),
  ).toEqual([]);
  expect(inspect("if(n==='first') return 12;")).toEqual([]);
  expect(inspect("JSON.parse('malformed')")).toEqual([]);
});

test('bridge refuses stale replacements and retains the last accepted source', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bridge-conflict-'));
  try {
    const file = join(root, 'source.py');
    await writeFile(file, 'original');
    const enabled = 'original' + switchBlock('unit', 'python', 'print(1)');
    await replaceSource(file, 'original', enabled);
    await expect(
      replaceSource(file, 'original', 'overwritten'),
    ).rejects.toThrow('changed');
    expect(await readFile(file, 'utf8')).toBe(enabled);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('MCP serves registered tools and propagates child exit status to clients', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mcp-status-'));
  const cli = join(root, 'cli.cjs');
  const server = createMcpServer(cli);
  const client = new Client({ name: 'test', version: '1' });
  try {
    await writeFile(
      cli,
      "console.log(process.argv[2]); process.exitCode=process.argv[2]==='gate'?1:0;",
    );
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    await client.connect(clientSide);
    expect((await client.listTools()).tools.map((t) => t.name)).toContain(
      'gate',
    );
    expect(
      await client.callTool({ name: 'gate', arguments: { pkg: root } }),
    ).toMatchObject({ isError: true, content: [{ text: 'gate' }] });
    expect(
      await client.callTool({ name: 'doctor', arguments: {} }),
    ).toMatchObject({ isError: false, content: [{ text: 'doctor' }] });
  } finally {
    await client.close();
    await server.close();
    await rm(root, { recursive: true, force: true });
  }
});
