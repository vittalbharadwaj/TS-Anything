#!/usr/bin/env node
import { basename } from 'node:path';
import { Command } from 'commander';
import { describeMismatch, optionsSchema } from '../../core/src/index.js';
import { gate } from './gate.js';
import { currentCases, openProject, packageDirectory } from './project.js';
import { record } from './record.js';
import { replay } from './replay.js';
import { selftest } from './selftest.js';

const program = new Command()
  .name('ts-anything')
  .version('0.1.0')
  .description('Record Python behavior and verify a TypeScript port');

program
  .command('record <pkg> [test-command...]')
  .description('Capture outcomes from the original Python exports')
  .option('--inputs <path>', 'JSON array of arguments and export names')
  .option(
    '--from-tests',
    'instrument exports while running a Python test command after --',
  )
  .option(
    '--pin-clock',
    'pin date and pseudorandom generation on both runtimes',
  )
  .option('--sandbox', 'require OS isolation for the Python recorder')
  .option('--messages', 'compare thrown error messages in addition to types')
  .option('--seed <integer>', 'unsigned 32-bit generator seed', '42')
  .action(
    async (
      pkg: string,
      command: string[],
      flags: Record<string, string | boolean | undefined>,
    ) => {
      const project = await openProject(await packageDirectory(pkg));
      let tests: string[] | undefined;
      if (flags.fromTests) {
        const [first, ...rest] = command;
        tests =
          first &&
          /^(?:python(?:3(?:\.\d+)?)?)(?:\.exe)?$/i.test(basename(first))
            ? rest
            : command;
        if (
          !tests.length ||
          (tests[0] === '-m' ? !tests[1] : !tests[0]?.endsWith('.py'))
        ) {
          throw new Error(
            'Use --from-tests -- python -m unittest ... or --from-tests -- python tests.py',
          );
        }
      } else if (command.length) {
        throw new Error('A test command requires --from-tests');
      }
      if (typeof flags.seed !== 'string' || !/^\d+$/.test(flags.seed))
        throw new Error('--seed requires an unsigned integer');
      const capture = optionsSchema.parse({
        seed: Number(flags.seed),
        sandbox: Boolean(flags.sandbox),
        messages: Boolean(flags.messages),
        pinClock: Boolean(flags.pinClock),
      });
      const result = await record(
        project,
        capture,
        typeof flags.inputs === 'string' ? flags.inputs : undefined,
        tests,
      );
      const counts = result.cases.reduce(
        (total, entry) => ({
          ...total,
          [entry.origin]: total[entry.origin] + 1,
        }),
        {
          generated: 0,
          given: 0,
          tests: 0,
        },
      );
      console.log(
        `Recorded ${result.cases.length} cases (${counts.generated} generated, ${counts.given} given, ${counts.tests} from tests)`,
      );
    },
  );

program
  .command('diff <pkg>')
  .description('Replay recorded cases against the TypeScript port')
  .action(async (pkg: string) => {
    const project = await openProject(await packageDirectory(pkg));
    const file = await currentCases(project);
    const diff = await replay(project, file.cases, file.capture);
    console.log(`${diff.matched}/${diff.total} recorded cases matched`);
    for (const mismatch of diff.mismatches.slice(0, 12))
      console.error(describeMismatch(mismatch));
    if (diff.mismatches.length > 12)
      console.error(`… and ${diff.mismatches.length - 12} more mismatches`);
    if (diff.mismatches.length) process.exitCode = 1;
  });

program
  .command('gate <pkg>')
  .description('Require replay and all quality checks to pass')
  .action(async (pkg: string) => {
    await gate(await packageDirectory(pkg), console.log);
  });

program
  .command('selftest')
  .description('Check that deliberately incorrect ports are rejected')
  .action(async () => {
    await selftest(console.log);
  });

program.parseAsync().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
