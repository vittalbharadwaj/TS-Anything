import { inflateRawSync, unzipSync } from 'node:zlib';
import { deflate, deflateInit2, deflateEnd } from './deflate.js';
import { ZStream } from './zstream.js';
export function pack(text: string, level: number, mode: string) {
  const stream = new ZStream();
  const bits = mode === 'raw' ? -15 : mode === 'gzip' ? 31 : 15;
  if (deflateInit2(stream, level, 8, bits, 8, 0) !== 0)
    throw new Error(stream.msg);
  stream.input = Buffer.from(text);
  stream.avail_in = stream.input.length;
  const chunks: Buffer[] = [];
  let status: number;
  do {
    stream.output = new Uint8Array(16384);
    stream.next_out = 0;
    stream.avail_out = stream.output.length;
    status = deflate(stream, 4);
    if (status < 0) throw new Error(stream.msg);
    chunks.push(Buffer.from(stream.output.subarray(0, stream.next_out)));
  } while (status !== 1);
  deflateEnd(stream);
  return Buffer.concat(chunks).toString('base64');
}
export function unpack(encoded: string, mode: string) {
  return (mode === 'raw' ? inflateRawSync : unzipSync)(
    Buffer.from(encoded, 'base64'),
  ).toString('base64');
}
