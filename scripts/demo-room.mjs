// Dev helper: creates a room, a robot host (auto start + auto next hand) and N bots.
// Usage: node scripts/demo-room.mjs [bots=3] [baseUrl=http://localhost:5173]
import { spawn } from 'node:child_process';

const BOTS = Number(process.argv[2] ?? 3);
const BASE = process.argv[3] ?? 'http://localhost:5173';
const r = await fetch(`${BASE}/api/rooms`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ settings: { actionTime: 30 } }) });
const { code, hostToken } = await r.json();
console.log(`ROOM ${code}  →  ${BASE}/?join=${code}`);

const ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}/api/rooms/${code}/ws?token=${hostToken}`);
let timer = null;
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.t !== 'state') return;
  const v = m.view;
  if (v.phase === 'lobby' && v.players.length > BOTS && v.players.every((p) => p.ready)) ws.send(JSON.stringify({ t: 'start' }));
  if (v.phase === 'playing' && v.awaitingNext && !v.paused && !timer) {
    timer = setTimeout(() => {
      timer = null;
      ws.send(JSON.stringify({ t: 'nextHand' }));
    }, 5000);
  }
};
spawn(process.execPath, ['scripts/bots.mjs', code, String(BOTS), BASE, '1500'], { stdio: 'inherit' });
