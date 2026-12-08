import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { execa } from 'execa';
import { z } from 'zod';
import { writeJson } from './project.js';

const clients = {
  claude: ['.mcp.json', 'mcpServers'],
  cursor: ['.cursor/mcp.json', 'mcpServers'],
  gemini: ['.gemini/settings.json', 'mcpServers'],
  opencode: ['opencode.json', 'mcp'],
  codex: ['.codex/config.toml', 'mcp_servers'],
} as const;
type Client = keyof typeof clients;

const begin = '# ts-anything configuration begin';
const end = '# ts-anything configuration end';

export async function setup(repoInput: string, client: string, cli: string) {
  const repo = await realpath(repoInput);
  if (client !== 'all' && !Object.hasOwn(clients, client))
    throw new Error(
      'Unknown client. Choose claude, codex, cursor, gemini, opencode, or all.',
    );
  const names =
    client === 'all' ? (Object.keys(clients) as Client[]) : [client as Client];
  const prepared = [];
  for (const name of names) {
    const [filename, key] = clients[name];
    const path = join(repo, filename);
    const previous = await readFile(path, 'utf8').catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return '';
        throw error;
      },
    );
    if (name === 'codex') {
      const markerStart = previous.indexOf(begin);
      const markerEnd = previous.indexOf(end);
      if (
        markerStart >= 0 !== markerEnd >= 0 ||
        (markerStart >= 0 && markerEnd < markerStart)
      )
        throw new Error('Invalid existing Codex MCP marker');
      const source =
        markerStart < 0
          ? previous
          : previous.slice(0, markerStart) +
            previous.slice(markerEnd + end.length + 1);
      if (/^\s*\[mcp_servers\.(?:ts-anything|"ts-anything")\]/m.test(source))
        throw new Error('Codex already has an unmanaged ts-anything MCP entry');
      const block = `${begin}\n[mcp_servers.ts-anything]\ncommand = ${JSON.stringify(process.execPath)}\nargs = ${JSON.stringify([cli, 'mcp'])}\n${end}\n`;
      prepared.push({
        path,
        previous,
        text: source.trimEnd() + (source.trimEnd() ? '\n\n' : '') + block,
      });
    } else {
      const state = previous
        ? z.record(z.unknown()).parse(JSON.parse(previous))
        : {};
      const oldServers = z.record(z.unknown()).parse(state[key] ?? {});
      const entry =
        name === 'opencode'
          ? {
              type: 'local',
              command: [process.execPath, cli, 'mcp'],
              enabled: true,
            }
          : { command: process.execPath, args: [cli, 'mcp'] };
      const existing = oldServers['ts-anything'];
      if (existing) {
        const current = z
          .object({
            command: z.union([z.string(), z.array(z.string())]),
            args: z.array(z.string()).optional(),
          })
          .safeParse(existing);
        if (
          !current.success ||
          JSON.stringify(current.data.command) !==
            JSON.stringify(entry.command) ||
          (name !== 'opencode' &&
            JSON.stringify(current.data.args) !== JSON.stringify([cli, 'mcp']))
        ) {
          throw new Error(
            `Refusing to replace the existing ts-anything entry in ${filename}`,
          );
        }
      }
      prepared.push({
        path,
        previous,
        data: { ...state, [key]: { ...oldServers, 'ts-anything': entry } },
      });
    }
  }
  for (const entry of prepared) {
    await mkdir(dirname(entry.path), { recursive: true });
    if (entry.text !== undefined) {
      if (entry.text !== entry.previous)
        await writeFile(entry.path, entry.text);
    } else {
      await writeJson(entry.path, entry.data);
    }
  }
  return prepared.map(({ path }) => path);
}

export async function doctor() {
  async function check(
    name: string,
    command: string,
    args: string[],
    expected?: RegExp,
  ) {
    const result = await execa(command, args, { reject: false, timeout: 5000 });
    const output =
      (result.stdout || result.stderr || result.shortMessage || '').split(
        '\n',
      )[0] ?? '';
    return {
      name,
      available: !result.failed && (!expected || expected.test(output)),
      detail: output,
    };
  }
  const probes = [
    check(
      'Node.js',
      process.execPath,
      ['--version'],
      /^v(?:20\.|2[2-9]\.|[3-9]\d\.)/,
    ),
    check(
      'Python',
      process.platform === 'win32' ? 'python' : 'python3',
      ['--version'],
      /^Python 3\.(?:1\d|[2-9]\d)/,
    ),
    check(
      'Go',
      process.env.TS_ANYTHING_GO || 'go',
      ['version'],
      /^go version go/,
    ),
    process.platform === 'linux'
      ? check('bubblewrap sandbox', 'bwrap', [
          '--unshare-all',
          '--unshare-user',
          '--disable-userns',
          '--ro-bind',
          '/usr',
          '/usr',
          '--ro-bind-try',
          '/lib64',
          '/lib64',
          '--ro-bind-try',
          '/lib',
          '/lib',
          '--',
          '/usr/bin/true',
        ])
      : process.platform === 'darwin'
        ? check('sandbox-exec', 'sandbox-exec', [
            '-p',
            '(version 1)(allow default)(deny network*)(deny file-write*)',
            '/usr/bin/true',
          ])
        : Promise.resolve({
            name: 'OS sandbox',
            available: false,
            detail: 'No supported sandbox backend on this platform',
          }),
  ];
  return Promise.all(probes);
}
