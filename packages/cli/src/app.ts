import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer, request, type ServerResponse } from 'node:http';
import { createConnection, createServer as createTcp } from 'node:net';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { z } from 'zod';
import { execa } from 'execa';
import { canonicalJson } from '../../core/src/index.js';
import { audit } from './audit.js';
import {
  bytes,
  close,
  effectFixtures,
  listen,
  responseHeaders,
} from './app-effects.js';
import {
  appName,
  appOriginalHash,
  appRevision,
  inputSchema,
  openApp,
  readAppCases,
  readWiring,
  responseSchema,
  routeKey,
  saveAppCases,
  type App,
  type AppInput,
  type AppObservation,
  type AppResponse,
  type RunOptions,
  type Wiring,
} from './app-model.js';
import { inside, jsonFile, writeJson } from './project.js';
import { buildPort } from './replay.js';

const require = createRequire(import.meta.url);
const appWorker = fileURLToPath(new URL('./app-worker.js', import.meta.url));
const stateDirectory = (app: App) => join(app.dir, 'src');
const fileFor = (app: App, path: string) => join(app.state, path);
const defaultHandler = 'src/app.ts';
const defaults = [
  'export function selectRoute(key: string, routes: Record<string, string>): string | undefined {',
  '  if (Object.hasOwn(routes, key)) return routes[key];',
  "  return Object.hasOwn(routes, '*') ? routes['*'] : undefined;",
  '}\n',
].join('\n');

export async function scaffoldApp(app: App) {
  await mkdir(stateDirectory(app), { recursive: true });
  for (const [name, text] of [
    ['front-door.ts', defaults],
    [
      'app.ts',
      `export function ${app.config.kind}(_request: unknown): never { throw new Error('Not implemented: app handler'); }\n`,
    ],
  ]) {
    if (!name || !text) continue;
    await writeFile(join(stateDirectory(app), name), text, {
      flag: 'wx',
    }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
  }
  const parser = pathToFileURL(
    require.resolve('@typescript-eslint/parser'),
  ).href;
  const types = dirname(dirname(require.resolve('@types/node/package.json')));
  const qualityFiles = {
    'package.json': JSON.stringify({ type: 'module', private: true }),
    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        strict: true,
        target: 'ES2023',
        module: 'NodeNext',
        typeRoots: [types],
        types: ['node'],
        skipLibCheck: true,
      },
      include: ['src/**/*.ts'],
    }),
    'eslint.config.mjs': `import parser from ${JSON.stringify(parser)}; export default [{ files: ['**/*.ts'], languageOptions: { parser }, rules: { 'no-debugger': 'error', 'no-unreachable': 'error' } }];`,
    'vitest.config.mjs': 'export default { test: { globals: true } };',
    'front-door.test.mjs':
      "import { selectRoute } from './src/front-door.ts'; test('chooses exact and wildcard handlers', () => { expect(selectRoute('get', { get: 'exact', '*': 'fallback' })).toBe('exact'); expect(selectRoute('unknown', { '*': 'fallback' })).toBe('fallback'); });",
  };
  for (const [name, contents] of Object.entries(qualityFiles)) {
    await writeFile(join(app.dir, name), contents + '\n', { flag: 'wx' }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error;
      },
    );
  }
  await audit(app.repo, 'app front-door', appName(app));
}

const remote = /^[A-Z]+ \//;
export async function wireApp(
  app: App,
  selector: string,
  handler: string,
  remove = false,
) {
  const current = await readWiring(app);
  if (current.lifted) throw new Error('Lifted routing is immutable');
  if (
    selector !== '*' &&
    !(app.config.kind === 'http'
      ? remote.test(selector)
      : /^cli(?: [\w.-]+)?$/.test(selector))
  ) {
    throw new Error(
      'Expected a route selector such as GET /path, cli command, or *',
    );
  }
  const recording = await readAppCases(app);
  if (
    selector !== '*' &&
    !recording.cases.some((item) => routeKey(item.input) === selector)
  ) {
    throw new Error('Wire a route covered by at least one recorded case');
  }
  if (!remove) {
    const path = resolve(app.dir, handler);
    if (!inside(stateDirectory(app), path) || !/\.m?ts$/.test(path))
      throw new Error('Handler must be TypeScript under src/');
    await readFile(path);
    current.routes[selector] = relative(app.dir, path).split(sep).join('/');
  } else {
    if (!Object.hasOwn(current.routes, selector))
      throw new Error('Route is not wired');
    delete current.routes[selector];
  }
  await mkdir(app.state, { recursive: true });
  await writeJson(fileFor(app, 'wiring.json'), current);
  await audit(app.repo, 'app wire', appName(app), {
    selector,
    handler: remove ? null : handler,
  });
}

type Env = Record<string, string>;
type HttpInput = Extract<AppInput, { kind: 'http' }>;

async function requestLocal(
  port: number,
  input: HttpInput,
): Promise<AppResponse> {
  const data = Buffer.from(input.body, 'base64');
  const headers = Object.fromEntries(
    Object.entries(input.headers).filter(
      ([key]) =>
        !/^(?:host|connection|transfer-encoding|content-length)$/i.test(key),
    ),
  );
  return new Promise((resolve, reject) => {
    const child = request(
      {
        hostname: '127.0.0.1',
        port,
        method: input.method,
        path: input.path,
        headers: {
          ...headers,
          'content-length': String(data.length),
        },
        signal: AbortSignal.timeout(10_000),
      },
      (response) => {
        void bytes(response)
          .then((body) => {
            resolve(
              responseSchema.parse({
                kind: 'http',
                status: response.statusCode,
                headers: responseHeaders(response),
                body: body.toString('base64'),
              }),
            );
          })
          .catch(reject);
      },
    );
    child.on('error', reject);
    child.end(data);
  });
}

async function probe(port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => {
      socket.destroy();
      resolve(false);
    });
    socket.setTimeout(100, () => {
      socket.destroy();
      resolve(false);
    });
  });
}

function spawnOrigin(app: App) {
  const [command, ...args] = app.config.original;
  let live:
    { child: ReturnType<typeof execa>; port: number; key: string } | undefined;
  let serverFailure = '';
  let pending: Promise<number> | undefined;
  async function stop() {
    if (!live) return;
    const current = live;
    live = undefined;
    current.child.kill('SIGTERM');
    await current.child.catch(() => undefined);
  }
  async function start(env: Env) {
    const key = canonicalJson(env);
    if (live?.key === key) return live.port;
    await stop();
    const reserve = createTcp();
    const port = await listen(reserve);
    await close(reserve);
    const child = execa(command, args, {
      cwd: app.source,
      env: { ...env, PORT: String(port), TS_ANYTHING_PORT: String(port) },
      reject: false,
      maxBuffer: 8 * 1024 * 1024,
      forceKillAfterDelay: 1000,
    });
    live = { child, port, key };
    let alive = true;
    void child
      .then((result) => {
        alive = false;
        serverFailure =
          result.stderr || result.shortMessage || 'original server exited';
      })
      .catch((error: unknown) => {
        alive = false;
        serverFailure = String(error);
      });
    for (let index = 0; index < 200 && alive; index++) {
      if (await probe(port)) return port;
      await delay(25);
    }
    await stop();
    throw new Error(`Original HTTP server did not start: ${serverFailure}`);
  }
  return {
    async run(input: AppInput, env: Env): Promise<AppResponse> {
      if (input.kind === 'http') {
        pending ??= start(env).finally(() => {
          pending = undefined;
        });
        return requestLocal(await pending, input);
      }
      const result = await execa(command, [...args, ...input.argv], {
        cwd: app.source,
        input: Buffer.from(input.stdin, 'base64'),
        env,
        encoding: 'buffer',
        timeout: 15_000,
        maxBuffer: 16 * 1024 * 1024,
        stripFinalNewline: false,
        reject: false,
      });
      if (
        result.timedOut ||
        result.isMaxBuffer ||
        (result.exitCode === undefined && !result.signal)
      ) {
        throw new Error(
          result.shortMessage ?? 'Original CLI failed to start or finish',
        );
      }
      return {
        kind: 'cli',
        code: result.exitCode ?? 1,
        signal: result.signal ?? null,
        stdout: Buffer.from(result.stdout).toString('base64'),
        stderr: Buffer.from(result.stderr).toString('base64'),
      };
    },
    stop,
  };
}

async function database(app: App, command: string, env: Env) {
  const [shell, flag] =
    process.platform === 'win32' ? ['cmd.exe', '/c'] : ['/bin/sh', '-c'];
  const result = await execa(shell, [flag, command], {
    cwd: app.source,
    env,
    timeout: 15_000,
    maxBuffer: 16 * 1024 * 1024,
    stripFinalNewline: false,
    encoding: 'buffer',
  });
  return Buffer.from(result.stdout).toString('base64');
}

type Route = (
  key: string,
  routes: Record<string, string>,
) => string | undefined;
async function prepareRouter(app: App, wiring: Wiring, target: string) {
  if (!Object.keys(wiring.routes).length && !wiring.lifted)
    return () => undefined;
  const deployed = wiring.artifact
    ? fileFor(app, join('lifted', wiring.artifact))
    : target;
  if (wiring.lifted && !wiring.artifact)
    throw new Error('Lifted app is missing its compiled snapshot');
  const entry = wiring.lifted
    ? join(deployed, 'src/front-door.js')
    : await buildPort(
        { dir: app.dir, entry: join(app.dir, 'src/front-door.ts') },
        deployed,
      );
  const loaded: unknown = await import(pathToFileURL(entry).href);
  const choose: unknown =
    typeof loaded === 'object' && loaded
      ? Object.getOwnPropertyDescriptor(loaded, 'selectRoute')?.value
      : undefined;
  if (typeof choose !== 'function')
    throw new Error('Front door must export selectRoute');
  return (input: AppInput) => {
    const result: unknown = (choose as Route)(routeKey(input), wiring.routes);
    if (result === undefined) return;
    if (
      typeof result !== 'string' ||
      !Object.values(wiring.routes).includes(result)
    )
      throw new Error('Front door selected an unwired handler');
    const name = result.replace(/\.mts$/, '.mjs').replace(/\.ts$/, '.js');
    const path = resolve(deployed, name);
    if (!inside(deployed, path) || isAbsolute(relative(deployed, path)))
      throw new Error('Invalid routed handler path');
    return path;
  };
}

function router(
  app: App,
  original: ReturnType<typeof spawnOrigin>,
  find: (input: AppInput) => string | undefined,
  wiring: Wiring,
) {
  return async (input: AppInput, env: Env) => {
    const entry = find(input);
    if (!entry) {
      if (wiring.lifted)
        throw new Error(
          `Lifted front door has no handler for ${routeKey(input)}`,
        );
      return { fallback: true, response: await original.run(input, env) };
    }
    const child = await execa(process.execPath, [appWorker, entry], {
      cwd: app.source,
      env,
      input: JSON.stringify(input),
      timeout: 15_000,
      maxBuffer: 32 * 1024 * 1024,
      reject: false,
    });
    if (child.failed || child.stderr)
      throw new Error(
        `Port handler failed for ${routeKey(input)}: ${child.stderr || child.shortMessage}`,
      );
    return {
      fallback: false,
      response: responseSchema.parse(JSON.parse(child.stdout)),
    };
  };
}

async function collect(
  app: App,
  inputs: AppInput[],
  options: RunOptions,
  wiring: Wiring,
) {
  const scratch = await mkdtemp(join(app.dir, '.replay-app-'));
  const origin = spawnOrigin(app);
  const effects = await effectFixtures(
    options.effects,
    app.config.effectEnv,
  ).catch(async (error: unknown) => {
    await rm(scratch, { force: true, recursive: true });
    throw error;
  });
  const state = join(scratch, 'data');
  const results: { fallback: boolean; observation: AppObservation }[] = [];
  try {
    await mkdir(state);
    const build = join(scratch, 'build');
    await mkdir(build);
    const find = await prepareRouter(app, wiring, build);
    const dispatch = router(app, origin, find, wiring);
    for (const input of inputs) {
      const env = {
        ...app.config.environment,
        ...input.env,
        ...effects.environment,
        TS_ANYTHING_STATE: state,
      };
      const actual = await dispatch(input, env);
      const dump = options.dbDump
        ? await database(app, options.dbDump, env)
        : undefined;
      results.push({
        fallback: actual.fallback,
        observation: {
          response: actual.response,
          effects: effects.take(),
          ...(dump === undefined ? {} : { database: dump }),
        },
      });
    }
    return results;
  } finally {
    await origin.stop();
    await effects.close();
    await rm(scratch, { recursive: true, force: true });
  }
}

export async function recordApp(
  app: App,
  inputPath: string,
  options: RunOptions,
) {
  if ((await readWiring(app)).lifted)
    throw new Error('Cannot replace a lifted app recording');
  const inputs = z
    .array(inputSchema)
    .min(1)
    .max(10_000)
    .parse(await jsonFile(inputPath));
  if (inputs.some((input) => input.kind !== app.config.kind))
    throw new Error('App inputs use a different protocol');
  const source = await appOriginalHash(app);
  const observations = await collect(app, inputs, options, {
    routes: {},
    lifted: false,
  });
  if (
    source !== (await appOriginalHash(app)) ||
    (await openApp(app.dir)).configHash !== app.configHash
  )
    throw new Error('Original app or configuration changed during record');
  await saveAppCases(app, {
    version: 1,
    kind: app.config.kind,
    source,
    config: app.configHash,
    capture: options,
    cases: inputs.map((input, index) => {
      const expected = observations[index]?.observation;
      if (!expected) throw new Error('Missing an original observation');
      return { input, expected };
    }),
  });
  await audit(app.repo, 'app record', appName(app), {
    cases: inputs.length,
    effects: options.effects,
  });
  return inputs.length;
}

export type AppReplay = {
  matched: number;
  total: number;
  fallback: number;
  revision: string;
  differences: string[];
};

export async function replayApp(app: App, drift = false): Promise<AppReplay> {
  const file = await readAppCases(app);
  if (!drift && file.source !== (await appOriginalHash(app)))
    throw new Error(
      'Original app changed. Run app drift before replacing the baseline.',
    );
  const wiring = drift ? { routes: {}, lifted: false } : await readWiring(app);
  const revision = await appRevision(app, file, wiring);
  const executed = await collect(
    app,
    file.cases.map((item) => item.input),
    file.capture,
    wiring,
  );
  const differences: string[] = [];
  let matched = 0;
  for (const [index, result] of executed.entries()) {
    const item = file.cases[index];
    if (!item) throw new Error('App replay returned too many observations');
    let match = true;
    for (const key of ['response', 'effects', 'database'] as const) {
      if (
        canonicalJson(item.expected[key]) !==
        canonicalJson(result.observation[key])
      ) {
        differences.push(
          `Case ${index + 1} ${routeKey(item.input)} ${key}: expected ${JSON.stringify(item.expected[key] ?? null).slice(0, 300)}, got ${JSON.stringify(result.observation[key] ?? null).slice(0, 300)}`,
        );
        match = false;
      }
    }
    if (match) matched++;
  }
  if (
    revision !==
    (await appRevision(
      await openApp(app.dir),
      await readAppCases(app),
      drift ? wiring : await readWiring(app),
    ))
  ) {
    throw new Error('App configuration, wiring, or port changed during replay');
  }
  const totals = {
    matched,
    total: file.cases.length,
    fallback: executed.filter((item) => item.fallback).length,
    revision,
    differences,
  };
  await mkdir(app.state, { recursive: true });
  await writeJson(
    fileFor(app, drift ? 'drift.json' : 'app-replay.json'),
    totals,
  );
  await audit(app.repo, drift ? 'app drift' : 'app replay', appName(app), {
    matched,
    total: totals.total,
    fallback: totals.fallback,
  });
  return totals;
}

export function appReplayLine(result: AppReplay) {
  return `${result.matched}/${result.total} app exchanges matched; fallback ${result.fallback}/${result.total} (${((100 * result.fallback) / result.total).toFixed(1)}%)`;
}

export async function currentAppReplay(app: App) {
  const evidence = z
    .object({
      matched: z.number().int(),
      total: z.number().int().positive(),
      fallback: z.number().int().nonnegative(),
      revision: z.string(),
      differences: z.array(z.string()),
    })
    .parse(await jsonFile(fileFor(app, 'app-replay.json')));
  const recording = await readAppCases(app);
  if (
    recording.source !== (await appOriginalHash(app)) ||
    evidence.revision !==
      (await appRevision(app, recording, await readWiring(app)))
  ) {
    throw new Error('App replay evidence is stale');
  }
  if (
    evidence.total !== recording.cases.length ||
    evidence.matched !== evidence.total ||
    evidence.fallback !== 0 ||
    evidence.differences.length
  ) {
    throw new Error('Lift requires full replay agreement and zero fallback');
  }
  return evidence;
}

export async function commitLift(app: App, revision: string) {
  const current = await currentAppReplay(app);
  if (current.revision !== revision)
    throw new Error('App revision changed during lift');
  const routing = await readWiring(app);
  if (routing.lifted) throw new Error('App is already lifted');
  const artifact = fileFor(app, join('lifted', revision));
  await mkdir(artifact, { recursive: true });
  await buildPort(
    { dir: app.dir, entry: join(app.dir, 'src/front-door.ts') },
    artifact,
  );
  if ((await currentAppReplay(app)).revision !== revision)
    throw new Error('App changed while compiling the lift');
  const marker = { ...routing, lifted: true, artifact: revision };
  await writeJson(fileFor(app, 'wiring.json'), marker);
  const file = await readAppCases(app);
  await writeJson(fileFor(app, 'app-replay.json'), {
    ...current,
    revision: await appRevision(app, file, marker),
  });
  await audit(app.repo, 'app lift', appName(app), {
    cases: current.total,
    fallback: 0,
  });
}

async function writeResponse(response: ServerResponse, data: AppResponse) {
  if (data.kind !== 'http')
    throw new Error('HTTP front door received a CLI response');
  response.writeHead(data.status, data.headers);
  response.end(Buffer.from(data.body, 'base64'));
}

export async function serveApp(
  app: App,
  argv: string[],
  port: number,
  print: (line: string) => void,
) {
  const wiring = await readWiring(app);
  const scratch = await mkdtemp(join(app.dir, '.replay-live-'));
  const state = fileFor(app, 'live');
  const original = spawnOrigin(app);
  await mkdir(state, { recursive: true });
  try {
    const find = await prepareRouter(app, wiring, scratch);
    const dispatch = router(app, original, find, wiring);
    const env = { ...app.config.environment, TS_ANYTHING_STATE: state };
    if (app.config.kind === 'cli') {
      const input = inputSchema.parse({
        kind: 'cli',
        argv,
        stdin: (await bytes(process.stdin)).toString('base64'),
      });
      const { response } = await dispatch(input, env);
      if (response.kind !== 'cli')
        throw new Error('CLI front door received an HTTP response');
      process.stdout.write(Buffer.from(response.stdout, 'base64'));
      process.stderr.write(Buffer.from(response.stderr, 'base64'));
      process.exitCode = response.code;
      return;
    }
    const proxy = createServer((incoming, response) => {
      void bytes(incoming)
        .then((body) =>
          inputSchema.parse({
            kind: 'http',
            method: incoming.method,
            path: incoming.url,
            body: body.toString('base64'),
            headers: responseHeaders(incoming),
          }),
        )
        .then((input) => dispatch(input, env))
        .then((result) => writeResponse(response, result.response))
        .catch((error: unknown) => {
          if (!response.headersSent) response.writeHead(502);
          response.end(String(error));
        });
    });
    const local = await listen(proxy, port);
    print(`Listening on http://127.0.0.1:${local}`);
    await new Promise<void>((resolve) => {
      const stop = () => {
        process.off('SIGINT', stop);
        process.off('SIGTERM', stop);
        void close(proxy).finally(resolve);
      };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    });
  } finally {
    await original.stop();
    await rm(scratch, { recursive: true, force: true });
  }
}

export const defaultAppHandler = defaultHandler;
