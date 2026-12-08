import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { basename, join } from 'node:path';
import { execa } from 'execa';
import { z } from 'zod';
import { describeMismatch } from '../../core/src/index.js';
import { analyze, createDomainsFile, profile } from './analysis.js';
import { audit } from './audit.js';
import { enable, scaffold } from './bridge.js';
import { gate } from './gate.js';
import { currentCases, openProject, writeJson } from './project.js';
import { record } from './record.js';
import { replay } from './replay.js';

export async function rules(repo: string, add?: string) {
  const dir = join(repo, 'ts-port');
  const path = join(dir, 'rules.json');
  const raw = await readFile(path, 'utf8').catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return '[]';
      throw error;
    },
  );
  const entries = z
    .array(z.string().trim().min(1).max(5000))
    .parse(JSON.parse(raw));
  if (add !== undefined) {
    const value = z.string().trim().min(1).max(5000).parse(add);
    if (!entries.includes(value)) {
      entries.push(value);
      await mkdir(dir, { recursive: true });
      await writeJson(path, entries);
      await audit(repo, 'rules', '', { count: entries.length });
    }
  }
  return entries;
}

export async function go(
  repoInput: string,
  workload: string[],
  options: {
    agent?: string;
    rounds: number;
    domains?: string;
    inputs?: string;
  },
  log: (line: string) => void,
) {
  const repo = await realpath(repoInput);
  const sampled = await profile(repo, workload);
  const analysis = await analyze(repo);
  const candidate = sampled.hits.flatMap((hit) => {
    const matched = analysis.units.find(
      (item) =>
        item.path === hit.path &&
        item.name === hit.name &&
        (item.domains || options.domains || options.inputs) &&
        !item.risks.some((risk) =>
          /dynamic|manual wiring|generator/.test(risk),
        ),
    );
    return matched ? [{ unit: matched, hit }] : [];
  })[0];
  if (!candidate)
    throw new Error(
      'No sampled export has supported calling conventions and input domains',
    );
  const scratch = await mkdtemp(join(repo, 'ts-port', '.replay-go-'));
  let dir: string;
  try {
    const selected = candidate.unit;
    const domains =
      options.domains ?? (await createDomainsFile(scratch, selected));
    dir = await scaffold(repo, selected.path, {
      name: `${basename(selected.path).replace(/\.[^.]+$/, '')}-${selected.name}`,
      targets: selected.name,
      domains,
    });
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  const project = await openProject(dir);
  const file = await record(
    project,
    {
      seed: 42,
      messages: true,
      pinClock: project.config.language !== 'go',
      sandbox: false,
    },
    options.inputs,
  );
  await audit(repo, 'record', basename(dir), { cases: file.cases.length });
  log(
    `Selected ${candidate.unit.path}:${candidate.unit.name} · ${candidate.hit.selfMs.toFixed(3)} ms self time · ${file.cases.length} recorded cases`,
  );
  const state = join(dir, '.ts-anything-state');
  await mkdir(state, { recursive: true });
  const promptPath = join(state, 'agent-prompt.md');
  const agent = options.agent ?? process.env.TS_ANYTHING_AGENT;
  let diagnostics = '';
  for (let round = 1; round <= options.rounds; round++) {
    const corrections = await rules(repo);
    const prompt =
      [
        `# Port ${candidate.unit.name} to TypeScript`,
        `Read ${join(repo, candidate.unit.path)}. Implement ${project.entry} and add meaningful Vitest assertions in the unit.`,
        'Preserve returns, thrown error types and messages, stdout, and stderr. Use the recording as test evidence. Write a general implementation.',
        ...(corrections.length
          ? ['## User corrections', ...corrections.map((entry) => '- ' + entry)]
          : []),
        ...(diagnostics ? ['## Last gate failure', diagnostics] : []),
      ].join('\n\n') + '\n';
    await writeFile(promptPath, prompt, { mode: 0o600 });
    if (!agent) {
      log(
        `Agent prompt written to ${promptPath}. Set --agent or TS_ANYTHING_AGENT to execute the agent workflow.`,
      );
      return { dir, enabled: false };
    }
    if (process.platform === 'win32') {
      await execa('cmd.exe', ['/d', '/s', '/c', agent], {
        cwd: repo,
        input: prompt,
        timeout: 600_000,
        maxBuffer: 8 * 1024 * 1024,
        env: {
          TS_ANYTHING_ROUND: String(round),
          TS_ANYTHING_UNIT: dir,
          TS_ANYTHING_PROMPT: promptPath,
        },
      });
    } else {
      await execa('/bin/sh', ['-c', agent], {
        cwd: repo,
        input: prompt,
        timeout: 600_000,
        maxBuffer: 8 * 1024 * 1024,
        env: {
          TS_ANYTHING_ROUND: String(round),
          TS_ANYTHING_UNIT: dir,
          TS_ANYTHING_PROMPT: promptPath,
        },
      });
    }
    try {
      const current = await currentCases(await openProject(dir));
      const diff = await replay(project, current.cases, current.capture);
      log(`Round ${round} diff ${diff.matched}/${diff.total}`);
      for (const mismatch of diff.mismatches.slice(0, 3))
        log(describeMismatch(mismatch));
      await gate(dir, log);
    } catch (error) {
      diagnostics = error instanceof Error ? error.message : String(error);
      log(`Round ${round} rejected: ${diagnostics.split('\n')[0]}`);
      await audit(repo, 'gate', basename(dir), { passed: false, round });
      continue;
    }
    await audit(repo, 'gate', basename(dir), { passed: true, round });
    const overlay = await enable(await openProject(dir));
    log(
      `Enabled after round ${round}${overlay ? ` · Go builds use -overlay=${overlay}` : ''}`,
    );
    return { dir, enabled: true };
  }
  throw new Error(
    `Port did not pass gate after ${options.rounds} round(s): ${diagnostics}`,
  );
}
