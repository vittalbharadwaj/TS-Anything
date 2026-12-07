import {
  createServer,
  type IncomingMessage,
  type Server as HttpServer,
} from 'node:http';
import { createServer as createTcp, type Server, type Socket } from 'node:net';
import { once } from 'node:events';
import { type Effect } from './app-model.js';

const ignoredHeaders = new Set([
  'connection',
  'content-length',
  'date',
  'host',
  'keep-alive',
  'transfer-encoding',
  'accept-encoding',
  'user-agent',
  'upgrade',
  'trailer',
  'proxy-connection',
]);

export function responseHeaders(message: IncomingMessage) {
  return Object.fromEntries(
    Object.entries(message.headersDistinct).flatMap(([name, value]) =>
      value && !ignoredHeaders.has(name) ? [[name, value] as const] : [],
    ),
  );
}

export async function bytes(stream: AsyncIterable<unknown>) {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const item of stream) {
    const chunk = Buffer.isBuffer(item) ? item : Buffer.from(String(item));
    length += chunk.length;
    if (length > 16 * 1024 * 1024)
      throw new Error('App request or response body exceeds 16 MiB');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function listen(server: Server | HttpServer, port = 0) {
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Expected a TCP listener');
  return address.port;
}

export async function close(server: Server | HttpServer) {
  if ('closeAllConnections' in server) server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

function smtpCapture(effects: Effect[], sockets: Set<Socket>) {
  return createTcp((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    socket.setEncoding('utf8');
    socket.setTimeout(15_000, () => socket.destroy());
    socket.write('220 local fixture ready\r\n');
    let buffer = '';
    let sender = '';
    let recipients: string[] = [];
    let lines: string[] | undefined;
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      if (buffer.length > 1024 * 1024) {
        socket.destroy();
        return;
      }
      let offset: number;
      while ((offset = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, offset).replace(/\r$/, '');
        buffer = buffer.slice(offset + 1);
        if (lines) {
          if (line === '.') {
            effects.push({
              kind: 'smtp',
              from: sender,
              recipients,
              data: Buffer.from(lines.join('\r\n') + '\r\n').toString('base64'),
            });
            lines = undefined;
            sender = '';
            recipients = [];
            socket.write('250 accepted\r\n');
          } else {
            lines.push(line.startsWith('..') ? line.slice(1) : line);
            if (lines.length > 20_000) {
              socket.destroy();
              return;
            }
          }
          continue;
        }
        const upper = line.toUpperCase();
        if (/^(?:EHLO|HELO) /.test(upper)) socket.write('250 localhost\r\n');
        else if (upper.startsWith('MAIL FROM:')) {
          sender = line.slice(10).trim();
          socket.write('250 OK\r\n');
        } else if (upper.startsWith('RCPT TO:')) {
          recipients.push(line.slice(8).trim());
          socket.write('250 OK\r\n');
        } else if (upper === 'DATA' && sender && recipients.length) {
          lines = [];
          socket.write('354 Send message\r\n');
        } else if (upper === 'QUIT') socket.end('221 Closing\r\n');
        else if (upper === 'RSET') {
          sender = '';
          recipients = [];
          socket.write('250 reset\r\n');
        } else if (upper === 'NOOP') socket.write('250 OK\r\n');
        else socket.write('502 Unsupported command\r\n');
      }
    });
  });
}

export async function effectFixtures(
  kinds: string[],
  aliases: { http?: string; smtpHost?: string; smtpPort?: string },
) {
  const events: Effect[] = [];
  const servers: (Server | HttpServer)[] = [];
  const sockets = new Set<Socket>();
  const environment: Record<string, string> = {};
  const dispose = async () => {
    for (const socket of sockets) socket.destroy();
    await Promise.all(servers.map(close));
  };
  try {
    if (kinds.includes('http')) {
      const server = createServer((request, response) => {
        void bytes(request)
          .then((body) => {
            events.push({
              kind: 'http',
              method: request.method ?? '',
              path: request.url ?? '',
              headers: responseHeaders(request),
              body: body.toString('base64'),
            });
            response.writeHead(204).end();
          })
          .catch(() => response.writeHead(413).end());
      });
      const port = await listen(server);
      servers.push(server);
      const endpoint = `http://127.0.0.1:${port}`;
      environment.TS_ANYTHING_HTTP = endpoint;
      if (aliases.http) environment[aliases.http] = endpoint;
    }
    if (kinds.includes('smtp')) {
      const server = smtpCapture(events, sockets);
      const port = await listen(server);
      servers.push(server);
      environment.TS_ANYTHING_SMTP_HOST = '127.0.0.1';
      environment.TS_ANYTHING_SMTP_PORT = String(port);
      if (aliases.smtpHost) environment[aliases.smtpHost] = '127.0.0.1';
      if (aliases.smtpPort) environment[aliases.smtpPort] = String(port);
    }
    return { take: () => events.splice(0), environment, close: dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}
