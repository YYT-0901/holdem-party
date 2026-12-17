import { useCallback, useEffect, useRef, useState } from 'react';
import { CLOSE_GONE, CLOSE_INVALID, CLOSE_KICKED, CLOSE_LEFT, type ClientMsg, type RoomView, type ServerMsg } from '../shared/protocol';
import type { Session } from './util';

export interface RoomConn {
  view: RoomView | null;
  connected: boolean;
  /** serverNow − clientNow (ms) */
  offset: number;
  toast: string | null;
  send: (m: ClientMsg) => void;
}

/**
 * Maintains the WebSocket to the room with automatic reconnects.
 * `onFatal` is called when the session is no longer valid (kicked, left, room gone).
 */
export function useRoom(session: Session, onFatal: (reason: string) => void): RoomConn {
  const [view, setView] = useState<RoomView | null>(null);
  const [connected, setConnected] = useState(false);
  const [offset, setOffset] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const fatalRef = useRef(onFatal);
  fatalRef.current = onFatal;
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const showToast = useCallback((m: string) => {
    setToast(m);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2600);
  }, []);

  useEffect(() => {
    let stopped = false;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ping: ReturnType<typeof setInterval> | undefined;

    const connect = () => {
      if (stopped) return;
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${location.host}/api/rooms/${session.code}/ws?token=${encodeURIComponent(session.token)}`);
      wsRef.current = ws;
      ws.onopen = () => {
        retry = 0;
        setConnected(true);
        clearInterval(ping);
        ping = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ t: 'ping' })), 25000);
      };
      ws.onmessage = (ev) => {
        let msg: ServerMsg;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (msg.t === 'state') {
          setOffset(msg.view.serverNow - Date.now());
          setView(msg.view);
        } else if (msg.t === 'error') showToast(msg.message);
      };
      ws.onclose = (ev) => {
        clearInterval(ping);
        if (wsRef.current === ws) wsRef.current = null;
        setConnected(false);
        if (stopped) return;
        const fatal: Record<number, string> = {
          [CLOSE_INVALID]: '房间不存在或登录已失效',
          [CLOSE_KICKED]: '你已被主机移出房间',
          [CLOSE_GONE]: '房间已关闭',
          [CLOSE_LEFT]: '你已离开房间',
        };
        if (fatal[ev.code]) {
          stopped = true;
          fatalRef.current(fatal[ev.code]);
          return;
        }
        retry++;
        timer = setTimeout(connect, Math.min(5000, 400 * 2 ** retry));
      };
    };

    const onVisible = () => {
      if (document.visibilityState === 'visible' && !wsRef.current && !stopped) {
        clearTimeout(timer);
        retry = 0;
        connect();
      }
    };
    connect();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      clearInterval(ping);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onVisible);
      wsRef.current?.close();
    };
  }, [session.code, session.token, showToast]);

  const send = useCallback(
    (m: ClientMsg) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
      else showToast('网络连接中，请稍候…');
    },
    [showToast],
  );

  return { view, connected, offset, toast, send };
}
