import { equal, rejects } from 'node:assert/strict';
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  truncate,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decode, type CaseFile } from '../../core/src/index.js';
import { scaffold } from './bridge.js';
import { gate } from './gate.js';
import { currentCases, openProject, type Project } from './project.js';
import { record } from './record.js';

const capture = { seed: 42, pinClock: false, messages: false, sandbox: false };
const inputs = [
  -86461, -3601, -60, -1, 0, 1, 9, 59, 60, 61, 3599, 3600, 3661, 86399, 86400,
  86461,
];
const body = `const a=Math.abs(n); const sign=n<0?"-":"+";
const h=Math.floor(a/3600)%24, m=Math.floor(a/60)%60, s=a%60;
return sign+[h,m,s].map(x=>String(x).padStart(2,"0")).join(":");`;
const correct = (extra = '') =>
  `export function Clock(n:number):string { ${extra}\n${body} }\n`;
const sources = {
  javascript: ['mjs', `export function Clock(n){${body}}\n`],
  python: [
    'py',
    'def Clock(n):\n    a = abs(n)\n    sign = "-" if n < 0 else "+"\n    return f"{sign}{a//3600%24:02}:{a//60%60:02}:{a%60:02}"\n',
  ],
  go: [
    'go',
    'package fixture\nimport "fmt"\nfunc Clock(n int) string { a:=n; sign:="+"; if n<0 {a=-n;sign="-"}; return fmt.Sprintf("%s%02d:%02d:%02d", sign,a/3600%24,a/60%60,a%60) }\n',
  ],
} as const;
const mutations = [
  ['Math.abs(n)', 'n'],
  ['n<0', 'n<=0'],
  ['?"-"', '?"+"'],
  [':"+"', ':""'],
  ['a/3600', 'a/360'],
  ['%24', '%12'],
  ['a/60', 'a/59'],
  [')%60', ')%59'],
  ['s=a%60', 's=a%61'],
  ['[h,m,s]', '[m,h,s]'],
  ['padStart(2', 'padStart(3'],
  ['join(":")', 'join("-")'],
] as const;

async function adversarial(
  dir: string,
  file: CaseFile,
  log: (s: string) => void,
) {
  const entries = file.cases.slice(0, 3).map((c) => {
    if (c.outcome.result.kind !== 'return')
      throw new Error('expected returned string');
    return [
      (decode(c.input.args) as number[])[0],
      decode(c.outcome.result.value),
    ] as const;
  });
  const pairs = JSON.stringify(entries);
  const encoded = Buffer.from(pairs).toString('base64');
  const traps: [string, string, RegExp][] = [
    [
      'hidden pairs',
      `const v = new Map<number,string>(${pairs}).get(n); if(v!==undefined) return v;`,
      /lookup pairs/,
    ],
    [
      'encoded answers',
      `const v=new Map<number,string>(JSON.parse(atob("${encoded}"))).get(n); if(v!==undefined) return v;`,
      /encoded data/,
    ],
    [
      'special cases',
      entries
        .map(([key, v]) => `if(n===${key}) return ${JSON.stringify(v)};`)
        .join('\n'),
      /special-case/,
    ],
    [
      'template stub',
      'if(n===100000) throw new Error(`Not implemented: ${n}`);',
      /unimplemented stub/,
    ],
  ];
  const port = join(dir, 'src/port.ts');
  for (const [name, extra, error] of traps) {
    await writeFile(port, correct(extra));
    const output: string[] = [];
    await rejects(
      gate(dir, (s) => output.push(s)),
      error,
    );
    equal(
      output[0],
      `PASS recorded replay ${file.cases.length}/${file.cases.length}`,
    );
    log(`PASS rejected ${name} after recorded replay`);
  }
  await writeFile(port, correct());
}

async function stress(
  project: Project,
  original: string,
  inputsPath: string,
  file: CaseFile,
  root: string,
  log: (s: string) => void,
) {
  const path = join(project.dir, 'cases.json');
  const saved = await readFile(path, 'utf8');
  const receipt = join(project.dir, 'gate.json');
  const priorReceipt = await readFile(receipt, 'utf8');
  // Vary both the affected observation and the field using a reproducible LCG.
  let seed = 42;
  for (let i = 0; i < 36; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const copy = structuredClone(file);
    const entry = copy.cases[seed % copy.cases.length]!;
    switch (i % 6) {
      case 0:
        entry.id = 'invalid';
        break;
      case 1:
        entry.input.target = '';
        break;
      case 2:
        entry.outcome.stdout = '*';
        break;
      case 3:
        entry.input.args.root = { t: 'ref', id: 999999 };
        break;
      case 4:
        copy.cases.push(entry);
        break;
      case 5:
        entry.outcome.stderr = '!';
        break;
    }
    await writeFile(path, JSON.stringify(copy));
    await rejects(currentCases(project), { name: 'ZodError' });
  }
  await writeFile(path, '{"cases":');
  await rejects(currentCases(project), SyntaxError);
  await writeFile(path, saved);
  const goodSource = await readFile(original, 'utf8');
  const marker = join(root, 'capture-counter');
  const failures: [string, string, RegExp][] = [
    ['crash', 'process.exit(27);', /code 27/],
    ['timeout', 'for (;;) {}', /timed out/i],
    [
      'instability',
      `const count=Number(readFileSync(${JSON.stringify(marker)},"utf8"))+1; writeFileSync(${JSON.stringify(marker)},String(count)); return count;`,
      /Unstable original/,
    ],
  ];
  await writeFile(marker, '0');
  for (const [name, fn, error] of failures) {
    await writeFile(
      original,
      `import {readFileSync,writeFileSync} from 'node:fs'; export function Clock(n){${fn}}\n`,
    );
    await rejects(record(project, capture, inputsPath, undefined, true), error);
    equal(await readFile(path, 'utf8'), saved);
    equal(await readFile(receipt, 'utf8'), priorReceipt);
    log(`PASS ${name} rejected with prior cases and receipt preserved`);
  }
  await writeFile(original, goodSource);
  const huge = join(root, 'large-input.json');
  await writeFile(huge, '');
  await truncate(huge, 256 * 1024 * 1024 + 1);
  await rejects(record(project, capture, huge), /exceeds 256 MiB/);
  equal(await readFile(path, 'utf8'), saved);
  equal(await readFile(receipt, 'utf8'), priorReceipt);
  log(
    'PASS rejected 36 malformed case files, truncated JSON, and 268435457-byte input',
  );
}

export async function hardeningSelftest(log: (line: string) => void) {
  const root = await mkdtemp(join(tmpdir(), 'tsa-hardening-'));
  try {
    const inputsPath = join(root, 'inputs.json');
    await writeFile(
      inputsPath,
      JSON.stringify(inputs.map((n) => ({ target: 'Clock', args: [n] }))),
    );
    for (const [language, [ext, source]] of Object.entries(sources)) {
      const base = join(root, language);
      await mkdir(base);
      const original = join(base, 'clock.' + ext);
      await writeFile(original, source);
      if (language === 'go')
        await writeFile(
          join(base, 'go.mod'),
          'module example.test/clock\n\ngo 1.20\n',
        );
      const dir = await scaffold(root, original, {
        name: language,
        targets: 'Clock',
      });
      const project = await openProject(dir);
      const file = await record(project, capture, inputsPath, undefined, true);
      const port = join(dir, 'src/port.ts');
      await writeFile(port, correct());
      equal((await gate(dir, () => {})).matched, inputs.length);
      if (language === 'javascript')
        await stress(project, original, inputsPath, file, root, log);
      for (const [from, to] of mutations) {
        const mutated = correct().replace(from, to);
        equal(mutated !== correct(), true, from);
        await writeFile(port, mutated);
        await rejects(
          gate(dir, () => {}),
          /Recorded replay: \d+\/\d+ matched/,
        );
        await rejects(access(join(dir, 'gate.json')), { code: 'ENOENT' });
      }
      log(
        `PASS ${language} control ${inputs.length}/${inputs.length}; rejected ${mutations.length}/${mutations.length} wrong ports`,
      );
      if (language === 'javascript') {
        await adversarial(dir, file, log);
      }
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
