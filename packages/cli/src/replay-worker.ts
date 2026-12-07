import { AsyncLocalStorage } from 'node:async_hooks';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { resolve } from 'node:path';
import { isPromise } from 'node:util/types';
import { format } from 'node:util';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import {
  decode,
  encode,
  inputSchema,
  optionsSchema,
  type Input,
  type Observation,
  type Outcome,
} from '../../core/src/index.js';

const requestSchema = z
  .object({
    entry: z.string(),
    inputs: z.array(inputSchema),
    capture: optionsSchema,
    tests: z.array(z.string()).optional(),
    targets: z.array(z.string()).optional(),
    observations: z.boolean().optional(),
  })
  .strict();

function pin(seed: number, enabled: boolean) {
  let state = seed;
  if (!enabled) return () => undefined;
  const OriginalDate = Date;
  const timestamp = 946684800000;
  globalThis.Date = new Proxy(OriginalDate, {
    apply: () => new OriginalDate(timestamp).toString(),
    construct: (target, parameters: unknown[], newTarget: typeof Date) =>
      Reflect.construct(
        target,
        parameters.length ? parameters : [timestamp],
        newTarget,
      ),
    get: (target, property, receiver) =>
      property === 'now'
        ? () => timestamp
        : Reflect.get(target, property, receiver),
  });
  Math.random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  return () => {
    state = seed;
  };
}

type Streams = { stdout: Buffer[]; stderr: Buffer[] };
function streamInterception() {
  const context = new AsyncLocalStorage<Streams>();
  const setup = (key: keyof Streams) => {
    const stream = process[key];
    const write = stream.write.bind(stream);
    stream.write = (
      chunk: string | Uint8Array,
      encoding?: BufferEncoding | ((error?: Error | null) => void),
      callback?: (error?: Error | null) => void,
    ) => {
      const active = context.getStore();
      if (!active) return true;
      active[key].push(
        typeof chunk === 'string'
          ? Buffer.from(chunk, typeof encoding === 'string' ? encoding : 'utf8')
          : Buffer.from(chunk),
      );
      const done = typeof encoding === 'function' ? encoding : callback;
      if (done) queueMicrotask(() => done(null));
      return true;
    };
    return write;
  };
  return { context, output: setup('stdout'), error: setup('stderr') };
}

function pick(module: object, target: string) {
  const root: unknown = Object.getOwnPropertyDescriptor(
    module,
    'default',
  )?.value;
  const direct: unknown = Object.getOwnPropertyDescriptor(
    module,
    target,
  )?.value;
  const member: unknown =
    root && typeof root === 'object'
      ? Object.getOwnPropertyDescriptor(root, target)?.value
      : undefined;
  if (typeof direct === 'function') return { fn: direct, receiver: undefined };
  if (typeof member === 'function') return { fn: member, receiver: root };
  throw new Error(`Missing callable export: ${target}`);
}

const loaderSource = `
let target, wrapper;
export function initialize(data) { ({ target, wrapper } = data); }
export async function resolve(specifier, context, next) {
  const result = await next(specifier, context);
  return result.url === target ? {url: wrapper, shortCircuit: true} : result;
}
`;

async function main() {
  const data: unknown = JSON.parse(readFileSync(0, 'utf8'));
  const bridge =
    process.argv[2] === '--bridge'
      ? z
          .object({
            entry: z.string(),
            target: z.string(),
            args: z.array(z.unknown()),
          })
          .parse(data)
      : undefined;
  const request = requestSchema.parse(
    bridge
      ? {
          entry: bridge.entry,
          inputs: [{ target: bridge.target, args: encode(bridge.args) }],
          capture: {
            seed: 42,
            messages: true,
            pinClock: false,
            sandbox: false,
          },
        }
      : data,
  );
  const originalError = process.stderr.write.bind(process.stderr);
  const { context, output } = streamInterception();
  try {
    const reset = pin(request.capture.seed, request.capture.pinClock);
    const entry = pathToFileURL(request.entry).href;
    const namespace: unknown = await import(entry);
    if (!namespace || typeof namespace !== 'object')
      throw new Error('Expected a module namespace');
    const observations: Observation[] = [];
    function invoke(input: Input, fn: () => unknown): unknown {
      const streams: Streams = { stdout: [], stderr: [] };
      reset();
      function finish(result: Outcome['result']) {
        observations.push({
          input,
          outcome: {
            result,
            stdout: Buffer.concat(streams.stdout).toString('base64'),
            stderr: Buffer.concat(streams.stderr).toString('base64'),
          },
        });
      }
      function returned(value: unknown) {
        finish({ kind: 'return', value: encode(value) });
        return value;
      }
      function thrown(error: unknown): never {
        const type =
          error instanceof Error
            ? error.name === 'Error'
              ? error.constructor.name
              : error.name
            : typeof error;
        finish({
          kind: 'throw',
          type,
          ...(request.capture.messages
            ? {
                message: error instanceof Error ? error.message : format(error),
              }
            : {}),
        });
        throw error;
      }
      return context.run(streams, () => {
        let value: unknown;
        try {
          value = fn();
        } catch (error) {
          return thrown(error);
        }
        return isPromise(value)
          ? value.then(returned, thrown)
          : returned(value);
      });
    }
    for (const input of request.inputs) {
      const { fn, receiver } = pick(namespace, input.target);
      const args = decode(input.args);
      if (!Array.isArray(args))
        throw new Error('Replay arguments must be an array');
      const before = observations.length;
      try {
        await invoke(input, () => Reflect.apply(fn, receiver, args));
      } catch (error) {
        if (observations.length === before) throw error;
      }
    }
    const emit = () => {
      if (bridge) {
        const outcome = observations[0]?.outcome;
        if (!outcome) throw new Error('Bridge returned no result');
        const result =
          outcome.result.kind === 'return'
            ? { kind: 'return', value: decode(outcome.result.value) }
            : outcome.result;
        const JSONvalue = (value: unknown) => {
          if (
            value === undefined ||
            typeof value === 'bigint' ||
            (typeof value === 'number' &&
              (!Number.isFinite(value) || Object.is(value, -0))) ||
            value instanceof Map ||
            value instanceof Set ||
            value instanceof Date ||
            Buffer.isBuffer(value)
          ) {
            throw new Error(
              'The in-place Python bridge requires JSON-compatible return values',
            );
          }
          return value;
        };
        const check = (value: unknown, seen = new Set<object>()) => {
          JSONvalue(value);
          if (value && typeof value === 'object') {
            if (seen.has(value))
              throw new Error(
                'The in-place Python bridge requires unaliased JSON values',
              );
            seen.add(value);
            Object.values(value).forEach((item) => check(item, seen));
          }
        };
        if (result.kind === 'return') check(result.value);
        return output(JSON.stringify({ ...outcome, result }));
      }
      return output(
        JSON.stringify(
          request.observations
            ? observations
            : observations.map((entry) => entry.outcome),
        ),
      );
    };
    if (request.tests) {
      const targets = request.targets ?? [];
      const original = Object.fromEntries(
        Object.keys(namespace).map((key) => [
          key,
          Object.getOwnPropertyDescriptor(namespace, key)?.value,
        ]),
      );
      for (const target of targets) {
        const { fn, receiver } = pick(namespace, target);
        original[target] = (...args: unknown[]) =>
          invoke({ target, args: encode(args) }, () =>
            Reflect.apply(fn, receiver, args),
          );
      }
      const registry = Symbol.for('ts-anything.test-capture');
      Object.defineProperty(globalThis, registry, { value: original });
      const exportNames = Object.keys(original).filter((name) =>
        /^[A-Za-z_$][\w$]*$/.test(name),
      );
      const source =
        'const hooks = globalThis[Symbol.for("ts-anything.test-capture")];\n' +
        exportNames
          .map(
            (name, index) =>
              `const x${index} = hooks[${JSON.stringify(name)}]; export { x${index} as ${name} };`,
          )
          .join('\n');
      register('data:text/javascript,' + encodeURIComponent(loaderSource), {
        data: {
          target: entry,
          wrapper: 'data:text/javascript,' + encodeURIComponent(source),
        },
      });
      const [script, ...args] = request.tests;
      if (!script) throw new Error('A JavaScript test script is required');
      const before = observations.length;
      process.argv = [process.execPath, resolve(script), ...args];
      await import(pathToFileURL(resolve(script)).href);
      process.once('beforeExit', () => {
        if (process.exitCode) {
          originalError('Original JavaScript test suite failed\n');
          return;
        }
        if (observations.length === before) {
          originalError(
            'Original JavaScript test suite did not call the configured exports\n',
          );
          process.exitCode = 1;
          return;
        }
        emit();
      });
    } else {
      emit();
    }
  } catch (error) {
    originalError(format(error) + '\n');
    process.exitCode = 1;
  }
}

void main();
