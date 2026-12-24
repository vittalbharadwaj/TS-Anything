import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import {
  decode,
  encode,
  type RecorderRequest,
} from '../packages/core/src/index.js';
import { pythonRecorder } from '../packages/recorders/src/index.js';

let dir: string;
const python = process.platform === 'win32' ? 'python' : 'python3';

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'ts-anything-python-'));
  await writeFile(
    join(dir, 'original.py'),
    `
import datetime, os, random, sys

def values(mode):
    if mode == "error":
        raise KeyError("oops")
    if mode == "clock":
        return [datetime.datetime.now(datetime.timezone.utc), random.random()]
    if mode == "cycle":
        nested = []
        nested.append(nested)
        return [nested, nested, -0.0, b'\\x00\\xff', 2 ** 70]
    os.write(1, b'out\\x00')
    sys.stderr.write("line\\n")
    return mode + "!"
`,
  );
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const request = (modes: string[], messages = true): RecorderRequest => ({
  module: 'original',
  targets: ['values'],
  inputs: modes.map((mode) => ({ target: 'values', args: encode([mode]) })),
  capture: { seed: 42, pinClock: true, sandbox: false, messages },
});

test('observes Python file-descriptor output, errors and graph values', async () => {
  const runner = pythonRecorder(dir, python);
  const [normal, failure, cycle, clock] = await runner.record(
    request(['hello', 'error', 'cycle', 'clock']),
  );
  expect(normal?.outcome).toEqual({
    result: { kind: 'return', value: encode('hello!') },
    stdout: 'b3V0AA==',
    stderr: process.platform === 'win32' ? 'bGluZQ0K' : 'bGluZQo=',
  });
  expect(failure?.outcome.result).toEqual({
    kind: 'throw',
    type: 'KeyError',
    message: "'oops'",
  });
  const self: unknown[] = [];
  self.push(self);
  expect(cycle?.outcome.result).toEqual({
    kind: 'return',
    value: encode([self, self, -0, Buffer.from([0, 255]), 2n ** 70n]),
  });
  expect(clock?.outcome.result).toEqual({
    kind: 'return',
    value: encode([new Date('2000-01-01T00:00:00Z'), 0.2523451747838408]),
  });
  expect(
    (await runner.record(request(['error'], false)))[0]?.outcome.result,
  ).toEqual({ kind: 'throw', type: 'KeyError' });
});

test('captures calls from a real unittest run', async () => {
  await writeFile(
    join(dir, 'suite.py'),
    `
import unittest
from original import values

class Suite(unittest.TestCase):
    def test_errors(self):
        with self.assertRaises(KeyError):
            values(mode="error")

    def test_result(self):
        self.assertEqual(values("suite"), "suite!")

if __name__ == "__main__":
    unittest.main()
`,
  );
  const captured = await pythonRecorder(dir, python).record({
    ...request([]),
    tests: ['-m', 'unittest', 'suite'],
  });
  expect(captured.map(({ input }) => decode(input.args))).toEqual([
    ['error'],
    ['suite'],
  ]);
  expect(captured[1]?.outcome.result).toEqual({
    kind: 'return',
    value: encode('suite!'),
  });
  await writeFile(join(dir, 'failed.py'), 'import sys\nsys.exit(2)\n');
  await expect(
    pythonRecorder(dir, python).record({
      ...request([]),
      tests: ['failed.py'],
    }),
  ).rejects.toThrow('Original test suite failed');
});

test('requires sandbox startup and never falls back after a backend failure', async () => {
  const runner = pythonRecorder(dir, join(dir, 'missing-python'));
  const options = request(['hello']);
  await expect(
    runner.record({
      ...options,
      capture: { ...options.capture, sandbox: true },
    }),
  ).rejects.toThrow(/sandbox/i);
});
