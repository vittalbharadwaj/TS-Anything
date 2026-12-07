import { expect, test } from 'vitest';
import {
  caseFileSchema,
  compare,
  decode,
  describeMismatch,
  domainSchema,
  encode,
  generateInputs,
  makeCase,
  sha256,
  type Case,
  type Outcome,
  type Domain,
} from '../packages/core/src/index.js';

const success: Outcome = {
  result: { kind: 'return', value: encode({ key: 'value' }) },
  stdout: '',
  stderr: '',
};
const input = { target: 'execute', args: encode(['argument']) };
const entry = makeCase({ input, outcome: success }, 'generated', 0);
const file = {
  version: 1,
  recorder: 'python@1',
  configuration: sha256('config'),
  source: sha256('source'),
  capture: { seed: 42, pinClock: false, sandbox: false, messages: false },
  cases: [entry],
};

test('validates revisions, target arguments, duplicate IDs and message settings', () => {
  expect(caseFileSchema.parse(file)).toEqual(file);
  expect(caseFileSchema.safeParse({ ...file, version: 3 }).success).toBe(false);
  expect(
    caseFileSchema.safeParse({ ...file, cases: [entry, entry] }).success,
  ).toBe(false);
  expect(
    caseFileSchema.safeParse({
      ...file,
      cases: [{ ...entry, input: { ...input, args: encode(1) } }],
    }).success,
  ).toBe(false);
  const error: Case = {
    ...entry,
    outcome: {
      ...success,
      result: { kind: 'throw', type: 'ValueError', message: 'example' },
    },
  };
  expect(caseFileSchema.safeParse({ ...file, cases: [error] }).success).toBe(
    false,
  );
  expect(
    caseFileSchema.safeParse({
      ...file,
      capture: { ...file.capture, messages: true },
      cases: [error],
    }).success,
  ).toBe(true);
});

test('constructs stable IDs that distinguish repeated observations', () => {
  expect(entry.id).toMatch(/^0001-[a-f0-9]{12}$/);
  expect(makeCase({ input, outcome: success }, 'given', 0).id).toBe(entry.id);
  expect(makeCase({ input, outcome: success }, 'given', 1).id).not.toBe(
    entry.id,
  );
});

test('generates bounded and reproducible inputs in stable target order', () => {
  const domains: Record<string, Domain[]> = {
    z: [{ kind: 'pick', values: [true, false] }],
    a: [
      { kind: 'string', alphabet: 'a𐐨', min: 2, max: 3 },
      { kind: 'integer', min: 3, max: 6 },
    ],
  };
  const inputs = generateInputs(domains, 12, 42);
  expect(inputs).toEqual(generateInputs(domains, 12, 42));
  expect(inputs).not.toEqual(generateInputs(domains, 12, 45));
  expect(inputs.map((item) => item.target)).toEqual([
    ...Array<string>(12).fill('a'),
    ...Array<string>(12).fill('z'),
  ]);
  for (const { args } of inputs.slice(0, 12)) {
    const [text, value] = decode(args) as [string, number];
    expect(text).toMatch(/^[a𐐨]{2,3}$/u);
    expect(value).toBeGreaterThanOrEqual(3);
    expect(value).toBeLessThanOrEqual(6);
  }
  expect(
    domainSchema.safeParse({ kind: 'integer', min: 6, max: 2 }).success,
  ).toBe(false);
  expect(
    domainSchema.safeParse({ kind: 'integer', min: 0, max: 0xffffffff + 1 })
      .success,
  ).toBe(false);
  expect(domainSchema.safeParse({ kind: 'pick', values: [true] }).success).toBe(
    true,
  );
  expect(
    domainSchema.safeParse({ kind: 'string', alphabet: 'abc', min: 1, max: 2 })
      .success,
  ).toBe(true);
});

test('reports a minimal mismatch for each failing case', () => {
  const outcomes = [
    success,
    { ...success, stdout: Buffer.from('unexpected\n').toString('base64') },
    { ...success, stderr: '/w==' },
    {
      ...success,
      result: {
        kind: 'return' as const,
        value: encode({ key: 'x'.repeat(250) }),
      },
    },
    { ...success, result: { kind: 'return' as const, value: encode({}) } },
  ];
  const diff = compare(Array<Case>(5).fill(entry), outcomes);
  expect(diff.matched).toBe(1);
  expect(diff.mismatches.map((item) => item.path)).toEqual([
    '/stdout',
    '/stderr',
    '/result/value/nodes/0/v/0/1',
    '/result/value/nodes/0/v/0',
  ]);
  expect(diff.mismatches.map(describeMismatch).join('\n')).toMatch(
    /got "unexpected\\n"[\s\S]*base64:\/w==[\s\S]*\.\.\.[\s\S]*got <missing>/,
  );
  expect(() => compare([entry], [])).toThrow('returned 0 outcomes');
});
