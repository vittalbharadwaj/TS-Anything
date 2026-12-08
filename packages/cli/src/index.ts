#!/usr/bin/env node
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command } from 'commander';
import { describeMismatch, optionsSchema } from '../../core/src/index.js';
import {
  appReplayLine,
  commitLift,
  currentAppReplay,
  defaultAppHandler,
  recordApp,
  replayApp,
  scaffoldApp,
  serveApp,
  wireApp,
} from './app.js';
import { openApp, runOptions } from './app-model.js';
import { appObligations, decide, obligations } from './obligations.js';
import { analyze, profile } from './analysis.js';
import { doctor, setup } from './setup.js';
import { go, rules } from './workflow.js';
import { audit, auditLog } from './audit.js';
import { disable, enable, scaffold } from './bridge.js';
import {
  bench,
  formatBench,
  fuzz,
  migrationMap,
  report,
} from './operations.js';
import { gate, quality } from './gate.js';
import { currentCases, openProject, packageDirectory } from './project.js';
import { record } from './record.js';
import { replay } from './replay.js';
import { hardeningSelftest } from './hardening-selftest.js';
import { phase5Selftest } from './phase5-selftest.js';
import { phase4Selftest } from './phase4-selftest.js';
import { phase3Selftest } from './phase3-selftest.js';
import { phase2Selftest } from './phase2-selftest.js';
import { checkSource } from './source-checks.js';
import { selftest } from './selftest.js';

const program = new Command()
  .name('ts-anything')
  .version('0.1.0')
  .description('Record source behavior and verify a TypeScript port');

program
  .command('record <pkg> [test-command...]')
  .description('Capture outcomes from the original exports')
  .option('--inputs <path>', 'JSON array of arguments and export names')
  .option(
    '--from-tests',
    'instrument exports while running a source test command after --',
  )
  .option(
    '--pin-clock',
    'pin date and pseudorandom generation on both runtimes',
  )
  .option('--check-stability', 'require a second identical original capture')
  .option('--sandbox', 'require OS isolation for source recording')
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
        const python = project.config.language === 'python';
        const go = project.config.language === 'go';
        const runtime = python
          ? /^python(?:3(?:\.\d+)?)?(?:\.exe)?$/i
          : go
            ? /^go(?:\.exe)?$/i
            : /^node(?:\.exe)?$/i;
        tests = first && runtime.test(basename(first)) ? rest : command;
        if (
          !tests[0] ||
          (python
            ? tests[0] === '-m'
              ? !tests[1]
              : !tests[0].endsWith('.py')
            : go
              ? tests[0] !== 'test'
              : !/\.[cm]?js$/.test(tests[0]))
        ) {
          throw new Error(
            python
              ? 'Use --from-tests -- python -m unittest ... or --from-tests -- python tests.py'
              : go
                ? 'Use --from-tests -- go test [package]'
                : 'Use --from-tests -- node tests.js',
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
        Boolean(flags.checkStability),
      );
      await audit(
        dirname(dirname(project.dir)),
        'record',
        basename(project.dir),
        { cases: result.cases.length },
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
    const dir = await packageDirectory(pkg);
    try {
      const result = await gate(dir, console.log);
      await audit(dirname(dirname(dir)), 'gate', basename(dir), {
        passed: true,
        matched: result.matched,
        fresh: result.freshMatched,
      });
    } catch (error) {
      await audit(dirname(dirname(dir)), 'gate', basename(dir), {
        passed: false,
      });
      throw error;
    }
  });

program
  .command('selftest')
  .description('Check that deliberately incorrect ports are rejected')
  .option('--phase <phase>', 'run only one phase during development')
  .action(async (options: { phase?: string }) => {
    if (
      options.phase &&
      !['1', '2', '3', '4', '5', 'B'].includes(options.phase)
    )
      throw new Error('Choose selftest phase 1, 2, 3, 4, 5, or B');
    if (!options.phase || options.phase === '1') await selftest(console.log);
    if (!options.phase || options.phase === '2')
      await phase2Selftest(console.log);
    if (!options.phase || options.phase === '3')
      await phase3Selftest(console.log);
    if (!options.phase || options.phase === '4')
      await phase4Selftest(console.log);
    if (!options.phase || options.phase === '5')
      await phase5Selftest(console.log);
    if (!options.phase || options.phase === 'B')
      await hardeningSelftest(console.log);
  });

const unit = async (pkg: string) => openProject(await packageDirectory(pkg));
const integer = (text: string, min: number, max: number) => {
  const parsed = Number(text);
  if (
    !/^\d+$/.test(text) ||
    !Number.isSafeInteger(parsed) ||
    parsed < min ||
    parsed > max
  ) {
    throw new Error(`Expected an integer between ${min} and ${max}`);
  }
  return parsed;
};

program
  .command('bridge <repo> <unit>')
  .description('Generate a TypeScript port workspace')
  .option('--name <name>')
  .option('--targets <names>', 'comma-separated exports')
  .option('--domains <path>', 'JSON domains by export')
  .action(
    async (
      repo: string,
      source: string,
      options: { name?: string; targets?: string; domains?: string },
    ) => console.log(await scaffold(repo, source, options)),
  );
program
  .command('enable <pkg>')
  .description('Switch original callers to a gated port')
  .action(async (pkg: string) => {
    const overlay = await enable(await unit(pkg));
    console.log(
      overlay
        ? `Port enabled for Go builds using -overlay=${overlay}`
        : 'Port enabled',
    );
  });
program
  .command('disable <pkg>')
  .description('Remove a port switch')
  .action(async (pkg: string) => {
    await disable(await unit(pkg));
    console.log('Port disabled');
  });
program
  .command('bench <pkg>')
  .description('Measure original and port replay latency')
  .option('--rounds <count>', 'measured batches', '5')
  .action(async (pkg: string, options: { rounds: string }) =>
    console.log(
      formatBench(await bench(await unit(pkg), integer(options.rounds, 3, 30))),
    ),
  );
program
  .command('fuzz <pkg>')
  .description('Compare behavior on additional generated inputs')
  .option('--count <count>', 'candidates per target', '128')
  .option('--seed <seed>', 'reproducible seed', '4291')
  .action(async (pkg: string, options: { count: string; seed: string }) => {
    const result = await fuzz(
      await unit(pkg),
      integer(options.count, 1, 5000),
      integer(options.seed, 0, 0xffffffff),
    );
    console.log(`Fuzz ${result.matched}/${result.total} matched`);
    for (const example of result.examples) console.error(example);
    if (result.mismatches.length) process.exitCode = 1;
  });
program
  .command('report <pkg>')
  .description('Write REPORT.md and a pull request card')
  .action(async (pkg: string) => {
    await report(await unit(pkg));
    console.log('Wrote REPORT.md and PR-CARD.md');
  });
program
  .command('map [repo]')
  .description('List recorded migration units and their current status')
  .action(async (repo?: string) =>
    console.log(
      JSON.stringify(await migrationMap(resolve(repo ?? '.')), null, 2),
    ),
  );
program
  .command('log [repo]')
  .description('Read the append-only migration audit')
  .action(async (repo?: string) => {
    for (const item of await auditLog(resolve(repo ?? '.')))
      console.log(JSON.stringify(item));
  });

const cli = fileURLToPath(new URL('./index.js', import.meta.url));
program
  .command('analyze <repo>')
  .description('Build a ranked migration plan from source syntax')
  .action(async (repo: string) =>
    console.log(JSON.stringify(await analyze(repo), null, 2)),
  );
program
  .command('profile <repo> [workload...]')
  .description('Profile a local Node or Python workload after --')
  .action(async (repo: string, workload: string[]) =>
    console.log(JSON.stringify(await profile(repo, workload), null, 2)),
  );
program
  .command('rules [repo]')
  .description('Read or add persistent agent corrections')
  .option('--add <rule>')
  .action(async (repo: string | undefined, options: { add?: string }) =>
    console.log(
      JSON.stringify(await rules(resolve(repo ?? '.'), options.add), null, 2),
    ),
  );
program
  .command('go [workload...]')
  .description(
    'Profile, record, run the agent, verify, and enable one portable unit',
  )
  .option('--repo <repo>', 'repository directory', '.')
  .option(
    '--agent <command>',
    'local command which accepts the prompt on stdin',
  )
  .option('--rounds <count>', 'maximum agent rounds', '3')
  .option('--domains <path>', 'JSON input domains by export')
  .option('--inputs <path>', 'additional input case file')
  .action(
    async (
      workload: string[],
      options: {
        repo: string;
        agent?: string;
        rounds: string;
        domains?: string;
        inputs?: string;
      },
    ) => {
      await go(
        options.repo,
        workload,
        { ...options, rounds: integer(options.rounds, 1, 20) },
        console.log,
      );
    },
  );
program
  .command('setup [repo]')
  .description('Configure supported project-local MCP clients')
  .option(
    '--client <client>',
    'claude, codex, cursor, gemini, opencode, or all',
    'all',
  )
  .action(async (repo: string | undefined, options: { client: string }) => {
    console.log(
      (await setup(resolve(repo ?? '.'), options.client, cli)).join('\n'),
    );
  });
program
  .command('doctor')
  .description('Check runtimes and sandbox backends')
  .action(async () => console.log(JSON.stringify(await doctor(), null, 2)));
program
  .command('mcp')
  .description('Start the local stdio Model Context Protocol server')
  .action(async () => {
    const { serveMcp } = await import('../../mcp/src/index.js');
    await serveMcp(cli);
  });

const app = program
  .command('app')
  .description('Record and migrate a whole CLI or HTTP app');
const appPackage = async (pkg: string) => openApp(await packageDirectory(pkg));
app
  .command('record <pkg>')
  .requiredOption('--inputs <path>')
  .option('--effects <kinds>', 'http,smtp')
  .option(
    '--db-dump <command>',
    'local command that writes the state dump to stdout',
  )
  .action(
    async (
      pkg: string,
      options: { inputs: string; effects?: string; dbDump?: string },
    ) => {
      const count = await recordApp(
        await appPackage(pkg),
        options.inputs,
        runOptions.parse({
          effects: options.effects
            ? [...new Set(options.effects.split(','))]
            : [],
          dbDump: options.dbDump,
        }),
      );
      console.log(`Recorded ${count} app exchanges`);
    },
  );
app
  .command('front-door <pkg> [args...]')
  .option('--serve', 'run the generated front door')
  .option('--port <port>', 'loopback HTTP port, or 0 for a free port', '0')
  .action(
    async (
      pkg: string,
      args: string[],
      options: { serve?: boolean; port: string },
    ) => {
      const target = await appPackage(pkg);
      if (options.serve) {
        await serveApp(
          target,
          args,
          integer(options.port, 0, 65535),
          console.log,
        );
      } else {
        await scaffoldApp(target);
        console.log('Created TypeScript front door under src/');
      }
    },
  );
app
  .command('wire <pkg> <selector>')
  .option('--handler <file>', 'TypeScript handler path', defaultAppHandler)
  .option('--remove', 'remove this route from the front door')
  .action(
    async (
      pkg: string,
      selector: string,
      options: { handler: string; remove?: boolean },
    ) => {
      await wireApp(
        await appPackage(pkg),
        selector,
        options.handler,
        options.remove,
      );
      console.log(options.remove ? 'Removed app route' : 'Wired app route');
    },
  );
for (const action of ['replay', 'drift'] as const) {
  app.command(`${action} <pkg>`).action(async (pkg: string) => {
    const result = await replayApp(await appPackage(pkg), action === 'drift');
    console.log(
      action === 'drift'
        ? `${result.matched}/${result.total} original app exchanges matched`
        : appReplayLine(result),
    );
    for (const difference of result.differences.slice(0, 12))
      console.error(difference);
    if (result.differences.length) process.exitCode = 1;
  });
}
app.command('lift <pkg>').action(async (pkg: string) => {
  const target = await appPackage(pkg);
  const evidence = await currentAppReplay(target);
  const report = await obligations(target);
  if (report.blockers.length) throw new Error(report.blockers.join('\n'));
  await checkSource(target, []);
  await quality(target, console.log);
  await commitLift(target, evidence.revision);
  console.log(`Lifted TypeScript app · ${appReplayLine(evidence)}`);
});
const obligationCommand = program
  .command('obligations <target>')
  .option('--check', 'fail on uncovered or unattested obligations')
  .action(async (target: string, options: { check?: boolean }) => {
    const reports = await appObligations(resolve(target));
    console.log(JSON.stringify(reports, null, 2));
    if (options.check && reports.some((report) => report.blockers.length))
      process.exitCode = 1;
  });
for (const kind of ['attest', 'waive'] as const) {
  obligationCommand
    .command(`${kind} <pkg> <subject>`)
    .requiredOption('--reason <reason>')
    .action(
      async (pkg: string, subject: string, options: { reason: string }) => {
        console.log(
          await decide(await appPackage(pkg), kind, subject, options.reason),
        );
      },
    );
}

program.parseAsync().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
