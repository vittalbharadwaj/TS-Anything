import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { execa } from 'execa';
import {
  encode,
  outcomeSchema,
  type Observation,
  type RecorderRequest,
} from '../../core/src/index.js';
import { goEnvironment, goExecutable, scanGo, type GoFunction } from './go.js';

const trace = String.raw`
var _tsa_active _tsa_atomic.Bool
type _tsa_trace struct {
 Name string "json:\"name\""; Args []any "json:\"args\""; Out any "json:\"out\""
}
func _tsa_capture(f *_tsa_os.File) string {
 if _,err:=f.Seek(0,0);err!=nil{panic(err)}
 data,err:=_tsa_io.ReadAll(_tsa_io.LimitReader(f,8*1024*1024+1));if err!=nil{panic(err)}
 if len(data)>8*1024*1024{panic("captured output exceeded 8 MiB")}
 return _tsa_base64.StdEncoding.EncodeToString(data)
}
func _tsa_observe(name string,args []any, run func()any)(value any){
 if !_tsa_active.CompareAndSwap(false,true){panic("concurrent or recursive Go test captures are unsupported")}
 defer _tsa_active.Store(false)
 out,err:=_tsa_os.CreateTemp("","tsa-suite-out");if err!=nil{panic(err)}
 defer _tsa_os.Remove(out.Name());defer out.Close()
 errs,err:=_tsa_os.CreateTemp("","tsa-suite-err");if err!=nil{panic(err)}
 defer _tsa_os.Remove(errs.Name());defer errs.Close()
 stdout,stderr:=_tsa_os.Stdout,_tsa_os.Stderr
 _tsa_os.Stdout,_tsa_os.Stderr=out,errs
 defer func(){
  failure:=recover()
  _tsa_os.Stdout,_tsa_os.Stderr=stdout,stderr
  result:=map[string]any{"kind":"return","value":value}
  if failure!=nil{result=map[string]any{"kind":"throw","type":_tsa_fmt.Sprintf("%T",failure),"message":_tsa_fmt.Sprint(failure)}}
  entry:=_tsa_trace{Name:name,Args:args,Out:map[string]any{"result":result,"stdout":_tsa_capture(out),"stderr":_tsa_capture(errs)}}
  data,err:=_tsa_json.Marshal(entry);if err!=nil{panic(err)}
  f,err:=_tsa_os.OpenFile(_tsa_os.Getenv("TS_ANYTHING_TRACE"),_tsa_os.O_WRONLY|_tsa_os.O_CREATE|_tsa_os.O_APPEND,0600);if err!=nil{panic(err)}
  _,err=f.Write(append(data,'\n'));f.Close();if err!=nil{panic(err)}
  if failure!=nil{panic(failure)}
 }()
 value=run()
 return value
}
`;

function replace(source: Buffer, fn: GoFunction) {
  if (
    fn.generics ||
    fn.variadic ||
    fn.params.some(({ name }) => !name || name === '_') ||
    fn.returns.length !== 1 ||
    fn.returns[0] === 'error'
  ) {
    throw new Error(
      `Go test capture requires named arguments and one JSON-compatible result: ${fn.name}`,
    );
  }
  const native = '_tsa_test_original_' + fn.name;
  const args = fn.params.map((param) => param.name).join(', ');
  const alias = Buffer.concat([
    source.subarray(0, fn.originalName),
    Buffer.from(native),
    source.subarray(fn.originalName + Buffer.byteLength(fn.name)),
  ]);
  const wrapper = `
${fn.signature.replace(/^func\s*/, `func ${fn.name}`)} {
 return _tsa_observe(${JSON.stringify(fn.name)}, []any{${args}}, func()any { return ${native}(${args}) }).(${fn.returns[0]})
}
`;
  return { alias, wrapper };
}

export async function captureGoTests(
  path: string,
  artifacts: string,
  scratch: string,
  request: RecorderRequest,
): Promise<Observation[]> {
  const files = (await readdir(path))
    .filter((file) => file.endsWith('.go') && !file.endsWith('_test.go'))
    .map((name) => join(path, name));
  const parsed = await scanGo(files, artifacts);
  const replacements: Record<string, string> = {};
  const selected = new Set<string>();
  for (const [index, file] of parsed.entries()) {
    const functions = file.functions
      .filter((fn) => request.targets.includes(fn.name))
      .sort((a, b) => b.originalName - a.originalName);
    if (!functions.length) continue;
    let source = Buffer.from(await readFile(file.file));
    if (/\b_tsa_\w+/.test(source.toString()))
      throw new Error('Original uses reserved Go capture identifiers');
    const wrappers: string[] = [];
    for (const fn of functions) {
      const { alias, wrapper } = replace(source, fn);
      source = Buffer.from(alias);
      wrappers.push(wrapper);
      selected.add(fn.name);
    }
    if (!Object.keys(replacements).length) {
      const text = source.toString();
      const packageLine =
        /^package[ \t]+[A-Za-z_]\w*[ \t]*(?:\/\/[^\r\n]*)?\r?\n/m.exec(text);
      if (!packageLine) throw new Error('Cannot locate Go package clause');
      const offset = Buffer.byteLength(
        text.slice(0, packageLine.index + packageLine[0].length),
      );
      const imports =
        'import (_tsa_json "encoding/json"; _tsa_base64 "encoding/base64"; _tsa_fmt "fmt"; _tsa_io "io"; _tsa_os "os"; _tsa_atomic "sync/atomic")\n';
      source = Buffer.concat([
        source.subarray(0, offset),
        Buffer.from(imports),
        source.subarray(offset),
      ]);
      wrappers.push(trace);
    }
    const replacement = join(scratch, `capture-${index}.go`);
    await writeFile(
      replacement,
      Buffer.concat([source, Buffer.from(wrappers.join('\n'))]),
    );
    replacements[file.file] = replacement;
  }
  if (selected.size !== request.targets.length)
    throw new Error(
      'Go test capture could not instrument every configured function',
    );
  const overlay = join(scratch, 'test-overlay.json');
  const output = join(scratch, 'tests.jsonl');
  await writeFile(overlay, JSON.stringify({ Replace: replacements }));
  const flags = request.tests?.slice(1) ?? [];
  if (flags.some((option) => /^-(overlay|o|exec|c)(=|$)/.test(option)))
    throw new Error('Go test capture manages its own executable and overlay');
  const result = await execa(
    goExecutable(),
    ['test', '-count=1', '-overlay', overlay, ...flags],
    {
      cwd: path,
      env: { ...goEnvironment(artifacts), TS_ANYTHING_TRACE: output },
      timeout: 120_000,
      maxBuffer: 8 * 1024 * 1024,
      reject: false,
    },
  );
  if (result.failed)
    throw new Error(
      `Original Go test suite failed: ${result.stdout}\n${result.stderr}`,
    );
  const captured = (
    await readFile(output, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return '';
      throw error;
    })
  )
    .split('\n')
    .filter(Boolean);
  if (!captured.length)
    throw new Error(
      'Original Go test suite did not call the configured exports',
    );
  return captured.map((line) => {
    const item = z
      .object({
        name: z.string(),
        args: z.array(z.unknown()),
        out: z.object({
          result: z.discriminatedUnion('kind', [
            z.object({ kind: z.literal('return'), value: z.unknown() }),
            z.object({
              kind: z.literal('throw'),
              type: z.string(),
              message: z.string(),
            }),
          ]),
          stdout: z.string(),
          stderr: z.string(),
        }),
      })
      .parse(JSON.parse(line));
    const result =
      item.out.result.kind === 'return'
        ? { kind: 'return' as const, value: encode(item.out.result.value) }
        : {
            kind: 'throw' as const,
            type: item.out.result.type,
            ...(request.capture.messages
              ? { message: item.out.result.message }
              : {}),
          };
    return {
      input: { target: item.name, args: encode(item.args) },
      outcome: outcomeSchema.parse({ ...item.out, result }),
    };
  });
}
