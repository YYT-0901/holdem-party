// End-to-end test for the hostless mode (the creator plays and controls the room).
// Usage: node scripts/e2e-hostless.mjs [baseUrl] [hands]
const BASE = process.argv[2] ?? 'http://localhost:5173';
const HANDS = Number(process.argv[3] ?? 3);
const WS_BASE = BASE.replace(/^http/, 'ws');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const fail = (m) => (failures++, console.error('❌', m));
const ok = (m) => console.log('✅', m);

async function post(path, body) {
  const r = await fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(`${path}: ${j.error}`);
  return j;
}

class Client {
  constructor(name, code, token) {
    Object.assign(this, { name, code, token, view: null, errors: [], closed: null });
  }
  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${WS_BASE}/api/rooms/${this.code}/ws?token=${this.token}`);
      this.ws = ws;
      ws.onmessage = (ev) => {
        const m = JSON.parse(ev.data);
        if (m.t === 'state') {
          this.view = m.view;
          this.onState?.(m.view);
          resolve();
        } else if (m.t === 'error') this.errors.push(m.message);
      };
      ws.onclose = (ev) => (this.closed = ev.code);
      ws.onerror = reject;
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

function autoplay(c) {
  c.onState = (v) => {
    const la = v.you.legal;
    if (la && !c.pending) {
      c.pending = true;
      const handNo = v.hand.handNo;
      setTimeout(() => {
        c.pending = false;
        if (!c.view.you.legal || c.view.hand?.handNo !== handNo) return;
        const r = Math.random();
        if (r < 0.1) c.send({ t: 'action', handNo, type: 'fold' });
        else if (r < 0.8 || !la.canRaise) c.send({ t: 'action', handNo, type: la.canCheck ? 'check' : 'call' });
        else c.send({ t: 'action', handNo, type: la.isBet ? 'bet' : 'raise', amount: la.minRaiseTo });
      }, 40);
    }
    const me = v.players.find((p) => p.id === v.you.id);
    if (me && me.stack === 0 && !me.pendingRebuy && v.phase === 'playing' && (!me.inHand || v.hand?.result)) c.send({ t: 'rebuy' });
    // whoever is owner deals the next hand
    if (v.you.isOwner && v.awaitingNext && !v.paused && !v.endAfterHand && !c.dealing && !c.noDeal) {
      c.dealing = true;
      setTimeout(() => {
        c.dealing = false;
        if (c.view.you.isOwner && c.view.awaitingNext) c.send({ t: 'nextHand' });
      }, 200);
    }
  };
}

async function main() {
  console.log(`Hostless E2E against ${BASE}`);
  try {
    await post('/api/rooms', { settings: {}, hostless: true, name: '' });
    fail('hostless room without name accepted');
  } catch {
    ok('hostless room requires a nickname');
  }
  const created = await post('/api/rooms', { settings: { buyIn: 1000, sb: 5, bb: 10, actionTime: 15, timeBank: 0 }, hostless: true, name: '房主' });
  if (!created.token || !created.playerId) throw new Error('no player token for owner');
  ok(`hostless room ${created.code} created; owner is a player`);
  const code = created.code;
  const owner = new Client('房主', code, created.token);
  await owner.connect();
  owner.view.mode === 'hostless' && owner.view.you.isOwner && owner.view.ownerId === created.playerId
    ? ok('owner view: mode=hostless, isOwner=true')
    : fail(`unexpected owner view ${JSON.stringify({ mode: owner.view.mode, you: owner.view.you })}`);

  const players = [];
  for (const n of ['阿杰', '小美', '老王']) {
    const { token } = await post(`/api/rooms/${code}/join`, { name: n });
    const c = new Client(n, code, token);
    await c.connect();
    players.push(c);
  }
  await owner.waitFor((v) => v.players.length === 4, 5000, '4 players');
  players[0].view.you.isOwner === false ? ok('joined players are not owners') : fail('joined player marked owner');

  // owner must ready last
  owner.send({ t: 'ready', ready: true });
  await sleep(300);
  owner.errors.at(-1)?.includes('其他玩家') ? ok(`owner ready blocked: ${owner.errors.at(-1)}`) : fail('owner could ready before others');
  // players cannot use controller messages
  players[0].send({ t: 'start' });
  players[0].send({ t: 'shuffleSeats' });
  await sleep(300);
  players[0].errors.length >= 2 ? ok('non-owner cannot start / shuffle') : fail('non-owner used controller messages');
  owner.send({ t: 'swap', a: owner.view.players[1].id, b: owner.view.players[2].id });
  await owner.waitFor((v) => v.players[1].name === '小美', 3000, 'owner swap');
  ok('owner can swap seats');

  for (const p of players) p.send({ t: 'ready', ready: true });
  await owner.waitFor((v) => v.players.filter((p) => p.id !== v.ownerId).every((p) => p.ready), 5000, 'others ready');
  owner.send({ t: 'ready', ready: true });
  await owner.waitFor((v) => v.phase === 'playing' && v.hand, 5000, 'game start');
  ok('owner ready → game starts immediately');
  if (!owner.view.you.hole?.length) fail('owner has no hole cards'); else ok(`owner is dealt in: ${owner.view.you.hole.join(' ')}`);

  let inv = 0;
  let someoneLeft = false;
  const check = (v) => {
    if (someoneLeft) return; // a departed player's buy-in leaves the public list while their chips may still be in the pot
    const sum = v.players.reduce((a, p) => a + p.stack, 0);
    const pot = v.hand && !v.hand.result ? v.hand.totalPot : 0;
    const exp = v.players.reduce((a, p) => a + p.buyIn, 0);
    if (sum + pot !== exp && inv++ < 3) fail(`chip invariant ${sum}+${pot}!=${exp}`);
  };
  for (const c of [owner, ...players]) {
    autoplay(c);
    const orig = c.onState;
    c.onState = (v) => {
      check(v);
      orig(v);
    };
    c.onState(c.view);
  }

  const start = owner.view.hand.handNo;
  await owner.waitFor((v) => (v.hand?.handNo ?? 0) >= start + HANDS, HANDS * 30000, `${HANDS} hands`);
  ok(`played ${HANDS} hands, owner dealt each next hand`);
  if (owner.view.hand?.log?.length >= 2) ok(`live action log present (${owner.view.hand.log.length} entries)`);
  else fail('live action log missing');

  // non-owner cannot deal / pause
  players[1].send({ t: 'pause', value: true });
  await sleep(300);
  !owner.view.paused ? ok('non-owner cannot pause') : fail('non-owner paused the game');
  owner.send({ t: 'pause', value: true });
  await owner.waitFor((v) => v.paused, 3000, 'owner pause');
  owner.send({ t: 'pause', value: false });
  await owner.waitFor((v) => !v.paused, 3000, 'owner resume');
  ok('owner can pause / resume');

  // owner leaves → ownership transfers
  const oldOwnerId = owner.view.ownerId;
  owner.onState = null;
  someoneLeft = true;
  owner.send({ t: 'leave' });
  const newOwnerView = await players[0].waitFor((v) => v.ownerId && v.ownerId !== oldOwnerId, 5000, 'owner transfer');
  const newOwner = players.find((p) => p.view.you.id === newOwnerView.ownerId);
  newOwner ? ok(`ownership transferred to ${newOwner.name}`) : fail('new owner not found among players');
  await newOwner.waitFor((v) => v.you.isOwner, 3000, 'new owner flag');

  newOwner.send({ t: 'endGame' });
  const ended = await newOwner.waitFor((v) => v.phase === 'ended', 60000, 'game end');
  const l = ended.ledger;
  const sf = l.entries.reduce((a, e) => a + e.finalStack, 0);
  const sb = l.entries.reduce((a, e) => a + e.buyIn, 0);
  sf === sb ? ok(`ledger balances ${sf} = ${sb} (incl. departed owner)`) : fail(`ledger ${sf} vs ${sb}`);
  l.entries.some((e) => e.name === '房主') ? ok('departed owner kept in ledger') : fail('departed owner missing from ledger');

  newOwner.send({ t: 'newGame' });
  await newOwner.waitFor((v) => v.phase === 'lobby', 5000, 'lobby');
  ok('new owner started a new game (lobby)');
  newOwner.send({ t: 'closeRoom' });
  await sleep(600);
  players.every((p) => p.closed === 4004) ? ok('owner closed the room for everyone') : fail(`close codes ${players.map((p) => p.closed)}`);

  console.log(failures ? `\n${failures} failure(s)` : '\nAll hostless E2E checks passed');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error('💥', e);
  process.exit(1);
});
