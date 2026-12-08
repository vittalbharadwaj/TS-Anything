import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execa } from 'execa';
import ts from 'typescript';
import { z } from 'zod';
import { goEnvironment, goExecutable, scanGo } from '../../recorders/src/go.js';
import { type Domain } from '../../core/src/index.js';
import { goCpuHits } from './go-profile.js';
import { inside, listFiles, writeJson } from './project.js';

const jsExtensions = /\.[cm]?js$/;
const python = process.platform === 'win32' ? 'python' : 'python3';

type Language = 'python' | 'javascript' | 'go';
export type Unit = {
  language: Language;
  path: string;
  name: string;
  dependencies: string[];
  risks: string[];
  score: number;
  domains: Domain[] | null;
};

const signature = z.object({
  name: z.string(),
  parameters: z.array(z.tuple([z.string(), z.string()])),
  risks: z.array(z.string()),
});
const pythonFile = z.object({
  file: z.string(),
  imports: z.array(z.string()),
  units: z.array(signature),
  error: z.string().optional(),
});
type FileScan = z.infer<typeof pythonFile>;

const pythonScan = String.raw`
import ast, json, sys, tokenize
scans=[]
for filename in json.load(sys.stdin):
    item={"file": filename, "imports": [], "units": []}
    try:
        with tokenize.open(filename) as source:
            tree=ast.parse(source.read(), filename)
        for node in tree.body:
            if isinstance(node, ast.Import):
                item["imports"].extend(x.name for x in node.names)
            if isinstance(node, ast.ImportFrom):
                item["imports"].append("." * node.level + (node.module or ""))
            if isinstance(node,(ast.FunctionDef,ast.AsyncFunctionDef)) and not node.name.startswith("_"):
                args=node.args
                positional=args.posonlyargs+args.args
                params=[[x.arg,ast.unparse(x.annotation) if x.annotation else ""] for x in positional]
                risks=[]
                if args.kwonlyargs or args.vararg or args.kwarg:
                    risks.append("dynamic or keyword-only parameters")
                if isinstance(node,ast.AsyncFunctionDef):
                    risks.append("async function")
                if any(isinstance(x,(ast.Global,ast.Nonlocal,ast.Yield,ast.YieldFrom)) for x in ast.walk(node)):
                    risks.append("external state or generator")
                if node.decorator_list:
                    risks.append("decorated function")
                item["units"].append({"name":node.name,"parameters":params,"risks":risks})
    except (SyntaxError,UnicodeError) as exc:
        item["error"]=str(exc)
    scans.append(item)
print(json.dumps(scans))
`;

function jsScan(file: string, text: string): FileScan {
  const source = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );
  const imports = new Set<string>();
  const units: FileScan['units'] = [];
  function add(
    name: string,
    node: ts.FunctionLikeDeclaration,
    risks: string[],
  ) {
    if (!/^[A-Za-z_][\w]*$/.test(name)) return;
    if (
      node.parameters.some(
        (param) => param.dotDotDotToken || !ts.isIdentifier(param.name),
      )
    )
      risks.push('dynamic or destructured parameters');
    if (
      node.modifiers?.some(
        (modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword,
      )
    )
      risks.push('async function');
    if ('asteriskToken' in node && node.asteriskToken) risks.push('generator');
    units.push({
      name,
      parameters: node.parameters.map((param) => [
        param.name.getText(source),
        param.type?.getText(source) ?? '',
      ]),
      risks,
    });
  }
  for (const statement of source.statements) {
    if (
      (ts.isImportDeclaration(statement) ||
        ts.isExportDeclaration(statement)) &&
      statement.moduleSpecifier &&
      ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      imports.add(statement.moduleSpecifier.text);
    }
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.modifiers?.some(
        (item) => item.kind === ts.SyntaxKind.ExportKeyword,
      )
    ) {
      const isDefault = statement.modifiers.some(
        (item) => item.kind === ts.SyntaxKind.DefaultKeyword,
      );
      if (isDefault || statement.name)
        add(
          isDefault ? 'default' : (statement.name?.text ?? ''),
          statement,
          isDefault ? ['default ESM export requires manual wiring'] : [],
        );
    }
    if (
      ts.isVariableStatement(statement) &&
      statement.modifiers?.some(
        (item) => item.kind === ts.SyntaxKind.ExportKeyword,
      )
    ) {
      for (const declaration of statement.declarationList.declarations) {
        if (
          ts.isIdentifier(declaration.name) &&
          declaration.initializer &&
          (ts.isFunctionExpression(declaration.initializer) ||
            ts.isArrowFunction(declaration.initializer))
        ) {
          add(declaration.name.text, declaration.initializer, [
            'exported variable requires manual wiring',
          ]);
        }
      }
    }
    if (
      ts.isExpressionStatement(statement) &&
      ts.isBinaryExpression(statement.expression)
    ) {
      const { left, right, operatorToken } = statement.expression;
      const target = /^(?:module\.)?exports(?:\.([A-Za-z_]\w*))?$/.exec(
        left.getText(source),
      );
      if (
        target &&
        operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        (ts.isFunctionExpression(right) || ts.isArrowFunction(right))
      ) {
        add(target[1] ?? 'default', right, []);
      }
    }
  }
  for (const match of text.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g))
    if (match[1]) imports.add(match[1]);
  return { file, imports: [...imports], units };
}

function pickDomain(name: string, annotation: string): Domain | undefined {
  if (
    ['int', 'float', 'number'].includes(annotation) ||
    /^(n|x|y|id|value|count|size|limit|index|length|age|offset|amount|num(?:ber)?)$/i.test(
      name,
    )
  ) {
    return { kind: 'integer', min: 0, max: 100_000 };
  }
  if (
    ['str', 'string'].includes(annotation) ||
    /^(s|word|string|text|pattern|message|label|name|title|prefix|suffix)$/i.test(
      name,
    )
  ) {
    return { kind: 'string', alphabet: 'aeiouABC-_. 123🦉', min: 2, max: 32 };
  }
  if (
    ['bool', 'boolean'].includes(annotation) ||
    /^(is|has|should)[A-Z_]/.test(name)
  )
    return { kind: 'pick', values: [false, true] };
}

export async function analyze(repoInput: string) {
  const repo = await realpath(repoInput);
  const files = (await listFiles(repo)).filter((file) => {
    const path = relative(repo, file);
    return !/(^|[\\/])(?:dist|\.venv|\.cache|\.cursor|\.gemini|\.codex|upstream|fixtures)([\\/]|$)/.test(
      path,
    );
  });
  const pythonFiles = files.filter((file) => file.endsWith('.py'));
  const goFiles = files.filter(
    (file) => /\.go$/.test(file) && !file.endsWith('_test.go'),
  );
  const jsFiles = files.filter((file) => jsExtensions.test(file));
  const scans = await Promise.all([
    pythonFiles.length
      ? execa(python, ['-I', '-B', '-c', pythonScan], {
          input: JSON.stringify(pythonFiles),
          timeout: 30_000,
          maxBuffer: 16 * 1024 * 1024,
        }).then((outcome) =>
          z.array(pythonFile).parse(JSON.parse(outcome.stdout)),
        )
      : [],
    Promise.all(
      jsFiles.map(async (file) => jsScan(file, await readFile(file, 'utf8'))),
    ),
  ]);
  const units: Unit[] = (await scanGo(goFiles, join(repo, 'ts-port'))).flatMap(
    (file) =>
      file.functions.map((fn) => {
        const domains = fn.params.map(({ name, type }) =>
          pickDomain(name, type),
        );
        const risks = [
          ...(fn.variadic || fn.generics
            ? ['dynamic or generic parameters']
            : []),
          ...(domains.some((domain) => domain === undefined)
            ? ['input domains need review']
            : []),
        ];
        return {
          language: 'go',
          path: relative(repo, file.file).replaceAll('\\', '/'),
          name: fn.name,
          dependencies: file.imports.slice().sort(),
          risks,
          score: 100 - risks.length * 15 - file.imports.length * 2,
          domains: domains.every((domain) => domain !== undefined)
            ? domains
            : null,
        };
      }),
  );
  const errors: { path: string; message: string }[] = [];
  for (const scan of scans.flat()) {
    const path = relative(repo, scan.file).replaceAll('\\', '/');
    if (scan.error)
      errors.push({ path, message: scan.error.replaceAll(scan.file, path) });
    const dependencies = [...new Set(scan.imports)].sort();
    for (const { name, parameters, risks: found } of scan.units) {
      const risks = [...found];
      const domains = parameters.map(([name, type]) => pickDomain(name, type));
      if (domains.some((value) => value === undefined))
        risks.push('input domains need review');
      if (
        dependencies.some((entry) =>
          /^(os|sys|socket|http|subprocess|node:fs|fs|node:http|net|node:child_process)$/.test(
            entry,
          ),
        )
      )
        risks.push('process, filesystem, or network dependency');
      const score =
        100 - risks.length * 15 - Math.min(20, dependencies.length * 2);
      units.push({
        language: scan.file.endsWith('.py') ? 'python' : 'javascript',
        path,
        name,
        dependencies,
        risks,
        score,
        domains: domains.every((value) => value !== undefined) ? domains : null,
      });
    }
  }
  units.sort(
    (a, b) =>
      b.score - a.score ||
      `${a.path}:${a.name}`.localeCompare(`${b.path}:${b.name}`),
  );
  return {
    files: pythonFiles.length + jsFiles.length + goFiles.length,
    units,
    errors,
  };
}

type Hit = { path: string; name: string; selfMs: number; samples: number };
const pstats = String.raw`
import json,pstats,sys
stats=pstats.Stats(sys.argv[1])
print(json.dumps([{"file":file,"name":name,"selfMs":self_time*1000,"samples":calls}
 for (file,line,name), (_,calls,self_time,_,_) in stats.stats.items()]))
`;
const rawHit = z.object({
  file: z.string(),
  name: z.string(),
  selfMs: z.number().nonnegative(),
  samples: z.number().nonnegative(),
});
const cpu = z.object({
  nodes: z.array(
    z.object({
      id: z.number(),
      callFrame: z.object({ functionName: z.string(), url: z.string() }),
    }),
  ),
  samples: z.array(z.number()),
  timeDeltas: z.array(z.number()),
});

export async function profile(repoInput: string, workload: string[]) {
  const repo = await realpath(repoInput);
  const [executable, ...args] = workload;
  if (!executable || !args.length)
    throw new Error(
      'Use profile <repo> -- node workload.js or python workload.py',
    );
  const name = basename(executable).toLowerCase();
  const go = /^(?:go)(?:\.exe)?$/.test(name);
  if (!go && !/^(?:node|python(?:3(?:\.\d+)?)?)(?:\.exe)?$/.test(name))
    throw new Error('Profile needs a Node.js, Python, or Go test workload');
  if (args.includes('-c') || args.includes('-e') || args.includes('--eval'))
    throw new Error('Profile needs a workload file or Python module');
  const root = join(repo, 'ts-port');
  await mkdir(root, { recursive: true });
  const scratch = await mkdtemp(join(root, '.replay-profile-'));
  try {
    let raw: z.infer<typeof rawHit>[];
    const t0 = performance.now();
    const runOptions = {
      cwd: repo,
      timeout: 90_000,
      maxBuffer: 16 * 1024 * 1024,
      env: { TS_ANYTHING_ORIGINAL: '1', PYTHONDONTWRITEBYTECODE: '1' },
    };
    if (go) {
      if (args[0] !== 'test')
        throw new Error('Use profile <repo> -- go test <package> [test flags]');
      const profileFile = join(scratch, 'cpu.out');
      const binary = join(scratch, 'program.test');
      const runtime = executable === 'go' ? goExecutable() : executable;
      const env = goEnvironment(root);
      await execa(
        runtime,
        [
          'test',
          '-count=1',
          '-cpuprofile',
          profileFile,
          '-o',
          binary,
          ...args.slice(1),
        ],
        { ...runOptions, env },
      );
      raw = goCpuHits(await readFile(profileFile));
    } else if (name.startsWith('node')) {
      await execa(
        executable,
        ['--cpu-prof', '--cpu-prof-dir', scratch, ...args],
        runOptions,
      );
      raw = [];
      for (const file of (await readdir(scratch)).filter((file) =>
        file.endsWith('.cpuprofile'),
      )) {
        const profile = cpu.parse(
          JSON.parse(await readFile(join(scratch, file), 'utf8')),
        );
        const nodes = new Map(
          profile.nodes.map(({ id, callFrame }) => [id, callFrame]),
        );
        const grouped = new Map<string, z.infer<typeof rawHit>>();
        for (const [index, sample] of profile.samples.entries()) {
          const frame = nodes.get(sample);
          if (!frame?.url.startsWith('file:') || !frame.functionName) continue;
          const path = fileURLToPath(frame.url);
          const key = path + '::' + frame.functionName;
          const previous = grouped.get(key) ?? {
            file: path,
            name: frame.functionName,
            selfMs: 0,
            samples: 0,
          };
          previous.selfMs += Math.max(0, profile.timeDeltas[index] ?? 0) / 1000;
          previous.samples++;
          grouped.set(key, previous);
        }
        raw.push(...grouped.values());
      }
    } else {
      const stats = join(scratch, 'data.pstats');
      await execa(
        executable,
        ['-B', '-m', 'cProfile', '-o', stats, ...args],
        runOptions,
      );
      const result = await execa(
        executable,
        ['-I', '-B', '-c', pstats, stats],
        runOptions,
      );
      raw = z.array(rawHit).parse(JSON.parse(result.stdout));
    }
    const grouped = new Map<string, Hit>();
    for (const item of raw) {
      if (item.file.startsWith('<') || item.file.startsWith('~')) continue;
      const path = resolve(repo, item.file);
      if (
        !inside(repo, path) ||
        inside(root, path) ||
        path.includes('/node_modules/')
      )
        continue;
      const filename = relative(repo, path).replaceAll('\\', '/');
      const key = filename + '::' + item.name;
      const previous = grouped.get(key) ?? {
        path: filename,
        name: item.name,
        selfMs: 0,
        samples: 0,
      };
      previous.selfMs += item.selfMs;
      previous.samples += item.samples;
      grouped.set(key, previous);
    }
    if (!grouped.size)
      throw new Error(
        'The workload produced no attributable in-repository function samples',
      );
    const report = {
      runtime: go ? 'go' : name.startsWith('node') ? 'javascript' : 'python',
      workload,
      elapsedMs: performance.now() - t0,
      hits: [...grouped.values()].sort(
        (a, b) =>
          b.selfMs - a.selfMs ||
          a.path.localeCompare(b.path) ||
          a.name.localeCompare(b.name),
      ),
    };
    await writeJson(join(root, 'profile.json'), report);
    return report;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export async function createDomainsFile(directory: string, unit: Unit) {
  const path = join(directory, 'domains.json');
  await writeFile(path, JSON.stringify({ [unit.name]: unit.domains }));
  return path;
}
