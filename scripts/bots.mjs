// Join N bot players to an existing room; they ready up and play randomly.
// Usage: node scripts/bots.mjs <roomCode> [count=4] [baseUrl=http://localhost:5173] [delayMs=1200]
const [code, countArg, baseArg, delayArg] = process.argv.slice(2);
if (!/^\d{6}$/.test(code ?? '')) {
  console.error('usage: node scripts/bots.mjs <roomCode> [count] [baseUrl] [delayMs]');
  process.exit(1);
}
const BASE = baseArg ?? 'http://localhost:5173';
const COUNT = Number(countArg ?? 4);
const DELAY = Number(delayArg ?? 1200);
const NAMES = ['阿杰', '小美', '老王', 'Kevin', '莉莉', '大熊', '阿May', '老张', 'Tony', '小鱼'];

async function bot(name) {
  const r = await fetch(`${BASE}/api/rooms/${code}/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
  const j = await r.json();
  if (!r.ok) throw new Error(`${name}: ${j.error}`);
  const ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}/api/rooms/${code}/ws?token=${j.token}`);
  let pending = false;
  let readySent = false;
  const send = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.t !== 'state') return;
    const v = m.view;
    const me = v.players.find((p) => p.id === v.you.id);
    if (v.phase === 'lobby' && me && !me.ready && !readySent) {
      readySent = true;
      setTimeout(() => send({ t: 'ready', ready: true }), 300 + Math.random() * 600);
    }
    if (v.phase !== 'lobby') readySent = false;
    if (me && me.stack === 0 && !me.inHand && !me.pendingRebuy && v.settings.allowRebuy) send({ t: 'rebuy' });
    const la = v.you.legal;
    if (la && !pending) {
      pending = true;
      const handNo = v.hand.handNo;
      setTimeout(() => {
        pending = false;
        const r = Math.random();
        if (r < 0.15) send({ t: 'action', handNo, type: la.canCheck ? 'check' : 'fold' });
        else if (r < 0.8) send({ t: 'action', handNo, type: la.canCheck ? 'check' : 'call' });
        else if (la.canRaise && r < 0.97) send({ t: 'action', handNo, type: la.isBet ? 'bet' : 'raise', amount: la.minRaiseTo });
        else if (la.canRaise) send({ t: 'action', handNo, type: 'allin' });
        else send({ t: 'action', handNo, type: la.canCheck ? 'check' : 'call' });
      }, DELAY * (0.5 + Math.random()));
    }
  };
  ws.onclose = (ev) => console.log(`${name} disconnected (${ev.code})`);
  console.log(`${name} joined room ${code}`);
}

for (let i = 0; i < COUNT; i++) {
  await bot(NAMES[i % NAMES.length]).catch((e) => console.error(e.message));
}
