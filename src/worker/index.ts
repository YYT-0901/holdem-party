import { PokerRoom } from './room';

export { PokerRoom };

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

function randomCode(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(100000 + (buf[0] % 900000));
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    const parts = url.pathname.split('/').filter(Boolean); // ["api","rooms",code?,action?]
    if (parts[0] !== 'api') return new Response('Not found', { status: 404 });

    try {
      // POST /api/rooms → create a room
      if (parts[1] === 'rooms' && parts.length === 2 && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as { settings?: object; hostless?: boolean; name?: string };
        for (let attempt = 0; attempt < 8; attempt++) {
          const code = randomCode();
          const res = await env.ROOMS.getByName(code).create(code, body.settings ?? {}, { hostless: !!body.hostless, name: body.name });
          if ('hostToken' in res) return json({ code, ...res });
          if (res.error !== 'exists') return json(res, 400);
        }
        return json({ error: '创建房间失败，请重试' }, 503);
      }

      if (parts[1] === 'rooms' && parts[2]) {
        const code = parts[2];
        if (!/^\d{6}$/.test(code)) return json({ error: '房间码应为 6 位数字' }, 400);
        const stub = env.ROOMS.getByName(code);

        // GET /api/rooms/:code
        if (parts.length === 3 && request.method === 'GET') return json(await stub.info());

        // POST /api/rooms/:code/join
        if (parts[3] === 'join' && request.method === 'POST') {
          const body = (await request.json().catch(() => ({}))) as { name?: string };
          const res = await stub.join(body.name ?? '');
          if ('error' in res) return json(res, res.error === '房间不存在' ? 404 : 409);
          return json(res);
        }

        // GET /api/rooms/:code/ws?token=...
        if (parts[3] === 'ws') {
          if (request.headers.get('Upgrade') !== 'websocket') return json({ error: 'Expected WebSocket' }, 426);
          return stub.fetch(request);
        }
      }
      return json({ error: 'Not found' }, 404);
    } catch (e) {
      console.error(JSON.stringify({ msg: 'request failed', path: url.pathname, error: String(e) }));
      return json({ error: '服务器错误' }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
