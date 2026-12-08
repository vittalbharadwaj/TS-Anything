const pako = require('./index.js');
exports.pack = (text, level, mode) =>
  Buffer.from(
    pako.deflate(Buffer.from(text), {
      level,
      raw: mode === 'raw',
      gzip: mode === 'gzip',
    }),
  ).toString('base64');
exports.unpack = (encoded, mode) =>
  Buffer.from(
    (mode === 'raw' ? pako.inflateRaw : pako.inflate)(
      Buffer.from(encoded, 'base64'),
    ),
  ).toString('base64');
