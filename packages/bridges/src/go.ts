import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type GoFunction } from '../../recorders/src/go.js';

const quoted = (value: string) => JSON.stringify(value);

function glue(entry: string, node: string, worker: string) {
  return `
func _tsa_call(name string, arguments []any, target any) {
  input, err := _tsa_json.Marshal(map[string]any{"entry": ${quoted(entry)}, "target": name, "args": arguments})
  if err != nil { panic(err) }
  child := _tsa_exec.Command(${quoted(node)}, ${quoted(worker)}, "--bridge")
  child.Stdin = _tsa_bytes.NewReader(input)
  var diagnostics _tsa_bytes.Buffer
  child.Stderr = &diagnostics
  output, err := child.Output()
  if err != nil { panic("TypeScript bridge: " + diagnostics.String() + err.Error()) }
  var envelope struct {
    Result struct { Kind string; Type string; Message string; Value _tsa_json.RawMessage }
    Stdout []byte
    Stderr []byte
  }
  if err := _tsa_json.Unmarshal(output, &envelope); err != nil { panic(err) }
  _, _ = _tsa_os.Stdout.Write(envelope.Stdout)
  _, _ = _tsa_os.Stderr.Write(envelope.Stderr)
  if envelope.Result.Kind == "throw" { panic(envelope.Result.Type + ": " + envelope.Result.Message) }
  if target != nil {
    if err := _tsa_json.Unmarshal(envelope.Result.Value, target); err != nil { panic(err) }
  }
}
`;
}

export async function generateGoOverlay(
  file: string,
  artifact: string,
  functions: GoFunction[],
  entry: string,
  node: string,
  worker: string,
) {
  const original = await readFile(file);
  const text = original.toString('utf8');
  if (/\b_tsa_\w+/.test(text))
    throw new Error('Original uses reserved bridge identifiers');
  const prefix = /^package[ \t]+[A-Za-z_]\w*[ \t]*(?:\/\/[^\r\n]*)?\r?\n/m.exec(
    text,
  );
  if (!prefix) throw new Error('Could not locate the Go package clause');
  let rewritten = Buffer.from(original);
  const wrappers: string[] = [];
  for (const fn of functions
    .slice()
    .sort((a, b) => b.originalName - a.originalName)) {
    if (
      fn.generics ||
      fn.variadic ||
      fn.params.some(
        ({ name }) => !name || name === '_' || name === '_tsa_result',
      ) ||
      fn.returns.length !== 1 ||
      fn.returns[0] === 'error'
    ) {
      throw new Error(
        `Go in-place bridge requires named, fixed arguments and one JSON-compatible return: ${fn.name}`,
      );
    }
    const signature = fn.signature.replace(/^func\s*/, `func ${fn.name}`);
    const params = fn.params.map(({ name }) => name).join(', ');
    const originalName = '_tsa_original_' + fn.name;
    const end = fn.originalName + Buffer.byteLength(fn.name);
    if (original.subarray(fn.originalName, end).toString() !== fn.name)
      throw new Error('Go source changed since parsing');
    rewritten = Buffer.concat([
      rewritten.subarray(0, fn.originalName),
      Buffer.from(originalName),
      rewritten.subarray(end),
    ]);
    wrappers.push(`${signature} {
  if _tsa_os.Getenv("TS_ANYTHING_ORIGINAL") == "1" { return ${originalName}(${params}) }
  var _tsa_result ${fn.returns[0]}
  _tsa_call(${quoted(fn.name)}, []any{${params}}, &_tsa_result)
  return _tsa_result
}
`);
  }
  const start = Buffer.byteLength(
    text.slice(0, prefix.index + prefix[0].length),
  );
  const imports = Buffer.from(
    'import (_tsa_bytes "bytes"; _tsa_json "encoding/json"; _tsa_exec "os/exec"; _tsa_os "os")\n',
  );
  rewritten = Buffer.concat([
    rewritten.subarray(0, start),
    imports,
    rewritten.subarray(start),
  ]);
  const replacement = join(artifact, 'replacement.go');
  const overlay = join(artifact, 'overlay.json');
  await writeFile(
    replacement,
    Buffer.concat([
      rewritten,
      Buffer.from(glue(entry, node, worker) + wrappers.join('\n')),
    ]),
  );
  await writeFile(
    overlay,
    JSON.stringify({ Replace: { [file]: replacement } }) + '\n',
  );
  return overlay;
}
