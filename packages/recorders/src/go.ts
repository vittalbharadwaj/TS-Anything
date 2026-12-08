import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { captureGoTests } from './go-tests.js';
import { sandboxCommand } from './index.js';
import { execa } from 'execa';
import { z } from 'zod';
import {
  decode,
  encode,
  type Input,
  type Observation,
  type Recorder,
} from '../../core/src/index.js';

const typedParam = z.object({ name: z.string(), type: z.string() });
const goFunction = z.object({
  name: z.string(),
  start: z.number(),
  originalName: z.number(),
  params: z.array(typedParam),
  returns: z.array(z.string()),
  variadic: z.boolean(),
  generics: z.boolean(),
  signature: z.string(),
});
const scanSchema = z.object({
  file: z.string(),
  imports: z.array(z.string()),
  functions: z.array(goFunction),
});
export type GoFunction = z.infer<typeof goFunction>;
export const goExecutable = () => process.env.TS_ANYTHING_GO || 'go';

export function goEnvironment(root: string) {
  return {
    GOCACHE:
      process.env.GOCACHE || join(root, '.ts-anything-state', 'go-cache'),
    GOMODCACHE:
      process.env.GOMODCACHE || join(root, '.ts-anything-state', 'go-modcache'),
    GOPROXY: 'off',
    GOSUMDB: 'off',
    GOTOOLCHAIN: 'local',
    GOWORK: 'off',
    GOFLAGS: '-buildvcs=false',
    CGO_ENABLED: '0',
    TS_ANYTHING_ORIGINAL: '1',
  };
}

const scanner = String.raw`
package main
import ("bytes";"encoding/json";"go/ast";"go/format";"go/parser";"go/token";"os";"strconv")
type Param struct { Name string "json:\"name\""; Type string "json:\"type\"" }
type Func struct {
 Name string "json:\"name\""; Start int "json:\"start\""; OriginalName int "json:\"originalName\""
 Params []Param "json:\"params\""; Returns []string "json:\"returns\""; Variadic bool "json:\"variadic\""
 Generics bool "json:\"generics\""; Signature string "json:\"signature\""
}
type Unit struct { File string "json:\"file\""; Imports []string "json:\"imports\""; Functions []Func "json:\"functions\"" }
func spelling(fs *token.FileSet, node ast.Node) string { var out bytes.Buffer; if err:=format.Node(&out,fs,node);err!=nil{panic(err)};return out.String() }
func main(){
 var names []string
 if err:=json.NewDecoder(os.Stdin).Decode(&names);err!=nil{panic(err)}
 units:=[]Unit{}
 for _, file:=range names {
  fs:=token.NewFileSet()
  tree,err:=parser.ParseFile(fs,file,nil,parser.SkipObjectResolution)
  if err!=nil{panic(err)}
  unit:=Unit{File:file,Imports:[]string{},Functions:[]Func{}}
  for _,imp:=range tree.Imports { value,err:=strconv.Unquote(imp.Path.Value);if err!=nil{panic(err)};unit.Imports=append(unit.Imports,value) }
  for _,d:=range tree.Decls {
   fn,ok:=d.(*ast.FuncDecl);if !ok||fn.Recv!=nil||fn.Body==nil||!fn.Name.IsExported(){continue}
   f:=Func{Name:fn.Name.Name,Start:fs.Position(fn.Pos()).Offset,OriginalName:fs.Position(fn.Name.Pos()).Offset,Params:[]Param{},Returns:[]string{},Generics:fn.Type.TypeParams!=nil,Signature:spelling(fs,fn.Type)}
   for _,field:=range fn.Type.Params.List {
    if _,ok:=field.Type.(*ast.Ellipsis);ok{f.Variadic=true}
    t:=spelling(fs,field.Type)
    if len(field.Names)==0{f.Params=append(f.Params,Param{Type:t})}
    for _,name:=range field.Names{f.Params=append(f.Params,Param{Name:name.Name,Type:t})}
   }
   if fn.Type.Results!=nil{
    for _,field:=range fn.Type.Results.List{count:=len(field.Names);if count==0{count=1};for i:=0;i<count;i++{f.Returns=append(f.Returns,spelling(fs,field.Type))}}
   }
   unit.Functions=append(unit.Functions,f)
  }
  units=append(units,unit)
 }
 if err:=json.NewEncoder(os.Stdout).Encode(units);err!=nil{panic(err)}
}
`;

export async function scanGo(files: string[], artifacts: string) {
  if (!files.length) return [];
  await mkdir(artifacts, { recursive: true });
  const scratch = await mkdtemp(join(artifacts, '.replay-go-scan-'));
  try {
    const source = join(scratch, 'scanner.go');
    await writeFile(source, scanner);
    const run = await execa(goExecutable(), ['run', source], {
      cwd: scratch,
      input: JSON.stringify(files),
      env: goEnvironment(artifacts),
      timeout: 120_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    return z.array(scanSchema).parse(JSON.parse(run.stdout));
  } finally {
    await rm(scratch, { force: true, recursive: true });
  }
}

const driver = String.raw`
package main
import("encoding/base64";"encoding/json";"fmt";"io";"os";"reflect";"math";"strconv")
type Argument struct { Value json.RawMessage "json:\"value\""; Integer string "json:\"integer\"" }
type Input struct { Target string "json:\"target\""; Args []Argument "json:\"args\"" }
type Out struct {
 Kind string "json:\"kind\""
 Type string "json:\"type,omitempty\""; Message string "json:\"message,omitempty\""
 Value json.RawMessage "json:\"value,omitempty\""
 Special string "json:\"special,omitempty\""
 Stdout string "json:\"stdout\""; Stderr string "json:\"stderr\""
}
var errorType = reflect.TypeOf((*error)(nil)).Elem()
func fail(err error){if err!=nil{panic(err)}}
func captured(f *os.File) string{
 _,err:=f.Seek(0,io.SeekStart);fail(err)
 data,err:=io.ReadAll(io.LimitReader(f,8*1024*1024+1));fail(err)
 if len(data)>8*1024*1024{panic("Go call output exceeds 8 MiB")}
 return base64.StdEncoding.EncodeToString(data)
}
func invoke(fn reflect.Value,args []reflect.Value)(values []reflect.Value, problem any){
 defer func(){if value:=recover(); value!=nil{problem=value}}()
 return fn.Call(args),nil
}
func observation(fn reflect.Value,args []reflect.Value) Out{
 output,err:=os.CreateTemp("","tsa-stdout");fail(err)
 defer os.Remove(output.Name());defer output.Close()
 errors,err:=os.CreateTemp("","tsa-stderr");fail(err)
 defer os.Remove(errors.Name());defer errors.Close()
 stdout,stderr:=os.Stdout,os.Stderr
 os.Stdout,os.Stderr=output,errors
 values,problem:=invoke(fn,args)
 os.Stdout,os.Stderr=stdout,stderr
 result:=Out{Kind:"return",Stdout:captured(output),Stderr:captured(errors)}
 if problem==nil&&len(values)>0 {
  last:=values[len(values)-1]
  if last.Type().Implements(errorType) {
   candidate:=last.Interface()
   if candidate!=nil{problem=candidate}
   values=values[:len(values)-1]
  }
 }
 if problem!=nil {result.Kind="throw";result.Type=fmt.Sprintf("%T",problem);result.Message=fmt.Sprint(problem);return result}
 var value any
 if len(values)==1 {value=values[0].Interface()}
 if len(values)>1 {items:=[]any{};for _,v:=range values{items=append(items,v.Interface())};value=items}
 if n,ok:=value.(float64);ok {
  if math.IsNaN(n){result.Special="NaN";return result}
  if math.IsInf(n,1){result.Special="Infinity";return result}
  if math.IsInf(n,-1){result.Special="-Infinity";return result}
  if n==0&&math.Signbit(n){result.Special="-0";return result}
 }
 data,err:=json.Marshal(value);fail(err)
 if len(values)==1 {
  text:=string(data)
  if i,err:=strconv.ParseInt(text,10,64);err==nil&&(i>9007199254740991||i< -9007199254740991){result.Special="bigint";result.Value,_=json.Marshal(text);return result}
  if u,err:=strconv.ParseUint(text,10,64);err==nil&&u>9007199254740991{result.Special="bigint";result.Value,_=json.Marshal(text);return result}
 }
 result.Value=data;return result
}
func main(){
 var inputs []Input; fail(json.NewDecoder(os.Stdin).Decode(&inputs))
 out:=[]Out{}
 for _,entry:=range inputs {
  fn,ok:=targets[entry.Target];if !ok{panic(fmt.Sprintf("missing function %s",entry.Target))}
  signature:=fn.Type()
  if signature.IsVariadic()||signature.NumIn()!=len(entry.Args){panic(fmt.Sprintf("unsupported signature or wrong arity for %s",entry.Target))}
  args:=[]reflect.Value{}
  for index,argument:=range entry.Args{
   v:=reflect.New(signature.In(index))
   data:=argument.Value
   if argument.Integer!=""{data=json.RawMessage(argument.Integer)}
   if err:=json.Unmarshal(data,v.Interface());err!=nil{panic(fmt.Sprintf("invalid argument %d for %s: %v",index,entry.Target,err))}
   args=append(args,v.Elem())
  }
  out=append(out,observation(fn,args))
 }
 fail(json.NewEncoder(os.Stdout).Encode(out))
}

`;

const goOutcome = z.object({
  kind: z.enum(['return', 'throw']),
  type: z.string().optional(),
  message: z.string().optional(),
  value: z.unknown().optional(),
  special: z.string().optional(),
  stdout: z.string(),
  stderr: z.string(),
});
const nativeNumber = new Map([
  ['NaN', NaN],
  ['Infinity', Infinity],
  ['-Infinity', -Infinity],
  ['-0', -0],
]);

function goInput(input: Input) {
  const args = decode(input.args);
  if (!Array.isArray(args))
    throw new Error('Go arguments must be positional JSON values');
  const seen = new Set<object>();
  const convert = (value: unknown): unknown => {
    if (
      typeof value === 'bigint' ||
      value === undefined ||
      value instanceof Date ||
      Buffer.isBuffer(value) ||
      value instanceof Map ||
      value instanceof Set ||
      (typeof value === 'number' && !Number.isFinite(value))
    )
      throw new Error('Unsupported input value for a Go JSON parameter');
    if (value && typeof value === 'object') {
      if (seen.has(value))
        throw new Error('Go JSON arguments cannot contain cycles or aliases');
      seen.add(value);
      if (Array.isArray(value))
        return value.map((item: unknown) => convert(item));
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, convert(item)]),
      );
    }
    return value;
  };
  return {
    target: input.target,
    args: args.map((item: unknown) =>
      typeof item === 'bigint' || Object.is(item, -0)
        ? { integer: Object.is(item, -0) ? '-0.0' : String(item) }
        : { value: convert(item) },
    ),
  };
}

function validateJSONResult(value: unknown): unknown {
  if (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    !Number.isSafeInteger(value)
  ) {
    throw new Error(
      'Go returned a nested number outside JavaScript’s safe integer range',
    );
  }
  if (value && typeof value === 'object')
    Object.values(value).forEach(validateJSONResult);
  return value;
}

export function goRecorder(source: string, artifacts: string): Recorder {
  return {
    async record(request) {
      if (request.capture.pinClock)
        throw new Error(
          'Go cannot pin standard-library clocks. Use an original with injected clocks.',
        );
      if (request.capture.sandbox && request.tests)
        throw new Error(
          'Sandboxed Go test-suite capture is unsupported. Refusing to run without isolation.',
        );
      const path = resolve(source, request.module);
      if (
        relative(source, path).startsWith('..') ||
        isAbsolute(relative(source, path))
      )
        throw new Error('Go package must be within the source module');
      const text = await readFile(join(source, 'go.mod'), 'utf8');
      const module = /^module\s+["]?([^"\s]+)["]?/m.exec(text)?.[1];
      if (!module)
        throw new Error('Go recorder needs a module with a go.mod file');
      const suffix = relative(source, path).replaceAll('\\', '/');
      const version = /(?:\/v|\.v)([2-9][0-9]*)$/.exec(module)?.[1] ?? '0';
      const imported = suffix ? module + '/' + suffix : module;
      const scratch = await mkdtemp(join(artifacts, '.replay-go-'));
      try {
        await writeFile(
          join(scratch, 'go.mod'),
          `module ts-anything-driver\n\ngo 1.22\n\nrequire ${module} v${version}.0.0\nreplace ${module} => ${JSON.stringify(source)}\n`,
        );
        const map = request.targets
          .map((target) => {
            if (!/^[A-Z][\w]*$/.test(target))
              throw new Error('Go recorder targets must be exported functions');
            return `${JSON.stringify(target)}: reflect.ValueOf(original.${target})`;
          })
          .join(',');
        const code =
          driver.replace(
            'import(',
            `import(original ${JSON.stringify(imported)};`,
          ) + `\nvar targets = map[string]reflect.Value{${map}}\n`;
        await writeFile(join(scratch, 'main.go'), code);
        const binary = join(
          scratch,
          process.platform === 'win32' ? 'driver.exe' : 'driver',
        );
        await execa(
          goExecutable(),
          ['build', '-trimpath', '-mod=mod', '-o', binary, './'],
          {
            cwd: scratch,
            env: goEnvironment(artifacts),
            timeout: 120_000,
            maxBuffer: 16 * 1024 * 1024,
          },
        );
        const sandbox = request.capture.sandbox;
        const temp =
          sandbox && process.platform === 'darwin'
            ? await mkdtemp(join(tmpdir(), 'tsa-go-'))
            : undefined;
        const launch = sandbox
          ? await sandboxCommand(binary, path, temp, [scratch], true)
          : { command: binary, args: [] };
        const result = await execa(launch.command, launch.args, {
          cwd: path,
          env: {
            ...goEnvironment(artifacts),
            ...(temp ? { TMPDIR: temp } : {}),
          },
          input: JSON.stringify(request.inputs.map(goInput)),
          timeout: 30_000,
          maxBuffer: 64 * 1024 * 1024,
          reject: false,
        }).finally(async () => {
          if (temp) await rm(temp, { recursive: true, force: true });
        });
        if (result.failed || result.stderr)
          throw new Error(
            `${sandbox ? 'Sandboxed ' : ''}Go recording failed: ${result.stderr || result.shortMessage}`,
          );
        const outcomes = z.array(goOutcome).parse(JSON.parse(result.stdout));
        const direct = outcomes.map((outcome, index): Observation => {
          const entry = request.inputs[index];
          if (!entry)
            throw new Error('Go recorder returned an unexpected observation');
          const value =
            outcome.special === 'bigint'
              ? BigInt(String(outcome.value))
              : outcome.special
                ? nativeNumber.get(outcome.special)
                : validateJSONResult(outcome.value);
          return {
            input: entry,
            outcome: {
              stdout: outcome.stdout,
              stderr: outcome.stderr,
              result:
                outcome.kind === 'throw'
                  ? {
                      kind: 'throw',
                      type: outcome.type ?? 'error',
                      ...(request.capture.messages
                        ? { message: outcome.message ?? '' }
                        : {}),
                    }
                  : { kind: 'return', value: encode(value) },
            },
          };
        });
        return request.tests
          ? [
              ...direct,
              ...(await captureGoTests(path, artifacts, scratch, request)),
            ]
          : direct;
      } finally {
        await rm(scratch, { force: true, recursive: true });
      }
    },
  };
}
