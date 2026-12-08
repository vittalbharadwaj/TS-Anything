import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';

export function switchBlock(
  name: string,
  kind: 'python' | 'javascript' | 'go',
  body: string,
): string {
  const prefix = kind === 'python' ? '#' : '//';
  return `\n${prefix} ts-anything:begin ${name}\n${body}\n${prefix} ts-anything:end ${name}\n`;
}

export async function replaceSource(
  path: string,
  expected: string,
  replacement: string,
) {
  const temp = join(dirname(path), `.ts-anything-${randomUUID()}`);
  try {
    const mode = (await stat(path)).mode;
    await writeFile(temp, replacement, { flag: 'wx', mode });
    if ((await readFile(path, 'utf8')) !== expected)
      throw new Error('Original file changed while editing its switch');
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

export function pythonSwitch(runtime: string, targets: string[]) {
  return `import os as _tsa_os
if _tsa_os.environ.get("TS_ANYTHING_ORIGINAL") != "1":
    import runpy as _tsa_runpy
    _tsa_runpy.run_path(_tsa_os.path.join(_tsa_os.path.dirname(__file__), ${JSON.stringify(runtime)}))["install"](globals(), ${JSON.stringify(targets)})`;
}

export function javascriptSwitch(
  runtime: string,
  targets: string[],
  cjs: boolean,
) {
  const path = JSON.stringify(runtime);
  const names = JSON.stringify(targets);
  return cjs
    ? `if (process.env.TS_ANYTHING_ORIGINAL !== '1') {
  const port = require(${path});
  for (const name of ${names}) {
    if (name === 'default' && typeof module.exports === 'function') module.exports = port[name];
    else module.exports[name] = port[name];
  }
}`
    : `if (process.env.TS_ANYTHING_ORIGINAL !== '1') {
  const port = await import(${path});
${targets.map((target) => `  ${target} = port[${JSON.stringify(target)}];`).join('\n')}
}`;
}

export function pythonBridge(node: string, worker: string, entry: string) {
  return `import builtins, functools, inspect, json, os, subprocess, sys
from pathlib import Path

def install(namespace, names):
    for name in names:
        namespace[name] = wrap(namespace[name], name, namespace)

def wrap(original, name, namespace):
    signature = inspect.signature(original)
    @functools.wraps(original)
    def call(*args, **kwargs):
        bound = signature.bind(*args, **kwargs)
        if bound.kwargs:
            raise TypeError("The TypeScript bridge requires positional arguments")
        payload = json.dumps({"entry": str(Path(__file__).parent / ${JSON.stringify(entry)}),
            "target": name, "args": bound.args}, allow_nan=False)
        child = subprocess.run([${JSON.stringify(node)}, ${JSON.stringify(worker)}, "--bridge"],
            input=payload.encode(), stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30)
        if child.returncode:
            raise RuntimeError(child.stderr.decode("utf-8", "replace"))
        item = json.loads(child.stdout)
        import base64
        for stream, key in ((sys.stdout, "stdout"), (sys.stderr, "stderr")):
            data = base64.b64decode(item[key])
            if data:
                if hasattr(stream, "buffer"):
                    stream.buffer.write(data)
                    stream.flush()
                else:
                    stream.write(data.decode())
        result = item["result"]
        if result["kind"] == "throw":
            error = namespace.get(result["type"], getattr(builtins, result["type"], RuntimeError))
            raise error(result["message"])
        return result["value"]
    return call
`;
}
