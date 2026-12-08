import { readFile, stat, realpath } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
type Request = {
  method: string;
  path: string;
  headers: Record<string, string[]>;
};
export async function http(req: Request) {
  const headers: Record<string, string[]> = {
    'accept-ranges': ['bytes'],
    server: [process.env.SOURCE_SERVER ?? 'SimpleHTTP/0.6'],
  };
  function response(status: number, data: Buffer) {
    return {
      kind: 'http',
      status,
      headers,
      body: req.method === 'HEAD' ? '' : data.toString('base64'),
    };
  }
  function error(status: number, message: string, explanation: string) {
    headers['content-type'] = ['text/html;charset=utf-8'];
    const html =
      '<!DOCTYPE HTML>\n<html lang="en">\n    <head>\n        <meta charset="utf-8">\n        <title>Error response</title>\n    </head>\n    <body>\n        <h1>Error response</h1>\n        <p>Error code: ' +
      status +
      '</p>\n        <p>Message: ' +
      message +
      '.</p>\n        <p>Error code explanation: ' +
      status +
      ' - ' +
      explanation +
      '.</p>\n    </body>\n</html>\n';
    return response(status, Buffer.from(html));
  }
  const range = Object.entries(req.headers).find(
    ([key]) => key.toLowerCase() === 'range',
  )?.[1][0];
  const match = range === undefined ? null : /^bytes=(\d+)-(\d*)$/.exec(range);
  if (
    range !== undefined &&
    (!match || (match[2] && Number(match[2]) < Number(match[1])))
  ) {
    return error(
      400,
      'Invalid byte range',
      'Bad request syntax or unsupported method',
    );
  }
  const root = await realpath('public');
  let path: string;
  let data: Buffer;
  try {
    path = await realpath(
      resolve(
        root,
        '.' +
          decodeURIComponent(new URL(req.path, 'http://localhost').pathname),
      ),
    );
    if (!path.startsWith(root + sep)) throw new Error('Outside document root');
    data = await readFile(path);
  } catch {
    return error(404, 'File not found', 'Nothing matches the given URI');
  }
  let start = 0,
    end = data.length - 1;
  if (match) {
    start = Number(match[1]);
    if (match[2]) end = Math.min(Number(match[2]), end);
    if (start >= data.length)
      return error(
        416,
        'Requested Range Not Satisfiable',
        'Cannot satisfy request range',
      );
    headers['content-range'] = [`bytes ${start}-${end}/${data.length}`];
  }
  headers['content-type'] = [
    path.endsWith('.txt') ? 'text/plain' : 'application/octet-stream',
  ];
  headers['last-modified'] = [(await stat(path)).mtime.toUTCString()];
  return response(
    range === undefined ? 200 : 206,
    data.subarray(start, end + 1),
  );
}
