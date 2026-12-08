import { resolve } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { execa } from 'execa';
import { z } from 'zod';

export function createMcpServer(cli: string) {
  const server = new McpServer({ name: 'ts-anything', version: '0.1.0' });
  async function shell(args: string[]) {
    const result = await execa(process.execPath, [cli, ...args], {
      reject: false,
      timeout: 180_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    const output = [result.stdout, result.stderr].filter(Boolean).join('\n');
    return {
      content: [
        {
          type: 'text' as const,
          text: output || result.shortMessage || 'Completed',
        },
      ],
      isError: result.failed,
    };
  }
  const path = z.string().min(1).max(4096);
  server.registerTool(
    'analyze',
    {
      description: 'Statically rank portable source units',
      inputSchema: { repo: path },
      annotations: { readOnlyHint: true },
    },
    ({ repo }) => shell(['analyze', resolve(repo)]),
  );
  server.registerTool(
    'profile',
    {
      description: 'Measure a supplied local Node or Python workload',
      inputSchema: { repo: path, workload: z.array(z.string()).min(2) },
    },
    ({ repo, workload }) =>
      shell(['profile', resolve(repo), '--', ...workload]),
  );
  server.registerTool(
    'bridge',
    {
      description: 'Create one TypeScript unit scaffold',
      inputSchema: { repo: path, unit: path },
    },
    ({ repo, unit }) => shell(['bridge', resolve(repo), resolve(repo, unit)]),
  );
  server.registerTool(
    'record',
    {
      description: 'Capture original function behavior',
      inputSchema: {
        pkg: path,
        inputs: path.optional(),
        sandbox: z.boolean().optional(),
      },
    },
    ({ pkg, inputs, sandbox }) =>
      shell([
        'record',
        resolve(pkg),
        ...(inputs ? ['--inputs', resolve(inputs)] : []),
        ...(sandbox ? ['--sandbox'] : []),
      ]),
  );
  for (const command of [
    'diff',
    'gate',
    'bench',
    'fuzz',
    'enable',
    'disable',
    'report',
  ] as const) {
    server.registerTool(
      command,
      {
        description: `Run ts-anything ${command} for a unit`,
        inputSchema: { pkg: path },
      },
      ({ pkg }) => shell([command, resolve(pkg)]),
    );
  }
  for (const command of ['map', 'log', 'rules'] as const) {
    server.registerTool(
      command,
      {
        description: `Read the repository's ${command}`,
        inputSchema: { repo: path },
        annotations: { readOnlyHint: true },
      },
      ({ repo }) => shell([command, resolve(repo)]),
    );
  }
  server.registerTool(
    'doctor',
    {
      description: 'Check local runtimes and sandbox availability',
      inputSchema: {},
    },
    () => shell(['doctor']),
  );
  for (const action of ['replay', 'drift'] as const) {
    server.registerTool(
      `app_${action}`,
      { description: `Run app ${action} locally`, inputSchema: { pkg: path } },
      ({ pkg }) => shell(['app', action, resolve(pkg)]),
    );
  }
  server.registerTool(
    'obligations',
    {
      description: 'List app obligation evidence',
      inputSchema: { repo: path },
      annotations: { readOnlyHint: true },
    },
    ({ repo }) => shell(['obligations', resolve(repo)]),
  );
  server.registerTool(
    'obligations_check',
    {
      description: 'Check for unresolved app obligations',
      inputSchema: { repo: path },
      annotations: { readOnlyHint: true },
    },
    ({ repo }) => shell(['obligations', resolve(repo), '--check']),
  );
  return server;
}

export async function serveMcp(cli: string) {
  await createMcpServer(cli).connect(new StdioServerTransport());
}
