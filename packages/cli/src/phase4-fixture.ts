export const ledger = String.raw`
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from socketserver import TCPServer
from pathlib import Path
from urllib.request import Request, build_opener, ProxyHandler
from smtplib import SMTP
import json, os

database = Path(os.environ["TS_ANYTHING_STATE"]) / "ledger.json"

def load():
    return json.loads(database.read_text()) if database.exists() else []

class LocalServer(ThreadingHTTPServer):
    def server_bind(self):
        TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address

class Ledger(BaseHTTPRequestHandler):
    server_version = "ledger"
    sys_version = ""

    def finish_with(self, status, message):
        text = message.encode()
        self.send_response(status)
        self.send_header("Content-Type", "text/plain")
        self.send_header("Content-Length", len(text))
        self.end_headers()
        self.wfile.write(text)

    def do_GET(self):
        if self.path != "/items":
            return self.finish_with(404, "missing")
        self.finish_with(200, "\n".join(load()))

    def do_POST(self):
        if self.path != "/items":
            return self.finish_with(404, "missing")
        label = self.rfile.read(int(self.headers["Content-Length"])).decode().strip()
        if not label:
            return self.finish_with(400, "label required")
        current = load() + [label]
        database.write_text(json.dumps(current, ensure_ascii=False, separators=(",", ":")))
        address = os.environ.get("TS_ANYTHING_HTTP")
        if address:
            build_opener(ProxyHandler({})).open(Request(address + "/items", data=label.encode(),
                            headers={"Content-Type": "text/plain"}, method="POST"), timeout=2).close()
        if os.environ.get("TS_ANYTHING_SMTP_PORT"):
            with SMTP(os.environ["TS_ANYTHING_SMTP_HOST"], int(os.environ["TS_ANYTHING_SMTP_PORT"]), local_hostname="ledger", timeout=2) as smtp:
                smtp.sendmail("ledger@example.test", ["ops@example.test"], "Subject: Item\r\n\r\n" + label + "\r\n")
        self.finish_with(201, label)

LocalServer(("127.0.0.1", int(os.environ["TS_ANYTHING_PORT"])), Ledger).serve_forever()
`;

export const ledgerPort = String.raw`
import { request } from 'node:http';
import { createConnection } from 'node:net';
import { createInterface } from 'node:readline';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

function webhook(endpoint: string, label: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = request(endpoint + '/items', { method: 'POST', headers: {
      'content-type': 'text/plain', 'content-length': String(Buffer.byteLength(label)),
    }, signal: AbortSignal.timeout(2000) }, (response) => {
      response.resume();
      response.on('end', resolve);
      response.on('error', reject);
    });
    child.on('error', reject);
    child.end(label);
  });
}

async function sendMail(label: string) {
  const socket = createConnection({ host: process.env.TS_ANYTHING_SMTP_HOST, port: Number(process.env.TS_ANYTHING_SMTP_PORT) });
  const incoming = createInterface({ input: socket })[Symbol.asyncIterator]();
  const commands = [
    'HELO ledger', 'MAIL FROM:<ledger@example.test>', 'RCPT TO:<ops@example.test>', 'DATA',
    'Subject: Item\r\n\r\n' + label.replace(/^\./gm, '..') + '\r\n.', 'QUIT',
  ];
  try {
    await incoming.next();
    for (const command of commands) {
      socket.write(command + '\r\n');
      const reply = await incoming.next();
      if (reply.done || /^[45]/.test(reply.value)) throw new Error('SMTP rejected a command');
    }
  } finally { socket.destroy(); }
}

function reply(status: number, text: string) {
  return { kind: 'http', status, body: Buffer.from(text).toString('base64'), headers: {
    'content-type': ['text/plain'], server: ['ledger'],
  } };
}

export async function http(input: { method: string; path: string; body: string }) {
  if (input.path !== '/items') return reply(404, 'missing');
  const database = join(process.env.TS_ANYTHING_STATE ?? '.', 'ledger.json');
  const stored = await readFile(database, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return '[]';
    throw error;
  });
  const current = JSON.parse(stored) as string[];
  if (input.method === 'GET') return reply(200, current.join('\n'));
  const label = Buffer.from(input.body, 'base64').toString().trim();
  if (!label) return reply(400, 'label required');
  await writeFile(database, JSON.stringify([...current, label]));
  if (process.env.TS_ANYTHING_HTTP) await webhook(process.env.TS_ANYTHING_HTTP, label);
  if (process.env.TS_ANYTHING_SMTP_PORT) await sendMail(label);
  return reply(201, label);
}
`;
