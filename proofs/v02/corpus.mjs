// Generate inputs from independent payloads, never from the recorded outcomes.
import {
  brotliCompressSync,
  constants,
  deflateSync,
  deflateRawSync,
  gzipSync,
} from 'node:zlib';
import { writeFileSync } from 'node:fs';
const [proof, path] = process.argv.slice(2);
const cases = [];
for (let i = 0; i < 5000; i++) {
  let n = i + 1;
  let word = '';
  while (n) {
    word += String.fromCharCode(97 + (n % 26));
    n = Math.floor(n / 26);
  }
  const text = [
    word + 'ational',
    word + 'running',
    'ход' + word + 'овима',
    'рад' + word + 'ама',
    '🦉' + word + 'ски',
  ][i % 5];
  if (proof === 'snowball') {
    cases.push(
      {
        target: 'english',
        args: [word + ['ing', 'ies', 'ness', 'ation', 's'][i % 5]],
      },
      {
        target: 'serbian',
        args: [
          'д' + word + 'ар' + ['овима', 'ост', 'ама', 'ски', 'ова'][i % 5],
        ],
      },
    );
  } else if (proof === 'go-stemmers') {
    for (const [target, start, suffixes] of [
      ['French', 'cré', ['ais', 'amment', 'issements', 'iques', 'ées']],
      ['Spanish', 'niñ', ['ando', 'amientos', 'mente', 'iendo', 'ados']],
      ['Portuguese', 'coraç', ['ões', 'amento', 'arias', 'ezas', 'ações']],
    ])
      cases.push({ target, args: [start + word + suffixes[i % 5]] });
  } else if (proof === 'pako') {
    const mode = ['raw', 'gzip', 'zlib'][i % 3];
    const payload = (text + '\0').repeat((i % 15) + 1);
    const level = i % 10;
    const encode =
      mode === 'raw'
        ? deflateRawSync
        : mode === 'gzip'
          ? gzipSync
          : deflateSync;
    cases.push(
      { target: 'pack', args: [payload, level, mode] },
      {
        target: 'unpack',
        args: [
          encode(Buffer.from(payload), { level }).toString('base64'),
          mode,
        ],
      },
    );
  } else if (proof === 'brotli') {
    const payload = Buffer.from((text + '\0').repeat(1 + (i % 32)));
    cases.push({
      target: 'Decode',
      args: [
        brotliCompressSync(payload, {
          params: { [constants.BROTLI_PARAM_QUALITY]: i % 10 },
        }).toString('base64'),
      ],
    });
  } else throw new Error('Unknown proof');
}
writeFileSync(path, JSON.stringify(cases));
