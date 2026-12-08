import {
  access,
  mkdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import {
  basename,
  dirname,
  extname,
  join,
  relative,
  resolve,
  sep,
} from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { generateGoOverlay } from '../../bridges/src/go.js';
import { scanGo } from '../../recorders/src/go.js';
import { execa } from 'execa';
import { z } from 'zod';
import {
  javascriptSwitch,
  pythonBridge,
  pythonSwitch,
  replaceSource,
  switchBlock,
} from '../../bridges/src/index.js';
import { canonicalJson, sha256, targetSchema } from '../../core/src/index.js';
import { audit } from './audit.js';
import { unitFingerprint } from './gate.js';
import {
  currentCases,
  inside,
  jsonFile,
  openProject,
  writeJson,
  type Project,
} from './project.js';
import { buildPort } from './replay.js';

const require = createRequire(import.meta.url);
const worker = fileURLToPath(new URL('./replay-worker.js', import.meta.url));
const receiptSchema = z.object({
  version: z.literal(1),
  unit: z.string(),
  source: z.string(),
  cases: z.string(),
  matched: z.number().int().positive(),
  freshMatched: z.number().int().nonnegative(),
});
const switchSchema = z.object({
  block: z.string(),
  file: z.string(),
  artifact: z.string(),
});

export async function readReceipt(project: Project) {
  const receipt = receiptSchema.parse(
    await jsonFile(join(project.dir, 'gate.json')),
  );
  const cases = await currentCases(project);
  if (
    receipt.unit !== (await unitFingerprint(project)) ||
    receipt.source !== cases.source ||
    receipt.cases !== sha256(canonicalJson(cases)) ||
    receipt.matched !== cases.cases.length
  ) {
    throw new Error('Stale gate receipt. Run gate before enabling the port.');
  }
  return receipt;
}

export async function originalEntry(project: Project): Promise<string> {
  const module = project.config.module;
  if (project.config.language === 'go') {
    const name = project.config.goFile;
    if (!name) throw new Error('Configure goFile to enable a native Go bridge');
    const path = await realpath(resolve(project.original, name));
    if (!inside(project.original, path) || !path.endsWith('.go'))
      throw new Error('Invalid Go source file');
    return path;
  }
  const candidates =
    project.config.language === 'python'
      ? [
          module.replaceAll('.', '/') + '.py',
          module.replaceAll('.', '/') + '/__init__.py',
        ]
      : [module];
  for (const name of candidates) {
    const path = await realpath(resolve(project.original, name)).catch(
      () => '',
    );
    if (path && inside(project.original, path)) return path;
  }
  throw new Error('Original module does not resolve to a source file');
}

function paths(project: Project) {
  const directory = join(project.dir, '.ts-anything-state');
  return { directory, activation: join(directory, 'activation.json') };
}

export async function activation(project: Project) {
  try {
    return switchSchema.parse(await jsonFile(paths(project).activation));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

export async function enable(project: Project) {
  const receipt = await readReceipt(project);
  if (await activation(project))
    throw new Error('A switch is already registered for this unit');
  const file = await originalEntry(project);
  const content = await readFile(file, 'utf8');
  if (content.includes('ts-anything:begin'))
    throw new Error('The original already contains a ts-anything switch');
  const repo = dirname(dirname(project.dir));
  const { directory, activation: state } = paths(project);
  const output = join(directory, receipt.unit);
  await mkdir(output, { recursive: true });
  const entry = await buildPort(project, output);
  const useRelative = (path: string) =>
    './' + relative(dirname(file), path).split(sep).join('/');
  const targets = Object.keys(project.config.targets);
  let body: string;
  let overlay: string | undefined;
  if (project.config.language === 'python') {
    const runtime = join(output, 'runtime.py');
    await writeFile(
      runtime,
      pythonBridge(process.execPath, worker, relative(output, entry)),
    );
    body = pythonSwitch(useRelative(runtime), targets);
  } else if (project.config.language === 'go') {
    const scan = (await scanGo([file], project.dir))[0];
    const functions =
      scan?.functions.filter((fn) => targets.includes(fn.name)) ?? [];
    if (functions.length !== targets.length)
      throw new Error('Go source does not declare all configured exports');
    overlay = await generateGoOverlay(
      file,
      output,
      functions,
      entry,
      process.execPath,
      worker,
    );
    body = `// Build this package with -overlay=${useRelative(overlay)} to select the gated TypeScript implementation.`;
  } else {
    const ast = ts.createSourceFile(
      file,
      content,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.JS,
    );
    const cjs =
      extname(file) === '.cjs' ||
      (!ts.isExternalModule(ast) &&
        /\b(?:module\.exports|exports\.)/.test(content));
    const functions = new Set(
      ast.statements.flatMap((node) =>
        ts.isFunctionDeclaration(node) && node.name ? [node.name.text] : [],
      ),
    );
    if (!cjs && targets.some((target) => !functions.has(target)))
      throw new Error(
        'In-place ESM switching requires named function declarations',
      );
    body = javascriptSwitch(useRelative(entry), targets, cjs);
  }
  const block = switchBlock(
    basename(project.dir),
    project.config.language,
    body,
  );
  await writeJson(state, {
    block,
    file: relative(repo, file),
    artifact: receipt.unit,
  });
  try {
    await replaceSource(file, content, content + block);
  } catch (error) {
    await rm(state, { force: true });
    throw error;
  }
  await audit(repo, 'enable', basename(project.dir), { unit: receipt.unit });
  return overlay;
}

export async function disable(project: Project) {
  const state = await activation(project);
  if (!state) throw new Error('This port has no registered switch');
  const file = await originalEntry(project);
  const repo = dirname(dirname(project.dir));
  if (relative(repo, file) !== state.file)
    throw new Error('Switch entry changed');
  const content = await readFile(file, 'utf8');
  if (
    !content.includes(state.block) ||
    content.indexOf(state.block) !== content.lastIndexOf(state.block)
  ) {
    throw new Error(
      'Switch block was modified or removed. Repair the block before disabling.',
    );
  }
  await replaceSource(file, content, content.replace(state.block, ''));
  await rm(paths(project).activation, { force: true });
  if (project.config.language === 'go')
    await rm(join(paths(project).directory, state.artifact, 'overlay.json'), {
      force: true,
    });
  await audit(repo, 'disable', basename(project.dir), { unit: state.artifact });
}

async function declaredTargets(
  file: string,
  language: 'python' | 'javascript' | 'go',
  artifacts: string,
) {
  if (language === 'go') {
    const scan = await scanGo([file], artifacts);
    return scan[0]?.functions.map((fn) => fn.name) ?? [];
  }
  if (language === 'python') {
    const scanner =
      'import ast,sys,json; print(json.dumps([n.name for n in ast.parse(open(sys.argv[1], encoding="utf-8").read()).body if isinstance(n,(ast.FunctionDef,ast.AsyncFunctionDef)) and not n.name.startswith("_")]))';
    const run = await execa(
      process.platform === 'win32' ? 'python' : 'python3',
      ['-c', scanner, file],
    );
    return z.array(targetSchema).parse(JSON.parse(run.stdout));
  }
  const content = await readFile(file, 'utf8');
  const source = ts.createSourceFile(
    file,
    content,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );
  const names = source.statements.flatMap((node) => {
    if (
      !ts.isFunctionDeclaration(node) ||
      !node.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword)
    )
      return [];
    if (node.modifiers.some((mod) => mod.kind === ts.SyntaxKind.DefaultKeyword))
      return ['default'];
    return node.name ? [node.name.text] : [];
  });
  if (/module\.exports\s*=/.test(content)) names.push('default');
  for (const match of content.matchAll(
    /\b(?:module\.)?exports\.([A-Za-z_][A-Za-z0-9_]*)\s*=/g,
  ))
    if (match[1]) names.push(match[1]);
  return z.array(targetSchema).parse([...new Set(names)]);
}

export async function scaffold(
  repoInput: string,
  unit: string,
  flags: { name?: string; targets?: string; domains?: string },
) {
  const repo = await realpath(repoInput);
  const original = await realpath(resolve(repo, unit));
  if (!inside(repo, original) || inside(join(repo, 'ts-port'), original))
    throw new Error('Unit must be source inside the repository');
  const extension = extname(original);
  const language =
    extension === '.py'
      ? 'python'
      : /\.[cm]?js$/.test(extension)
        ? 'javascript'
        : extension === '.go'
          ? 'go'
          : undefined;
  if (!language)
    throw new Error('Bridge requires a .py, .js, .mjs, or .cjs module');
  const name = flags.name ?? basename(original, extension);
  if (!/^[A-Za-z0-9_][\w.-]*$/.test(name))
    throw new Error('Invalid bridge name');
  const dir = join(repo, 'ts-port', name);
  const targets = flags.targets
    ? z.array(targetSchema).parse(flags.targets.split(','))
    : await declaredTargets(original, language, join(repo, 'ts-port'));
  if (!targets.length)
    throw new Error('No callable exports found. Specify --targets.');
  const domains = flags.domains
    ? z.record(z.unknown()).parse(await jsonFile(flags.domains))
    : {};
  if (Object.keys(domains).some((target) => !targets.includes(target)))
    throw new Error('Input domains contain an unknown target');
  await mkdir(dirname(dir), { recursive: true });
  await mkdir(dir);
  try {
    await mkdir(join(dir, 'src'));
    let sourceRoot = dirname(original);
    if (language === 'go') {
      for (;;) {
        if (
          await access(join(sourceRoot, 'go.mod')).then(
            () => true,
            () => false,
          )
        )
          break;
        if (sourceRoot === repo)
          throw new Error('No Go module containing this source file');
        sourceRoot = dirname(sourceRoot);
      }
    }
    await writeJson(join(dir, 'ts-anything.json'), {
      source: relative(dir, sourceRoot),
      language,
      module:
        language === 'go'
          ? relative(sourceRoot, dirname(original)).split(sep).join('/') || '.'
          : language === 'python'
            ? basename(original, extension)
            : basename(original),
      ...(language === 'go'
        ? { goFile: relative(sourceRoot, original).split(sep).join('/') }
        : {}),
      targets: Object.fromEntries(
        targets.map((target) => [target, domains[target] ?? null]),
      ),
    });
    await openProject(dir);
    await writeFile(
      join(dir, 'src', 'port.ts'),
      targets
        .map(
          (target, index) =>
            `function unported${index}(..._args: unknown[]): unknown { throw new Error('Not implemented: ${target}'); }\nexport { unported${index} as ${target} };\n`,
        )
        .join('\n'),
    );
    await writeJson(join(dir, 'tsconfig.json'), {
      compilerOptions: {
        target: 'ES2023',
        module: 'NodeNext',
        strict: true,
        skipLibCheck: true,
      },
      include: ['src/**/*.ts'],
    });
    await writeJson(join(dir, 'package.json'), {
      private: true,
      type: 'module',
    });
    await writeFile(
      join(dir, 'eslint.config.mjs'),
      `import parser from ${JSON.stringify(pathToFileURL(require.resolve('@typescript-eslint/parser')).href)};\nexport default [{ files: ['**/*.ts'], languageOptions: { parser }, rules: { 'no-debugger': 'error', 'no-unreachable': 'error' } }];\n`,
    );
    await writeFile(
      join(dir, 'vitest.config.mjs'),
      'export default { test: { globals: true } };\n',
    );
    await writeFile(
      join(dir, 'port.test.mjs'),
      `import * as port from './src/port.ts';\ntest("exports remain callable", () => { for (const name of ${JSON.stringify(targets)}) expect(typeof port[name]).toBe("function"); });\n`,
    );
    await access(join(dir, 'src', 'port.ts'));
    await audit(repo, 'bridge', name, {
      language,
      source: relative(repo, original),
    });
    return dir;
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}
