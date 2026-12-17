/**
 * Self-hosted server for Docker / any Node.js host.
 * - serves the built SPA (dist/client)
 * - reuses the Worker's HTTP API handler (src/worker/index.ts)
 * - runs each room's PokerRoom "Durable Object" in-process (see runtime.ts)
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import worker from '../worker/index';
import { RoomHost } from './runtime';

const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? '0.0.0.0';
const DATA_DIR = path.resolve(process.env.DATA_DIR ?? './data');
const PUBLIC_DIR = path.resolve(
  process.env.PUBLIC_DIR ?? [path.join(__dirname, 'public'), path.join(__dirname, '../client')].find((p) => fs.existsSync(p)) ?? 'public',
);

fs.mkdirSync(DATA_DIR, { recursive: true });

/* --------------------------- room registry --------------------------- */

const rooms = new Map<string, RoomHost>();
const env = {
  ROOMS: {
    getByName: (code: string) => getRoom(code).stub,
  },
};

function getRoom(code: string): RoomHost {
  let r = rooms.get(code);
  if (!r) {
    r = new RoomHost(code, DATA_DIR, env, (h) => {
      if (rooms.get(h.code) === h) rooms.delete(h.code);
    });
    rooms.set(code, r);
  }
  return r;
}

// resume persisted rooms (timers, idle expiry) after a restart
for (const f of fs.readdirSync(DATA_DIR)) {
  const m = f.match(/^(\d{6})\.json$/);
  if (m) getRoom(m[1]);
}

/* ------------------------------ static ------------------------------- */

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
};

function serveStatic(pathname: string, res: http.ServerResponse) {
  let rel = decodeURIComponent(pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  let file = path.join(PUBLIC_DIR, path.normalize(rel));
  if (!file.startsWith(PUBLIC_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    file = path.join(PUBLIC_DIR, 'index.html'); // SPA fallback
  }
  const isAsset = file.includes(`${path.sep}assets${path.sep}`);
  res.writeHead(200, {
    'content-type': MIME[path.extname(file)] ?? 'application/octet-stream',
    'cache-control': isAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  fs.createReadStream(file).pipe(res);
}

/* ------------------------------- http -------------------------------- */

function readBody(req: http.IncomingMessage, limit = 64 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('body too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    if (url.pathname === '/healthz') {
      res.writeHead(200, { 'content-type': 'text/plain' }).end(`ok ${rooms.size} room(s)`);
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
      const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
      const request = new Request(url, { method: req.method, headers, body: hasBody ? new Uint8Array(await readBody(req)) : undefined });
      const resp = await worker.fetch(request as never, env as never, {} as never);
      const out: Record<string, string> = {};
      resp.headers.forEach((v, k) => (out[k] = v));
      res.writeHead(resp.status, out).end(Buffer.from(await resp.arrayBuffer()));
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }
    serveStatic(url.pathname, res);
  } catch (e) {
    console.error(JSON.stringify({ msg: 'request failed', url: req.url, error: String(e) }));
    if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: '服务器错误' }));
  }
});

/* ----------------------------- websocket ----------------------------- */

const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
const alive = new WeakMap<object, boolean>();

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const m = url.pathname.match(/^\/api\/rooms\/(\d{6})\/ws$/);
  if (!m) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    alive.set(ws, true);
    ws.on('pong', () => alive.set(ws, true));
    void getRoom(m[1]).connect(ws, url.searchParams.get('token') ?? '');
  });
});

// drop dead connections (phones that lost network without closing)
setInterval(() => {
  for (const ws of wss.clients) {
    if (alive.get(ws) === false) {
      ws.terminate();
      continue;
    }
    alive.set(ws, false);
    ws.ping();
  }
}, 30_000).unref();

server.listen(PORT, HOST, () => {
  console.log(`Hold'em Party listening on http://${HOST}:${PORT}  (public: ${PUBLIC_DIR}, data: ${DATA_DIR}, rooms restored: ${rooms.size})`);
});

const shutdown = () => {
  console.log('shutting down…');
  for (const ws of wss.clients) ws.close(1001, 'server restarting');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
