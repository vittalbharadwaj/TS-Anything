import { isDeepStrictEqual } from 'node:util';

type Conversion = (input: unknown) => unknown;
const separator = /^[-_]$/u;
const asciiCapital = /^[A-Z]$/u;
const acronymCharacter = /^(?:[A-Z]|\p{Decimal_Number})$/u;
const upper = /\p{Uppercase}/u;
const cased = /\p{Cased}/u;
const numeric = /^\p{Number}+$/u;

function isUpper(text: string): boolean {
  const letters = [...text].filter((character) => cased.test(character));
  return (
    letters.length > 0 && letters.every((character) => upper.test(character))
  );
}

function clean(input: unknown): string {
  if (input === null) return '';
  if (typeof input === 'boolean') return input ? 'True' : 'False';
  return String(input).replace(/[\p{White_Space}\u001c-\u001f]/gu, '');
}

function initial(text: string, change: (letter: string) => string) {
  const first = text.codePointAt(0);
  if (first === undefined) return '';
  const letter = String.fromCodePoint(first);
  return change(letter) + text.slice(letter.length);
}

function internalSeparators(
  text: string,
  join: (letter: string) => string,
): string {
  const characters = [...text];
  let output = '';
  for (let position = 0; position < characters.length;) {
    const current = characters[position] ?? '';
    if (!separator.test(current)) {
      output += current;
      position++;
      continue;
    }
    const start = position;
    while (separator.test(characters[position] ?? '')) position++;
    const next = characters[position];
    if (start > 0 && next !== undefined) {
      output += join(next);
      position++;
    } else {
      output += characters.slice(start, position).join('');
    }
  }
  return output;
}

function camelWord(text: string): string {
  const firstTwo = [...text].slice(0, 2).join('');
  const start = isUpper(firstTwo)
    ? text
    : initial(text, (letter) => letter.toLowerCase());
  return internalSeparators(start, (letter) => letter.toUpperCase());
}

function caseWords(text: string, delimiter: string): string {
  const letters = [...text];
  let cursor = 0;
  while (cursor < letters.length) {
    if (!acronymCharacter.test(letters[cursor] ?? '')) {
      cursor++;
      continue;
    }
    const start = cursor;
    while (acronymCharacter.test(letters[cursor] ?? '')) cursor++;
    const end = cursor === letters.length ? cursor : cursor - 1;
    for (let index = start + 1; index < end; index++) {
      const letter = letters[index] ?? '';
      if (/^\p{Cased}$/u.test(letters[index - 1] ?? '')) {
        letters[index] = letter.toLowerCase();
      }
    }
  }

  const capitals = letters.flatMap((letter, index) =>
    asciiCapital.test(letter) ? [index] : [],
  );
  const firstCapital = capitals[0] ?? 0;
  let start = firstCapital;
  while (start > 0 && separator.test(letters[start - 1] ?? '')) start--;
  const boundaries = [0, start, ...capitals.slice(1), letters.length];
  const pieces = boundaries
    .slice(1)
    .map((end, index) => letters.slice(boundaries[index], end).join(''));
  return pieces.filter(Boolean).join(delimiter).toLowerCase();
}

function convertNested(
  input: unknown,
  transform: Conversion,
  nested = false,
): unknown {
  if (Array.isArray(input))
    return input.map((value: unknown) => convertNested(value, transform, true));
  if (
    input !== null &&
    typeof input === 'object' &&
    Object.getPrototypeOf(input) === Object.prototype
  ) {
    return Object.fromEntries(
      Object.entries(input).map(([key, value]) => [
        String(transform(key)),
        convertNested(value, transform, true),
      ]),
    );
  }
  return nested ? input : transform(input);
}

export function camelize(input: unknown): unknown {
  return convertNested(input, (value) => {
    const word = clean(value);
    return isUpper(word) || numeric.test(word) ? value : camelWord(word);
  });
}

export function pascalize(input: unknown): unknown {
  return convertNested(input, (value) => {
    const word = clean(value);
    if (isUpper(word) || numeric.test(word)) return value;
    const titled = word
      .split(/([-_]+)/u)
      .map((part, index) =>
        index % 2 === 0
          ? initial(part, (letter) => letter.toUpperCase())
          : part,
      )
      .join('');
    return initial(isUpper(titled) ? titled : camelWord(titled), (letter) =>
      letter.toUpperCase(),
    );
  });
}

export function decamelize(input: unknown): unknown {
  return convertNested(input, (value) => {
    const word = clean(value);
    return isUpper(word) || numeric.test(word) ? value : caseWords(word, '_');
  });
}

export const depascalize = decamelize;

export function kebabize(input: unknown): unknown {
  return convertNested(input, (value) => {
    const word = clean(value);
    if (numeric.test(word)) return value;
    if (!isUpper(word) && (is_camelcase(word) || is_pascalcase(word)))
      return caseWords(word, '-');
    return internalSeparators(word, (letter) => '-' + letter);
  });
}

export function dekebabize(input: unknown): unknown {
  return convertNested(input, (value) => {
    const word = clean(value);
    return numeric.test(word) ? value : word.replaceAll('-', '_');
  });
}

export function is_camelcase(input: unknown): boolean {
  return isDeepStrictEqual(input, camelize(input));
}

export function is_pascalcase(input: unknown): boolean {
  return isDeepStrictEqual(input, pascalize(input));
}

export function is_kebabcase(input: unknown): boolean {
  return isDeepStrictEqual(input, kebabize(input));
}

export function is_snakecase(input: unknown): boolean {
  return (
    (!is_kebabcase(input) || is_camelcase(input)) &&
    isDeepStrictEqual(input, decamelize(input))
  );
}
