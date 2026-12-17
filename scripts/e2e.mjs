// End-to-end smoke test against a running dev server.
// Usage: node scripts/e2e.mjs [baseUrl] [hands]
const BASE = process.argv[2] ?? 'http://localhost:5173';
const HANDS = Number(process.argv[3] ?? 8);
const WS_BASE = BASE.replace(/^http/, 'ws');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
const fail = (msg) => {
  failures++;
  console.error('❌', msg);
};
const ok = (msg) => console.log('✅', msg);

async function post(path, body) {
  const r = await fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(`${path}: ${j.error}`);
  return j;
}

class Client {
  constructor(name, code, token, role) {
    Object.assign(this, { name, code, token, role, view: null, errors: [], closed: null });
  }
  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${WS_BASE}/api/rooms/${this.code}/ws?token=${this.token}`);
      this.ws = ws;
      this.closed = null;
      ws.onmessage = (ev) => {
        const m = JSON.parse(ev.data);
        if (m.t === 'state') {
          this.view = m.view;
          this.onState?.(m.view);
          resolve();
        } else if (m.t === 'error') this.errors.push(m.message);
      };
      ws.onclose = (ev) => (this.closed = ev.code);
      ws.onerror = (e) => reject(e);
    });
  }
  send(m) {
    if (this.ws.readyState === 1) this.ws.send(JSON.stringify(m));
  }
  async waitFor(pred, timeout = 30000, label = 'condition') {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      if (this.view && pred(this.view)) return this.view;
      await sleep(50);
    }
    throw new Error(`timeout waiting for ${label}`);
  }
}

const BUY_IN = 1000;

async function main() {
  console.log(`E2E against ${BASE}`);
  // bad requests
  const bad = await fetch(`${BASE}/api/rooms/12/join`, { method: 'POST', body: '{}' });
  bad.status === 400 ? ok('rejects malformed room code') : fail(`malformed code status ${bad.status}`);
  const missing = await fetch(`${BASE}/api/rooms/000001/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'x' }) });
  missing.status === 404 ? ok('unknown room → 404') : fail(`unknown room status ${missing.status}`);

  const { code, hostToken } = await post('/api/rooms', { settings: { buyIn: BUY_IN, sb: 5, bb: 10, actionTime: 15, timeBank: 0 } });
  ok(`room created ${code}`);
  const host = new Client('HOST', code, hostToken, 'host');
  await host.connect();

  const names = ['阿杰', '小美', '老王', 'Kevin'];
  const players = [];
  for (const n of names) {
    const { token } = await post(`/api/rooms/${code}/join`, { name: n });
    const c = new Client(n, code, token, 'player');
    await c.connect();
    players.push(c);
  }
  try {
    await post(`/api/rooms/${code}/join`, { name: '阿杰' });
    fail('duplicate name accepted');
  } catch {
    ok('duplicate name rejected');
  }
  await host.waitFor((v) => v.players.length === 4, 5000, '4 players in lobby');
  ok('4 players joined lobby');

  // host cannot start before ready
  host.send({ t: 'start' });
  await sleep(300);
  host.errors.length ? ok(`start blocked: ${host.errors.at(-1)}`) : fail('start allowed without ready');

  host.send({ t: 'swap', a: host.view.players[0].id, b: host.view.players[1].id });
  await host.waitFor((v) => v.players[0].name === '小美', 3000, 'seat swap');
  ok('seat swap works');

  for (const p of players) p.send({ t: 'ready', ready: true });
  await host.waitFor((v) => v.players.every((p) => p.ready), 5000, 'all ready');
  host.send({ t: 'start' });
  await host.waitFor((v) => v.phase === 'playing' && v.hand, 5000, 'game start');
  ok('game started');

  // invariants + bot behaviour
  const total = () => host.view.players.reduce((a, p) => a + p.buyIn, 0);
  let invariantErrors = 0;
  const checkInvariant = (v) => {
    const sum = v.players.reduce((a, p) => a + p.stack, 0);
    const h = v.hand;
    const expect = v.players.reduce((a, p) => a + p.buyIn, 0);
    const pot = h && !h.result ? h.totalPot : 0;
    if (sum + pot !== expect && invariantErrors++ < 5) fail(`chip invariant broken: stacks ${sum} + pot ${pot} != ${expect} (hand ${h?.handNo}, ${h?.street})`);
  };
  host.onState = (v) => {
    checkInvariant(v);
    // the host deals every next hand manually
    if (v.phase === 'playing' && v.awaitingNext && !v.paused && !v.endAfterHand && !host.dealing && !host.noDeal) {
      host.dealing = true;
      setTimeout(() => {
        host.dealing = false;
        if (host.view.awaitingNext && !host.view.paused && !host.view.endAfterHand) host.send({ t: 'nextHand' });
      }, 300);
    }
  };

  let leakErrors = 0;
  for (const p of players) {
    p.onState = (v) => {
      const h = v.hand;
      if (h && !h.complete && v.players.some((x) => x.shownCards) && leakErrors++ < 3) fail('hole cards leaked before showdown');
      if (v.you.legal && !p.pending) {
        p.pending = true;
        const handNo = h.handNo;
        setTimeout(() => {
          p.pending = false;
          const la = p.view.you.legal;
          if (!la || p.view.hand?.handNo !== handNo) return;
          const r = Math.random();
          if (r < 0.12) p.send({ t: 'action', handNo, type: 'fold' });
          else if (r < 0.7) p.send({ t: 'action', handNo, type: la.canCheck ? 'check' : 'call' });
          else if (la.canRaise && r < 0.93) {
            const to = la.minRaiseTo + Math.floor(Math.random() * Math.max(1, (la.maxRaiseTo - la.minRaiseTo) / 4));
            p.send({ t: 'action', handNo, type: la.isBet ? 'bet' : 'raise', amount: Math.min(to, la.maxRaiseTo) });
          } else if (la.canRaise) p.send({ t: 'action', handNo, type: 'allin' });
          else p.send({ t: 'action', handNo, type: la.canCheck ? 'check' : 'call' });
        }, 30 + Math.random() * 80);
      }
      const me = v.players.find((x) => x.id === v.you.id);
      if (me && me.stack === 0 && !me.inHand && !me.pendingRebuy && !p.rebuySent) {
        p.rebuySent = true;
        setTimeout(() => {
          p.send({ t: 'rebuy' });
          p.rebuySent = false;
        }, 100);
      }
    };
  }
  // the host connection sends state for each change; nudge players with their current view
  for (const p of players) p.onState(p.view);

  // hidden information: each player only sees own cards
  const p0 = players[0];
  await p0.waitFor((v) => v.you.hole.length === 2, 5000, 'hole cards');
  ok(`player sees own hole cards: ${p0.view.you.hole.join(' ')}`);
  if (JSON.stringify(host.view).match(/"hole"/)) fail('host view contains hole field');
  else ok('host view has no hole cards');

  // pre-action
  players[3].send({ t: 'preAction', value: 'check_fold' });

  // disconnect / reconnect one player mid-game
  await sleep(1500);
  const victim = players[2];
  victim.ws.close();
  await host.waitFor((v) => v.players.find((p) => p.name === victim.name && !p.connected), 5000, 'disconnect visible');
  ok('host sees disconnected player');
  await sleep(800);
  await victim.connect();
  await host.waitFor((v) => v.players.find((p) => p.name === victim.name && p.connected), 5000, 'reconnect visible');
  ok('player reconnected with same token');
  victim.onState(victim.view);

  const startHand = host.view.hand.handNo;
  await host.waitFor((v) => (v.hand?.handNo ?? 0) >= startHand + HANDS, HANDS * 25000, `${HANDS} hands`);
  ok(`played ${HANDS} hands (now #${host.view.hand.handNo})`);
  if (host.view.history.length) {
    const e = host.view.history[0];
    ok(`history #${e.handNo}: ${e.streets.length} street(s), ${e.shown.length} shown hand(s), winners ${e.winners.map((w) => w.name).join('/')}`);
    const scores = e.shown.map((s) => s.won);
    if (e.shown.length && scores[0] === 0) fail('showdown table not sorted with winner first');
  }

  // pause / resume
  host.send({ t: 'pause', value: true });
  await host.waitFor((v) => v.paused, 3000, 'pause');
  ok('paused');
  host.send({ t: 'pause', value: false });
  await host.waitFor((v) => !v.paused, 3000, 'resume');
  ok('resumed');

  // the next hand must wait for the host
  host.noDeal = true;
  const waiting = await host.waitFor((v) => v.awaitingNext, 60000, 'hand finished');
  const stuckHand = waiting.hand?.handNo;
  await sleep(8000);
  host.view.awaitingNext && host.view.hand?.handNo === stuckHand
    ? ok(`next hand waits for the host (still #${stuckHand} after 8s)`)
    : fail('next hand started without the host');
  host.noDeal = false;
  host.send({ t: 'nextHand' });
  await host.waitFor((v) => v.hand?.handNo === stuckHand + 1, 5000, 'manual next hand');
  ok('host dealt the next hand manually');

  // end game
  host.send({ t: 'endGame' });
  const ended = await host.waitFor((v) => v.phase === 'ended', 60000, 'game end');
  const l = ended.ledger;
  const sumFinal = l.entries.reduce((a, e) => a + e.finalStack, 0);
  const sumBuy = l.entries.reduce((a, e) => a + e.buyIn, 0);
  sumFinal === sumBuy ? ok(`ledger balances: ${sumFinal} = ${sumBuy}`) : fail(`ledger mismatch ${sumFinal} vs ${sumBuy}`);
  const netSum = l.entries.reduce((a, e) => a + e.net, 0);
  netSum === 0 ? ok('net sums to 0') : fail(`net sum ${netSum}`);
  const after = Object.fromEntries(l.entries.map((e) => [e.id, e.net]));
  for (const t of l.transfers) {
    after[t.from] += t.amount;
    after[t.to] -= t.amount;
  }
  Object.values(after).every((v) => v === 0) ? ok(`transfers settle all (${l.transfers.length} transfers)`) : fail('transfers do not settle');
  console.log(l.entries.map((e) => `${e.name}: ${e.net >= 0 ? '+' : ''}${e.net}`).join(', '));
  void total;

  // new game → lobby, then close room
  host.send({ t: 'newGame' });
  await host.waitFor((v) => v.phase === 'lobby', 5000, 'back to lobby');
  ok('new game resets to lobby');
  host.send({ t: 'closeRoom' });
  await sleep(500);
  host.closed === 4004 ? ok('room closed for host') : fail(`host close code ${host.closed}`);
  players.every((p) => p.closed === 4004) ? ok('room closed for players') : fail(`player close codes ${players.map((p) => p.closed)}`);

  console.log(failures ? `\n${failures} failure(s)` : '\nAll E2E checks passed');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error('💥', e);
  process.exit(1);
});
