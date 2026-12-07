import { deepStrictEqual, equal, match } from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { execa } from 'execa';

const cli = fileURLToPath(new URL('./index.js', import.meta.url));
const python = process.platform === 'win32' ? 'python' : 'python3';
const source =
  'def compute(value: int):\n    total = 0\n    for index in range(1000):\n        total += (value + index) % 997\n    return total\n';
const agent = `
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const unit = process.env.TS_ANYTHING_UNIT;
const round = process.env.TS_ANYTHING_ROUND;
const prompt = await readFile(process.env.TS_ANYTHING_PROMPT, 'utf8');
assert.match(prompt, /Preserve the compute contract/);
if (round === '2') assert.match(prompt, /Last gate failure/);
const text = round === '1' ? 'export function compute(value: number) { return value; }'
  : 'export function compute(value: number) { let result = 0; for (let index = 0; index < 1000; index++) result += (value + index) % 997; return result; }';
await writeFile(join(unit, 'src/port.ts'), text);
await writeFile(join(unit, 'port.test.mjs'), "import {compute} from './src/port.ts'; test('adds remainders', () => { expect(compute(0)).toBe(496509); });");
`;

export async function phase3Selftest(log: (line: string) => void) {
  const root = await mkdtemp(join(tmpdir(), 'tsa-phase3-'));
  const server = new Client({ name: 'ts-anything-selftest', version: '0.1.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [cli, 'mcp'],
    cwd: root,
    stderr: 'pipe',
  });
  let connected = false;
  async function run(cwd: string, args: string[], expected?: RegExp) {
    const child = await execa(process.execPath, [cli, ...args], {
      cwd,
      reject: false,
    });
    if (expected) {
      equal(child.exitCode, 1, child.stdout + child.stderr);
      match(child.stdout + child.stderr, expected);
    } else {
      equal(child.exitCode, 0, child.stdout + child.stderr);
    }
    return child.stdout;
  }
  try {
    const other = join(root, 'other');
    await mkdir(other);
    for (const directory of [root, other]) {
      await writeFile(join(directory, 'source.py'), source);
      await writeFile(
        join(directory, 'load.py'),
        'from source import compute\nfor value in range(600):\n    compute(value)\n',
      );
      await writeFile(join(directory, 'agent.mjs'), agent);
      await run(directory, ['rules', '--add', 'Preserve the compute contract']);
    }
    await writeFile(
      join(root, 'never_import.py'),
      'import os\nraise RuntimeError("analysis executed this code")\ndef quiet(value: int):\n    return value\n',
    );
    const plan = await run(root, ['analyze', root]);
    equal(await run(root, ['analyze', root]), plan);
    match(plan, /filesystem/);
    match(plan, /never_import\.py/);
    const sampled = JSON.parse(
      await run(root, ['profile', root, '--', python, 'load.py']),
    ) as { hits: { name: string; selfMs: number; samples: number }[] };
    const measured = sampled.hits.find((hit) => hit.name === 'compute');
    equal((measured?.samples ?? 0) >= 600, true);
    equal((measured?.selfMs ?? 0) > 0, true);
    await run(root, ['profile', root, '--', python, 'missing.py'], /failed/i);
    await run(
      root,
      ['go', '--agent', 'invalid-unused-agent', '--', 'sh', '-c', 'echo wrong'],
      /Profile needs/,
    );
    log(
      `PASS static analysis and workload selection · compute ${measured?.samples} calls · ${measured?.selfMs.toFixed(3)} ms self time`,
    );
    const agentCommand = `"${process.execPath}" agent.mjs`;
    const completed = await run(root, [
      'go',
      '--rounds',
      '2',
      '--agent',
      agentCommand,
      '--',
      python,
      'load.py',
    ]);
    match(
      completed,
      /Round 1 rejected[\s\S]*Round 2 diff 64\/64[\s\S]*Enabled after round 2/,
    );
    match(await readFile(join(root, 'source.py'), 'utf8'), /ts-anything:begin/);
    await run(
      other,
      ['go', '--rounds', '1', '--agent', agentCommand, '--', python, 'load.py'],
      /did not pass gate after 1 round/,
    );
    equal(await readFile(join(other, 'source.py'), 'utf8'), source);
    log(
      'PASS agent rejected in round 1, enabled in round 2, and remained disabled after an exhausted run',
    );

    await writeFile(
      join(root, '.mcp.json'),
      '{"mcpServers":{"existing":{"command":"keep-me"}}}\n',
    );
    const built = (await run(root, ['setup', root])).trim().split('\n');
    equal(built.length, 5);
    const files = await Promise.all(
      built.map((path) => readFile(path, 'utf8')),
    );
    await run(root, ['setup', root]);
    deepStrictEqual(
      await Promise.all(built.map((path) => readFile(path, 'utf8'))),
      files,
    );
    match(await readFile(join(root, '.mcp.json'), 'utf8'), /keep-me/);
    await writeFile(
      join(root, '.mcp.json'),
      '{"mcpServers":{"ts-anything":{"command":"keep-me"}}}',
    );
    await run(
      root,
      ['setup', root, '--client', 'claude'],
      /Refusing to replace/,
    );
    const doctor = JSON.parse(await run(root, ['doctor'])) as {
      name: string;
      available: boolean;
      detail: string;
    }[];
    equal(doctor.find((item) => item.name === 'Node.js')?.available, true);
    equal(doctor.find((item) => item.name === 'Python')?.available, true);
    const sandbox = doctor.find((item) => /sandbox/.test(item.name));
    if (!sandbox?.available) match(sandbox?.detail ?? '', /.+/);
    log(
      `PASS five idempotent client configurations and doctor backend probe (${sandbox?.available ? 'available' : 'unavailable'})`,
    );

    await server.connect(transport);
    connected = true;
    const listing = await server.listTools();
    equal(
      listing.tools.some((tool) => tool.name === 'analyze'),
      true,
    );
    const analysis = await server.callTool({
      name: 'analyze',
      arguments: { repo: root },
    });
    equal(analysis.isError, false);
    const failed = await server.callTool({
      name: 'gate',
      arguments: { pkg: join(other, 'ts-port/source-compute') },
    });
    equal(failed.isError, true);
    match(JSON.stringify(failed.content), /Recorded replay/);
    log(
      `PASS MCP stdio listed ${listing.tools.length} tools, analyzed a repo, and returned the failing gate as an error`,
    );
  } finally {
    if (connected) await server.close();
    else await transport.close();
    await rm(root, { recursive: true, force: true });
  }
}
