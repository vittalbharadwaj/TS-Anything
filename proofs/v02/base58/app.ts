import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function checksum(bytes: Buffer) {
  const hash = (value: Buffer) => createHash('sha256').update(value).digest();
  return hash(hash(bytes)).subarray(0, 4);
}
function encode(input: Buffer) {
  let digits = '';
  let acc = 0n;
  for (const byte of input) acc = acc * 256n + BigInt(byte);
  while (acc > 0n) {
    digits = alphabet[Number(acc % 58n)] + digits;
    acc /= 58n;
  }
  let zeros = 0;
  while (input[zeros] === 0) zeros++;
  return Buffer.from('1'.repeat(zeros) + digits);
}
function decode(input: Buffer) {
  const text = input.toString('latin1').replace(/[\t\n\v\f\r ]+$/, '');
  let acc = 0n;
  for (const char of text) {
    const digit = alphabet.indexOf(char);
    if (digit < 0) throw new Error("Invalid character '" + char + "'");
    acc = acc * 58n + BigInt(digit);
  }
  const result: number[] = [];
  while (acc > 0n) {
    result.push(Number(acc % 256n));
    acc /= 256n;
  }
  return Buffer.concat([
    Buffer.alloc(text.match(/^1*/)?.[0].length ?? 0),
    Buffer.from(result.reverse()),
  ]);
}
export function cli(req: { argv: string[]; stdin: string }) {
  const flags = new Set<string>();
  let file: string | undefined;
  for (const arg of req.argv) {
    if (arg === '--decode') flags.add('d');
    else if (arg === '--check') flags.add('c');
    else if (/^-[dc]+$/.test(arg)) for (const f of arg.slice(1)) flags.add(f);
    else file = arg;
  }
  try {
    let bytes: Buffer =
      file && file !== '-'
        ? readFileSync(file)
        : Buffer.from(req.stdin, 'base64');
    if (flags.has('d')) {
      bytes = decode(bytes);
      if (flags.has('c')) {
        const data = bytes.subarray(0, -4);
        if (!checksum(data).equals(bytes.subarray(-4)))
          throw new Error('Invalid checksum');
        bytes = data;
      }
    } else
      bytes = encode(
        flags.has('c') ? Buffer.concat([bytes, checksum(bytes)]) : bytes,
      );
    return {
      kind: 'cli',
      code: 0,
      signal: null,
      stdout: bytes.toString('base64'),
      stderr: '',
    };
  } catch (error) {
    return {
      kind: 'cli',
      code: 1,
      signal: null,
      stdout: '',
      stderr: Buffer.from(
        String(error instanceof Error ? error.message : error) + '\n',
      ).toString('base64'),
    };
  }
}
