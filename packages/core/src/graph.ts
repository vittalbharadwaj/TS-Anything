import { z } from 'zod';

const atom = z.union([
  z.null(),
  z.boolean(),
  z.string(),
  z
    .number()
    .finite()
    .refine((value) => !Object.is(value, -0)),
  z
    .object({
      t: z.literal('special'),
      v: z.enum(['undefined', 'NaN', 'Infinity', '-Infinity', '-0']),
    })
    .strict(),
  z
    .object({
      t: z.literal('bigint'),
      v: z.string().regex(/^(?:0|-?[1-9][0-9]*)$/),
    })
    .strict(),
  z
    .object({ t: z.literal('ref'), id: z.number().int().nonnegative() })
    .strict(),
]);

type Atom = z.infer<typeof atom>;
const node = z.discriminatedUnion('t', [
  z.object({ t: z.literal('array'), v: z.array(atom) }).strict(),
  z
    .object({ t: z.literal('object'), v: z.array(z.tuple([z.string(), atom])) })
    .strict(),
  z.object({ t: z.literal('map'), v: z.array(z.tuple([atom, atom])) }).strict(),
  z.object({ t: z.literal('set'), v: z.array(atom) }).strict(),
  z
    .object({
      t: z.literal('date'),
      v: z.string().refine((value) => {
        const date = new Date(value);
        return Number.isFinite(date.getTime()) && date.toISOString() === value;
      }),
    })
    .strict(),
  z
    .object({
      t: z.literal('bytes'),
      v: z
        .string()
        .refine(
          (value) => Buffer.from(value, 'base64').toString('base64') === value,
        ),
    })
    .strict(),
]);

type Node = z.infer<typeof node>;
export const graphSchema = z
  .object({ root: atom, nodes: z.array(node) })
  .strict()
  .superRefine((graph, context) => {
    const ref = (value: Atom) => {
      if (
        typeof value === 'object' &&
        value?.t === 'ref' &&
        value.id >= graph.nodes.length
      ) {
        context.addIssue({
          code: 'custom',
          message: `Dangling reference ${value.id}`,
        });
      }
    };
    ref(graph.root);
    for (const entry of graph.nodes) {
      if (entry.t === 'array' || entry.t === 'set') entry.v.forEach(ref);
      if (entry.t === 'object') {
        const keys = new Set<string>();
        for (const [key, value] of entry.v) {
          if (keys.has(key))
            context.addIssue({
              code: 'custom',
              message: `Duplicate property ${key}`,
            });
          keys.add(key);
          ref(value);
        }
      }
      if (entry.t === 'map')
        entry.v.forEach(([key, value]) => {
          ref(key);
          ref(value);
        });
    }
  });

export type Graph = z.infer<typeof graphSchema>;

export function encode(value: unknown): Graph {
  const nodes: Node[] = [];
  const seen = new Map<object, number>();
  function visit(value: unknown): Atom {
    if (value === undefined) return { t: 'special', v: 'undefined' };
    if (
      value === null ||
      typeof value === 'string' ||
      typeof value === 'boolean'
    )
      return value;
    if (typeof value === 'bigint') return { t: 'bigint', v: value.toString() };
    if (typeof value === 'number') {
      if (Object.is(value, -0)) return { t: 'special', v: '-0' };
      if (Number.isNaN(value)) return { t: 'special', v: 'NaN' };
      if (value === Infinity) return { t: 'special', v: 'Infinity' };
      if (value === -Infinity) return { t: 'special', v: '-Infinity' };
      return value;
    }
    if (typeof value !== 'object')
      throw new Error(`Unsupported value type: ${typeof value}`);
    const previous = seen.get(value);
    if (previous !== undefined) return { t: 'ref', id: previous };
    const id = nodes.length;
    seen.set(value, id);
    nodes.push({ t: 'array', v: [] });
    if (Array.isArray(value)) {
      if (
        Reflect.ownKeys(value).length !== value.length + 1 ||
        Object.keys(value).length !== value.length
      ) {
        throw new Error(
          'Sparse arrays and arrays with custom properties are unsupported',
        );
      }
      nodes[id] = {
        t: 'array',
        v: Array.from({ length: value.length }, (_, index) => {
          const descriptor = Object.getOwnPropertyDescriptor(
            value,
            String(index),
          );
          if (!descriptor || !('value' in descriptor))
            throw new Error('Array accessors are unsupported');
          return visit(descriptor.value);
        }),
      };
    } else if (Buffer.isBuffer(value)) {
      nodes[id] = { t: 'bytes', v: value.toString('base64') };
    } else if (value instanceof Date) {
      nodes[id] = { t: 'date', v: value.toISOString() };
    } else if (value instanceof Map) {
      nodes[id] = {
        t: 'map',
        v: Array.from(value, ([key, item]) => [visit(key), visit(item)]),
      };
    } else if (value instanceof Set) {
      nodes[id] = { t: 'set', v: Array.from(value, visit) };
    } else {
      const prototype: unknown = Object.getPrototypeOf(value);
      if (prototype !== Object.prototype && prototype !== null)
        throw new Error('Unsupported object prototype');
      nodes[id] = {
        t: 'object',
        v: Reflect.ownKeys(value).map((key) => {
          const descriptor = Object.getOwnPropertyDescriptor(value, key);
          if (
            typeof key !== 'string' ||
            !descriptor?.enumerable ||
            !('value' in descriptor)
          ) {
            throw new Error(
              'Symbol keys, non-enumerable properties, and accessors are unsupported',
            );
          }
          return [key, visit(descriptor.value)];
        }),
      };
    }
    return { t: 'ref', id };
  }
  return { root: visit(value), nodes };
}

type Container =
  | unknown[]
  | Record<string, unknown>
  | Map<unknown, unknown>
  | Set<unknown>
  | Date
  | Buffer;
const specials = { undefined, NaN, Infinity, '-Infinity': -Infinity, '-0': -0 };

export function decode(graph: Graph): unknown {
  const values: Container[] = graph.nodes.map((entry) => {
    switch (entry.t) {
      case 'array':
        return [];
      case 'object':
        return {};
      case 'map':
        return new Map();
      case 'set':
        return new Set();
      case 'date':
        return new Date(entry.v);
      case 'bytes':
        return Buffer.from(entry.v, 'base64');
    }
  });
  const visit = (value: Atom): unknown => {
    if (typeof value !== 'object' || value === null) return value;
    if (value.t === 'ref') return values[value.id];
    if (value.t === 'bigint') return BigInt(value.v);
    return specials[value.v];
  };
  graph.nodes.forEach((entry, index) => {
    const target = values[index];
    if (entry.t === 'array' && Array.isArray(target)) {
      for (const value of entry.v) target.push(visit(value));
    } else if (entry.t === 'object' && target) {
      for (const [key, value] of entry.v) {
        Object.defineProperty(target, key, {
          value: visit(value),
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
    } else if (entry.t === 'map' && target instanceof Map) {
      for (const [key, value] of entry.v) target.set(visit(key), visit(value));
    } else if (entry.t === 'set' && target instanceof Set) {
      for (const value of entry.v) target.add(visit(value));
    }
  });
  return visit(graph.root);
}

export function canonicalJson(value: unknown): string {
  function sort(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(sort);
    if (typeof value !== 'object' || value === null) return value;
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => [key, sort(item)]),
    );
  }
  return JSON.stringify(sort(value));
}
