import { expect, test } from 'vitest';
import { ComputeDistance } from './src/port.js';

test('counts code-point edits and handles empty and equal operands', () => {
  expect(ComputeDistance('kitten', 'sitting')).toBe(3);
  expect(ComputeDistance('', '𐐨🦉')).toBe(2);
  expect(ComputeDistance('猫', '猫')).toBe(0);
});
