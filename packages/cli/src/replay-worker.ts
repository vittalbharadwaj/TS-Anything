import { readFileSync } from 'node:fs';
import { format } from 'node:util';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import {
  decode,
  encode,
  inputSchema,
  optionsSchema,
  type Outcome,
} from '../../core/src/index.js';

const requestSchema = z
  .object({
    entry: z.string(),
    inputs: z.array(inputSchema),
    capture: optionsSchema,
  })
  .strict();

const defaultClock = Date;
const pinnedMilliseconds = 946684800000;

async function main() {
  const request = requestSchema.parse(JSON.parse(readFileSync(0, 'utf8')));
  const write = process.stdout.write.bind(process.stdout);
  const writeError = process.stderr.write.bind(process.stderr);
  let state = request.capture.seed;
  if (request.capture.pinClock) {
    const PinnedDate = new Proxy(defaultClock, {
      apply: () => new defaultClock(pinnedMilliseconds).toString(),
      construct: (target, parameters: unknown[], newTarget: typeof Date) =>
        Reflect.construct(
          target,
          parameters.length ? parameters : [pinnedMilliseconds],
          newTarget,
        ),
      get: (target, property, receiver) =>
        property === 'now'
          ? () => pinnedMilliseconds
          : Reflect.get(target, property, receiver),
    });
    globalThis.Date = PinnedDate;
    Math.random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 0x100000000;
    };
  }
  const port: unknown = await import(pathToFileURL(request.entry).href);
  if (typeof port !== 'object' || port === null)
    throw new Error('Port must be a module');

  const outcomes: Outcome[] = [];
  for (const input of request.inputs) {
    state = request.capture.seed;
    const implementation: unknown = Object.getOwnPropertyDescriptor(
      port,
      input.target,
    )?.value;
    if (typeof implementation !== 'function')
      throw new Error(`Missing callable TypeScript export: ${input.target}`);
    const args = decode(input.args);
    if (!Array.isArray(args))
      throw new Error('Replay arguments must be an array');
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const intercept =
      (chunks: Buffer[]): typeof process.stdout.write =>
      (
        chunk: string | Uint8Array,
        encoding?: BufferEncoding | ((error?: Error | null) => void),
        callback?: (error?: Error | null) => void,
      ) => {
        chunks.push(
          typeof chunk === 'string'
            ? Buffer.from(
                chunk,
                typeof encoding === 'string' ? encoding : 'utf8',
              )
            : Buffer.from(chunk),
        );
        const done = typeof encoding === 'function' ? encoding : callback;
        if (done) queueMicrotask(() => done(null));
        return true;
      };
    process.stdout.write = intercept(stdout);
    process.stderr.write = intercept(stderr);
    try {
      let result: Outcome['result'];
      let value: unknown;
      let thrown = false;
      try {
        value = await Reflect.apply(implementation, undefined, args);
      } catch (error) {
        thrown = true;
        const type =
          error instanceof Error
            ? error.name === 'Error'
              ? error.constructor.name
              : error.name
            : typeof error;
        result = {
          kind: 'throw',
          type,
          ...(request.capture.messages
            ? {
                message: error instanceof Error ? error.message : format(error),
              }
            : {}),
        };
        outcomes.push({
          result,
          stdout: Buffer.concat(stdout).toString('base64'),
          stderr: Buffer.concat(stderr).toString('base64'),
        });
      }
      if (!thrown) {
        result = { kind: 'return', value: encode(value) };
        outcomes.push({
          result,
          stdout: Buffer.concat(stdout).toString('base64'),
          stderr: Buffer.concat(stderr).toString('base64'),
        });
      }
    } finally {
      process.stdout.write = write;
      process.stderr.write = writeError;
    }
  }
  write(JSON.stringify(outcomes));
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
