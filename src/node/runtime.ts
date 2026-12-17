/**
 * A tiny Durable Object runtime for Node.js: one RoomHost per room code.
 * Provides the subset of DurableObjectState used by PokerRoom:
 *   storage.get / put / deleteAll / setAlarm / deleteAlarm,
 *   blockConcurrencyWhile, acceptWebSocket, getWebSockets.
 * All calls into a room are serialised (like a Durable Object's input gate),
 * and state is persisted as one JSON file per room.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { WebSocket as WsSocket } from 'ws';
import { PokerRoom, socketTag } from '../worker/room';

const MAX_TIMEOUT = 2 ** 31 - 1;

/** Wraps a `ws` socket with the Workers WebSocket API surface PokerRoom uses. */
export class Sock {
  tags: string[] = [];
  open = true;
  private attachment: unknown = null;
  constructor(readonly ws: WsSocket) {}
  get readyState() {
    return this.ws.readyState;
  }
  send(data: string) {
    if (this.ws.readyState === 1) this.ws.send(data);
  }
  close(code?: number, reason?: string) {
    try {
      this.ws.close(code, reason);
    } catch {
      // invalid close codes (1005/1006) or already closed
      try {
        this.ws.terminate();
      } catch {
        /* ignore */
      }
    }
  }
  serializeAttachment(v: unknown) {
    this.attachment = structuredClone(v);
  }
  deserializeAttachment() {
    return this.attachment;
  }
}

export class RoomHost {
  readonly obj: PokerRoom;
  private data = new Map<string, unknown>();
  private alarmAt: number | null = null;
  private timer: NodeJS.Timeout | null = null;
  private sockets = new Set<Sock>();
  private queue: Promise<unknown> = Promise.resolve();
  private ready: Promise<unknown> = Promise.resolve();
  private readonly file: string;

  constructor(
    readonly code: string,
    dataDir: string,
    env: unknown,
    private onIdle: (host: RoomHost) => void,
  ) {
    this.file = path.join(dataDir, `${code}.json`);
    this.load();
    const ctx = {
      id: { toString: () => code, name: code },
      storage: {
        get: async (key: string) => this.data.get(key),
        put: async (key: string, value: unknown) => {
          this.data.set(key, value);
          this.flush();
        },
        delete: async (key: string) => {
          const had = this.data.delete(key);
          this.flush();
          return had;
        },
        deleteAll: async () => {
          this.data.clear();
          this.clearAlarm();
          fs.rmSync(this.file, { force: true });
        },
        getAlarm: async () => this.alarmAt,
        setAlarm: async (t: number | Date) => {
          this.armAlarm(typeof t === 'number' ? t : t.getTime());
          this.flush();
        },
        deleteAlarm: async () => {
          this.clearAlarm();
          this.flush();
        },
      },
      blockConcurrencyWhile: <T>(fn: () => Promise<T>) => {
        const p = this.ready.then(fn);
        this.ready = p.catch(() => {});
        return p;
      },
      acceptWebSocket: (sock: Sock, tags: string[] = []) => this.accept(sock, tags),
      getWebSockets: (tag?: string) => [...this.sockets].filter((s) => s.open && (!tag || s.tags.includes(tag))),
    };
    this.obj = new PokerRoom(ctx as never, env as never);
    if (this.alarmAt !== null) this.armAlarm(this.alarmAt);
  }

  /** Run a call against the room with Durable-Object-like serialisation. */
  run<T>(fn: () => T | Promise<T>): Promise<T> {
    const p = this.queue.then(() => this.ready).then(fn);
    this.queue = p.catch((e) => console.error(JSON.stringify({ msg: 'room call failed', room: this.code, error: String(e) })));
    p.finally(() => setImmediate(() => this.checkIdle())).catch(() => {});
    return p;
  }

  /** RPC-style stub used by the shared Worker fetch handler (env.ROOMS.getByName). */
  readonly stub = {
    create: (code: string, settings: object, opts?: { hostless?: boolean; name?: string }) => this.run(() => this.obj.create(code, settings, opts)),
    join: (name: string) => this.run(() => this.obj.join(name)),
    info: () => this.run(() => this.obj.info()),
    fetch: async () => new Response('WebSocket upgrades are handled by the Node server', { status: 400 }),
  };

  /** Attach an upgraded WebSocket after validating its token. */
  connect(ws: WsSocket, token: string) {
    return this.run(async () => {
      const att = this.obj.authenticate(token);
      if (!att) {
        ws.close(4001, 'invalid');
        return;
      }
      const sock = new Sock(ws);
      this.accept(sock, [socketTag(att)]);
      sock.serializeAttachment(att);
      await this.obj.onConnected();
    });
  }

  get isEmpty() {
    return this.data.size === 0 && this.sockets.size === 0 && this.alarmAt === null;
  }

  private accept(sock: Sock, tags: string[]) {
    sock.tags = tags;
    this.sockets.add(sock);
    const ws = sock.ws;
    ws.on('message', (data, isBinary) => {
      const payload = isBinary ? new Uint8Array(data as Buffer).buffer : data.toString();
      void this.run(() => this.obj.webSocketMessage(sock as never, payload as string));
    });
    ws.on('close', (code, reason) => {
      sock.open = false;
      this.sockets.delete(sock);
      void this.run(() => this.obj.webSocketClose(sock as never, code, reason.toString()));
    });
    ws.on('error', () => {
      sock.open = false;
      void this.run(() => this.obj.webSocketError(sock as never));
    });
  }

  private armAlarm(t: number) {
    this.clearAlarm();
    this.alarmAt = t;
    const fire = () => {
      const remaining = (this.alarmAt ?? 0) - Date.now();
      if (this.alarmAt === null) return;
      if (remaining > 0) {
        this.timer = setTimeout(fire, Math.min(remaining, MAX_TIMEOUT));
        return;
      }
      this.alarmAt = null;
      this.timer = null;
      void this.run(() => this.obj.alarm());
    };
    this.timer = setTimeout(fire, Math.min(Math.max(0, t - Date.now()), MAX_TIMEOUT));
  }

  private clearAlarm() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.alarmAt = null;
  }

  private load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8')) as { data: Record<string, unknown>; alarmAt: number | null };
      this.data = new Map(Object.entries(raw.data ?? {}));
      this.alarmAt = raw.alarmAt ?? null;
    } catch {
      /* new room */
    }
  }

  private flush() {
    if (this.data.size === 0) {
      fs.rmSync(this.file, { force: true });
      return;
    }
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ data: Object.fromEntries(this.data), alarmAt: this.alarmAt }));
    fs.renameSync(tmp, this.file);
  }

  private checkIdle() {
    if (this.isEmpty) this.onIdle(this);
  }
}
