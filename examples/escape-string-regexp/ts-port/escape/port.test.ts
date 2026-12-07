import { expect, test } from 'vitest';
import escapePattern from './src/port.js';

test('escapes unicode patterns and preserves ordinary text', () => {
  const input = '$a-[🦉]';
  expect(new RegExp(escapePattern(input), 'u').test(input)).toBe(true);
  expect(() => escapePattern(1)).toThrow(TypeError);
});
