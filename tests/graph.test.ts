import { readFile } from 'node:fs/promises';
import { describe, expect, test } from 'vitest';
import {
  canonicalJson,
  decode,
  encode,
  graphSchema,
} from '../packages/core/src/index.js';

describe('wire values', () => {
  test('preserves special numbers, null, undefined, dates, bytes, collections and aliases', () => {
    const clock = new Date('2001-02-03T04:05:06.789Z');
    const bytes = Buffer.from([0, 32, 255]);
    const set = new Set<unknown>(['second', 'first']);
    const map = new Map<unknown, unknown>([
      [clock, bytes],
      ['set', set],
    ]);
    const input: unknown[] = [
      undefined,
      null,
      NaN,
      -0,
      Infinity,
      -Infinity,
      9876543219876543210n,
      map,
      set,
      bytes,
      clock,
    ];
    input.push(input);
    const encoded = encode(input);
    const result = decode(graphSchema.parse(encoded)) as typeof input;
    expect(result).toEqual(input);
    expect(result[11]).toBe(result);
    expect((result[7] as Map<unknown, unknown>).get(result[10])).toBe(
      result[9],
    );
    expect((result[7] as Map<unknown, unknown>).get('set')).toBe(result[8]);
    expect([...(result[8] as Set<string>)]).toEqual(['second', 'first']);
    expect(Object.is(result[3], -0)).toBe(true);
  });

  test('preserves property order and handles prototype-shaped keys safely', () => {
    const input = { z: 1, ['__proto__']: { value: 'literal' }, a: 2 };
    const result = decode(encode(input)) as typeof input;
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
    expect(Object.keys(result)).toEqual(['z', '__proto__', 'a']);
    expect(result['__proto__']).toEqual({ value: 'literal' });
  });

  test('matches the language-agnostic graph golden file', async () => {
    const shared = { n: -0 };
    const graph = encode([shared, shared, undefined, null]);
    const golden = await readFile(
      new URL('fixtures/graph.json', import.meta.url),
      'utf8',
    );
    expect(canonicalJson(graph) + '\n').toBe(golden);
  });

  test('rejects malformed wire shapes, numbers, references and duplicate keys', () => {
    const malformed = [
      { root: -0, nodes: [] },
      { root: { t: 'bigint', v: '01' }, nodes: [] },
      { root: { t: 'ref', id: 1 }, nodes: [{ t: 'array', v: [] }] },
      { root: null, nodes: [{ t: 'array', v: [{ t: 'ref', id: 3 }] }] },
      {
        root: null,
        nodes: [
          {
            t: 'object',
            v: [
              ['a', 0],
              ['a', 1],
            ],
          },
        ],
      },
      { root: null, nodes: [{ t: 'map', v: [[{ t: 'ref', id: 2 }, 0]] }] },
      { root: null, nodes: [{ t: 'set', v: [{ t: 'ref', id: 3 }] }] },
      { root: null, nodes: [{ t: 'date', v: 'invalid' }] },
      { root: null, nodes: [{ t: 'date', v: '2020-01-01' }] },
      { root: null, nodes: [{ t: 'bytes', v: 'z' }] },
    ];
    expect(
      malformed.every((value) => !graphSchema.safeParse(value).success),
    ).toBe(true);
  });

  test('rejects values whose meaning would be lost', () => {
    class Example {}
    const sparse: number[] = [];
    sparse[2] = 1;
    const accessor = Object.defineProperty([1], '0', { get: () => 1 });
    for (const value of [
      () => 1,
      Symbol(),
      new Example(),
      sparse,
      accessor,
      { [Symbol()]: true },
      {
        get x() {
          return 1;
        },
      },
      new Date(NaN),
    ]) {
      expect(() => encode(value)).toThrow();
    }
  });

  test('normalizes schema keys without sorting array entries', () => {
    expect(canonicalJson([{ z: true, a: [2, 1], middle: null }])).toBe(
      '[{"a":[2,1],"middle":null,"z":true}]',
    );
  });
});
