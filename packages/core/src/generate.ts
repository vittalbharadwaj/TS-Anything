import { z } from 'zod';
import { type Input } from './cases.js';
import { encode } from './graph.js';

export const domainSchema = z
  .discriminatedUnion('kind', [
    z
      .object({ kind: z.literal('pick'), values: z.array(z.unknown()).min(1) })
      .strict(),
    z
      .object({
        kind: z.literal('integer'),
        min: z.number().int().safe(),
        max: z.number().int().safe(),
      })
      .strict(),
    z
      .object({
        kind: z.literal('string'),
        alphabet: z.string().min(1),
        min: z.number().int().min(0).max(256),
        max: z.number().int().min(0).max(256),
      })
      .strict(),
  ])
  .superRefine((domain, context) => {
    if (
      domain.kind !== 'pick' &&
      (domain.max < domain.min || domain.max - domain.min >= 0x100000000)
    ) {
      context.addIssue({ code: 'custom', message: 'Invalid generator bounds' });
    }
  });

export type Domain = z.infer<typeof domainSchema>;

export function generateInputs(
  targets: Record<string, Domain[]>,
  count: number,
  seed: number,
): Input[] {
  let state = seed >>> 0;
  const random = (max: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 0x100000000) * max);
  };
  const sample = (domain: Domain): unknown => {
    if (domain.kind === 'pick')
      return domain.values[random(domain.values.length)];
    const length = domain.min + random(domain.max - domain.min + 1);
    if (domain.kind === 'integer') return length;
    const alphabet = Array.from(domain.alphabet);
    return Array.from({ length }, () => alphabet[random(alphabet.length)]).join(
      '',
    );
  };
  return Object.keys(targets)
    .sort()
    .flatMap((target) => {
      const domains = targets[target] ?? [];
      return Array.from({ length: count }, () => ({
        target,
        args: encode(domains.map(sample)),
      }));
    });
}
