import { type Case, type Outcome } from './cases.js';
import { canonicalJson } from './graph.js';

type Delta = { path: string; expected: unknown; actual: unknown };
export type Mismatch = Delta & { id: string; target: string };
export type Diff = { total: number; matched: number; mismatches: Mismatch[] };

function firstChange(
  expected: unknown,
  actual: unknown,
  path: string,
): Delta | undefined {
  if (Object.is(expected, actual)) return;
  if (
    expected &&
    actual &&
    typeof expected === 'object' &&
    typeof actual === 'object' &&
    Array.isArray(expected) === Array.isArray(actual)
  ) {
    const oldFields = Object.fromEntries(Object.entries(expected));
    const newFields = Object.fromEntries(Object.entries(actual));
    const keys = [
      ...new Set([...Object.keys(oldFields), ...Object.keys(newFields)]),
    ].sort();
    for (const key of keys) {
      const delta = firstChange(
        Object.hasOwn(oldFields, key) ? oldFields[key] : undefined,
        Object.hasOwn(newFields, key) ? newFields[key] : undefined,
        `${path}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`,
      );
      if (delta) return delta;
    }
    return;
  }
  return { path, expected, actual };
}

export function compare(cases: Case[], outcomes: Outcome[]): Diff {
  if (cases.length !== outcomes.length) {
    throw new Error(
      `Replay returned ${outcomes.length} outcomes for ${cases.length} cases`,
    );
  }
  const mismatches = cases.flatMap((entry, index) => {
    const delta = firstChange(entry.outcome, outcomes[index], '');
    return delta
      ? [{ id: entry.id, target: entry.input.target, ...delta }]
      : [];
  });
  return {
    total: cases.length,
    matched: cases.length - mismatches.length,
    mismatches,
  };
}

export function describeMismatch(mismatch: Mismatch): string {
  function display(value: unknown): string {
    if (value === undefined) return '<missing>';
    if (
      (mismatch.path === '/stdout' || mismatch.path === '/stderr') &&
      typeof value === 'string'
    ) {
      const bytes = Buffer.from(value, 'base64');
      const text = bytes.toString('utf8');
      value = Buffer.from(text).equals(bytes) ? text : `base64:${value}`;
    }
    const formatted = canonicalJson(value);
    return formatted.length > 200 ? `${formatted.slice(0, 197)}...` : formatted;
  }
  return `${mismatch.id} ${mismatch.target} ${mismatch.path}: expected ${display(mismatch.expected)}, got ${display(mismatch.actual)}`;
}
