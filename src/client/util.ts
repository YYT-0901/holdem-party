import { useEffect, useRef, useState } from 'react';
import { DEFAULT_SETTINGS, type RoomView, type Settings } from '../shared/protocol';

export const fmt = (n: number) => Math.round(n).toLocaleString('en-US');

export const COLORS = ['#fbbf24', '#f472b6', '#60a5fa', '#34d399', '#a78bfa', '#fb923c', '#f87171', '#2dd4bf', '#facc15', '#c084fc'];

/* ------------------------------ session ----------------------------- */

export interface Session {
  role: 'host' | 'player';
  code: string;
  token: string;
  playerId?: string;
  name?: string;
}

const KEY = 'holdem.session';
const NAME_KEY = 'holdem.name';
const SETTINGS_KEY = 'holdem.settings';

// sessionStorage keeps sessions per tab (several tabs on one computer can play);
// localStorage is the fallback so a phone that killed the tab can still reconnect.
export const loadSession = (tabOnly = false): Session | null => {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? (tabOnly ? null : localStorage.getItem(KEY)) ?? 'null');
  } catch {
    return null;
  }
};
export const saveSession = (s: Session | null) => {
  if (s) {
    sessionStorage.setItem(KEY, JSON.stringify(s));
    localStorage.setItem(KEY, JSON.stringify(s));
  } else {
    const mine = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    if (!mine || localStorage.getItem(KEY) === mine) localStorage.removeItem(KEY);
  }
};
export const loadName = () => localStorage.getItem(NAME_KEY) ?? '';
export const saveName = (n: string) => localStorage.setItem(NAME_KEY, n);
export const loadSettings = (): Settings => {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') };
  } catch {
    return DEFAULT_SETTINGS;
  }
};
export const saveSettings = (s: Settings) => localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
export const loadUseHost = () => localStorage.getItem('holdem.useHost') !== '0';
export const saveUseHost = (v: boolean) => localStorage.setItem('holdem.useHost', v ? '1' : '0');

/* -------------------------------- api ------------------------------- */

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok || data.error) throw new Error(data.error ?? `请求失败 (${res.status})`);
  return data;
}

export const createRoom = (settings: Settings, opts: { hostless?: boolean; name?: string } = {}) =>
  post<{ code: string; hostToken: string; token?: string; playerId?: string }>('/api/rooms', { settings, ...opts });
export const joinRoom = (code: string, name: string) => post<{ token: string; playerId: string }>(`/api/rooms/${code}/join`, { name });

/* ------------------------------- hooks ------------------------------ */

/** Re-render periodically and return the server-synchronised clock (ms). */
export function useServerClock(offset: number, interval = 250): number {
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), interval);
    return () => clearInterval(id);
  }, [interval]);
  return Date.now() + offset;
}

export type { RoomView };

export function useWakeLock(enabled: boolean) {
  const lock = useRef<WakeLockSentinel | null>(null);
  useEffect(() => {
    if (!enabled || !('wakeLock' in navigator)) return;
    let cancelled = false;
    const acquire = async () => {
      try {
        if (document.visibilityState === 'visible' && !lock.current) {
          lock.current = await navigator.wakeLock.request('screen');
          lock.current.addEventListener('release', () => (lock.current = null));
        }
      } catch {
        /* user gesture required or unsupported */
      }
    };
    acquire();
    const onVis = () => !cancelled && acquire();
    document.addEventListener('visibilitychange', onVis);
    document.addEventListener('pointerdown', onVis);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVis);
      document.removeEventListener('pointerdown', onVis);
      lock.current?.release().catch(() => {});
      lock.current = null;
    };
  }, [enabled]);
}

/* ------------------------------ effects ----------------------------- */

let audioCtx: AudioContext | null = null;
export function beep(freqs: number[] = [880, 1175], dur = 0.12) {
  try {
    audioCtx ??= new AudioContext();
    const ctx = audioCtx;
    if (ctx.state === 'suspended') ctx.resume();
    freqs.forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      o.type = 'sine';
      const t = ctx.currentTime + i * (dur + 0.03);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.25, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + dur + 0.02);
    });
  } catch {
    /* audio unavailable */
  }
}

export function vibrate(pattern: number | number[] = [180, 80, 180]) {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* unsupported */
  }
}

/** Unlock audio on first user interaction (mobile autoplay policy). */
export function primeAudio() {
  const once = () => {
    try {
      audioCtx ??= new AudioContext();
      audioCtx.resume();
    } catch {
      /* ignore */
    }
    window.removeEventListener('pointerdown', once);
  };
  window.addEventListener('pointerdown', once);
}

export async function enterFullscreen(orientation?: 'landscape' | 'portrait') {
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
    const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
    if (orientation && o.lock) await o.lock(orientation).catch(() => {});
  } catch {
    /* unsupported (e.g. iOS Safari) */
  }
}

/* ------------------------------ labels ------------------------------ */

export function actionLabel(a: { type: string; amount: number } | null): string {
  if (!a) return '';
  switch (a.type) {
    case 'fold':
      return '弃牌';
    case 'check':
      return '过牌';
    case 'call':
      return `跟注 ${fmt(a.amount)}`;
    case 'bet':
      return `下注 ${fmt(a.amount)}`;
    case 'raise':
      return `加注到 ${fmt(a.amount)}`;
    case 'allin':
      return `全下 ${fmt(a.amount)}`;
    case 'sb':
      return `小盲 ${fmt(a.amount)}`;
    case 'bb':
      return `大盲 ${fmt(a.amount)}`;
    default:
      return '';
  }
}

export const STREET_NAME: Record<string, string> = {
  preflop: '翻牌前',
  flop: '翻牌圈',
  turn: '转牌圈',
  river: '河牌圈',
  showdown: '摊牌',
};

/** Position names for dealt players (seat order) given button index. */
export function positionNames(ids: string[], buttonId: string, sbId: string, bbId: string): Record<string, string> {
  const n = ids.length;
  const out: Record<string, string> = {};
  const bbIdx = ids.indexOf(bbId);
  if (n === 2) {
    out[sbId] = 'BTN/SB';
    out[bbId] = 'BB';
    return out;
  }
  out[buttonId] = 'BTN';
  out[sbId] = 'SB';
  out[bbId] = 'BB';
  const rest: string[] = [];
  for (let k = 1; k < n; k++) {
    const id = ids[(bbIdx + k) % n];
    if (id === buttonId || id === sbId) break;
    rest.push(id);
  }
  const m = rest.length;
  const tail = ['CO', 'HJ', 'LJ'];
  rest.forEach((id, i) => {
    const fromEnd = m - 1 - i;
    out[id] = i === 0 ? 'UTG' : fromEnd < tail.length ? tail[fromEnd] : `UTG+${i}`;
  });
  return out;
}

export function durationText(ms: number) {
  const m = Math.floor(ms / 60000);
  const h = Math.floor(m / 60);
  return h ? `${h} 小时 ${m % 60} 分` : `${m} 分钟`;
}
