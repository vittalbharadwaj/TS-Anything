import { createHash } from 'node:crypto';
import { z } from 'zod';
import { canonicalJson, decode, graphSchema } from './graph.js';

export const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const targetSchema = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/);
export const argsSchema = graphSchema.refine(
  (graph) => Array.isArray(decode(graph)),
  'Arguments must encode an array',
);

export const inputSchema = z
  .object({
    target: targetSchema,
    args: argsSchema,
  })
  .strict();

const bytes = z
  .string()
  .refine((value) => Buffer.from(value, 'base64').toString('base64') === value);
export const outcomeSchema = z
  .object({
    result: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('return'), value: graphSchema }).strict(),
      z
        .object({
          kind: z.literal('throw'),
          type: z.string().min(1),
          message: z.string().optional(),
        })
        .strict(),
    ]),
    stdout: bytes,
    stderr: bytes,
  })
  .strict();

export const caseSchema = z
  .object({
    id: z.string().regex(/^[0-9]+-[a-f0-9]{12}$/),
    input: inputSchema,
    origin: z.enum(['generated', 'given', 'tests']),
    outcome: outcomeSchema,
  })
  .strict();

export const optionsSchema = z
  .object({
    seed: z.number().int().min(0).max(0xffffffff),
    pinClock: z.boolean(),
    messages: z.boolean(),
    sandbox: z.boolean(),
  })
  .strict();

export const caseFileSchema = z
  .object({
    version: z.literal(1),
    recorder: z.string().regex(/^[a-z][a-z0-9-]*@[1-9][0-9]*$/),
    source: digestSchema,
    configuration: digestSchema,
    capture: optionsSchema,
    cases: z
      .array(caseSchema)
      .min(1)
      .superRefine((cases, context) => {
        const ids = new Set<string>();
        for (const entry of cases) {
          if (ids.has(entry.id))
            context.addIssue({
              code: 'custom',
              message: `Duplicate case ID ${entry.id}`,
            });
          ids.add(entry.id);
        }
      }),
  })
  .strict()
  .superRefine((file, context) => {
    if (
      file.cases.some(
        (entry) =>
          entry.outcome.result.kind === 'throw' &&
          (entry.outcome.result.message !== undefined) !==
            file.capture.messages,
      )
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Thrown error messages disagree with the capture settings',
      });
    }
  });

export type Input = z.infer<typeof inputSchema>;
export type Outcome = z.infer<typeof outcomeSchema>;
export type Case = z.infer<typeof caseSchema>;
export type CaseFile = z.infer<typeof caseFileSchema>;
export type CaptureOptions = z.infer<typeof optionsSchema>;
export type Observation = { input: Input; outcome: Outcome };
export type RecorderRequest = {
  module: string;
  targets: string[];
  inputs: Input[];
  capture: CaptureOptions;
  tests?: string[];
};

export interface Recorder {
  record(request: RecorderRequest): Promise<Observation[]>;
}

export function sha256(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}

export function makeCase(
  observation: Observation,
  origin: Case['origin'],
  index: number,
): Case {
  const id = `${String(index + 1).padStart(4, '0')}-${sha256(canonicalJson(observation.input)).slice(0, 12)}`;
  return { id, ...observation, origin };
}
