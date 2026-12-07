import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { execa } from 'execa';
import { z } from 'zod';
import {
  inputSchema,
  outcomeSchema,
  type Recorder,
  type RecorderRequest,
} from '../../core/src/index.js';
import { pythonHarness } from './python-harness.js';

const observations = z.array(
  z.object({ input: inputSchema, outcome: outcomeSchema }).strict(),
);

async function sandboxCommand(
  python: string,
  cwd: string,
  scratch: string | undefined,
): Promise<{ command: string; args: string[] }> {
  if (process.platform === 'linux') {
    const runtime = await realpath(python).catch(() => '');
    if (!runtime)
      throw new Error(
        'Linux sandbox requires an absolute, executable Python path',
      );
    const mounts = ['/usr', '/bin', '/lib', '/lib64'];
    if (!mounts.some((path) => runtime.startsWith(`${path}/`))) {
      // Include a non-system interpreter's prefix (for example a managed Python install).
      mounts.push(dirname(dirname(runtime)));
    }
    const bindings: string[] = [];
    for (const path of new Set(mounts))
      bindings.push('--ro-bind-try', path, path);
    return {
      command: 'bwrap',
      args: [
        '--unshare-all',
        '--unshare-user',
        '--disable-userns',
        '--die-with-parent',
        '--new-session',
        '--clearenv',
        '--setenv',
        'PATH',
        '/usr/bin:/bin',
        '--setenv',
        'PYTHONHASHSEED',
        '0',
        '--setenv',
        'PYTHONIOENCODING',
        'utf-8',
        '--setenv',
        'TZ',
        'UTC',
        '--proc',
        '/proc',
        '--dev',
        '/dev',
        '--tmpfs',
        '/tmp',
        ...bindings,
        '--ro-bind',
        cwd,
        cwd,
        '--chdir',
        cwd,
        python,
      ],
    };
  }
  if (process.platform === 'darwin') {
    if (!scratch) throw new Error('Missing scratch directory for sandbox-exec');
    const writablePath = JSON.stringify(await realpath(scratch));
    return {
      command: 'sandbox-exec',
      args: [
        '-p',
        `(version 1)(allow default)(deny network*)(deny file-write*)(allow file-write* (subpath ${writablePath}))`,
        python,
      ],
    };
  }
  throw new Error(`No recording sandbox backend for ${process.platform}`);
}

async function findPython(executable: string): Promise<string> {
  if (
    isAbsolute(executable) ||
    executable.includes('/') ||
    executable.includes('\\')
  )
    return resolve(executable);
  if (process.platform === 'win32') return executable;
  for (const directory of (process.env.PATH ?? '').split(':').filter(Boolean)) {
    const candidate = join(directory, executable);
    if (await realpath(candidate).catch(() => '')) return candidate;
  }
  return executable;
}

export function pythonRecorder(cwd: string, executable: string): Recorder {
  return {
    async record(request: RecorderRequest) {
      const python = await findPython(executable);
      const sandbox = request.capture.sandbox;
      const environment: Record<string, string | undefined> = {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        PYTHONHASHSEED: '0',
        PYTHONIOENCODING: 'utf-8',
        TZ: 'UTC',
      };
      const scratch =
        sandbox && process.platform === 'darwin'
          ? await mkdtemp(join(tmpdir(), 'ts-anything-capture-'))
          : undefined;
      if (scratch) environment.TMPDIR = scratch;
      try {
        const launch = sandbox
          ? await sandboxCommand(python, cwd, scratch)
          : { command: python, args: [] };
        const result = await execa(
          launch.command,
          [...launch.args, '-B', '-s', '-u', '-c', pythonHarness],
          {
            cwd,
            env: environment,
            extendEnv: false,
            input: JSON.stringify(request),
            timeout: 30_000,
            maxBuffer: 64 * 1024 * 1024,
            stripFinalNewline: false,
            reject: false,
          },
        );
        if (result.failed) {
          const mode = sandbox
            ? 'Sandboxed Python recording'
            : 'Python recording';
          throw new Error(
            `${mode} failed: ${result.stderr || result.shortMessage}`,
          );
        }
        try {
          return observations.parse(JSON.parse(result.stdout));
        } catch (error) {
          throw new Error('Python recorder returned an invalid observation', {
            cause: error,
          });
        }
      } finally {
        if (scratch) await rm(scratch, { recursive: true, force: true });
      }
    },
  };
}
