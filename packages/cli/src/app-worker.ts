import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { inputSchema, responseSchema } from './app-model.js';

async function run() {
  const entry = process.argv[2];
  if (!entry) throw new Error('App handler path is required');
  const input = inputSchema.parse(JSON.parse(readFileSync(0, 'utf8')));
  const port: unknown = await import(pathToFileURL(entry).href);
  if (!port || typeof port !== 'object')
    throw new Error('Expected a TypeScript app module');
  const handler: unknown = Object.getOwnPropertyDescriptor(
    port,
    input.kind,
  )?.value;
  if (typeof handler !== 'function')
    throw new Error(`App port does not export ${input.kind}()`);
  const response = responseSchema.parse(
    await Reflect.apply(handler, undefined, [input]),
  );
  if (response.kind !== input.kind)
    throw new Error('App port returned the wrong response kind');
  process.stdout.write(JSON.stringify(response));
}
run().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
