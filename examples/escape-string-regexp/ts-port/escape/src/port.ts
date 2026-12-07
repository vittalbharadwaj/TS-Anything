const needsSlash = new Set(Array.from('$^.?*+()[]{}|\\'));

export default function escapePattern(input: unknown): string {
  if (typeof input !== 'string') throw new TypeError('Expected a string');
  let escaped = '';
  for (const character of input) {
    if (character === '-') escaped += '\\x2d';
    else escaped += (needsSlash.has(character) ? '\\' : '') + character;
  }
  return escaped;
}
