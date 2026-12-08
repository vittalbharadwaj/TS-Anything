import { brotliDecompressSync, type BrotliOptions } from 'node:zlib';
export function Decode(encoded: string) {
  const wire = encoded.replace(/[\r\n]/g, '');
  if (
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
      wire,
    )
  )
    return 'invalid base64';
  const input = Buffer.from(wire, 'base64');
  try {
    // Node exposes the consumed length when info is requested. Go rejects trailing bytes.
    const options: BrotliOptions & { info: true } = { info: true };
    const output = brotliDecompressSync(input, options) as unknown as {
      buffer: Buffer;
      engine: { bytesWritten: number };
    };
    return output.engine.bytesWritten === input.length
      ? output.buffer.toString('base64')
      : 'invalid brotli';
  } catch {
    return 'invalid brotli';
  }
}
