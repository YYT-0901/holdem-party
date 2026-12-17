import { useCallback, useState } from 'react';
import { Home, HostSetup, JoinScreen } from './screens';
import { loadSession, saveSession, type Session } from './util';
import { useRoom } from './useRoom';
import { OfflineBanner, RotateHint, Toast } from './components';
import { HostApp } from './host/HostApp';
import { PlayerApp } from './player/PlayerApp';

type Screen = 'home' | 'hostSetup' | 'join';

function initialJoinCode(): string {
  const p = new URLSearchParams(location.search);
  const c = p.get('join') ?? '';
  return /^\d{6}$/.test(c) ? c : '';
}

export default function App() {
  const [joinCode] = useState(initialJoinCode);
  // A join link (QR code) always leads to the join screen unless this tab is already a player in that room.
  const [session, setSession] = useState<Session | null>(() => {
    if (!joinCode) return loadSession();
    const s = loadSession(true);
    return s && s.role === 'player' && s.code === joinCode ? s : null;
  });
  const [screen, setScreen] = useState<Screen>(joinCode ? 'join' : 'home');
  const [notice, setNotice] = useState<string | null>(null);

  const start = (s: Session) => {
    saveSession(s);
    setSession(s);
    if (location.search) history.replaceState(null, '', location.pathname);
  };
  const leave = useCallback((reason?: string) => {
    saveSession(null);
    setSession(null);
    setScreen('home');
    setNotice(reason ?? null);
  }, []);

  if (session) return <Room key={session.token} session={session} onLeave={leave} />;
  if (screen === 'hostSetup') return <HostSetup onBack={() => setScreen('home')} onCreated={start} />;
  if (screen === 'join') return <JoinScreen initialCode={joinCode} onBack={() => setScreen('home')} onJoined={start} />;
  return (
    <Home
      notice={notice}
      onCreate={() => {
        setNotice(null);
        setScreen('hostSetup');
      }}
      onJoin={() => {
        setNotice(null);
        setScreen('join');
      }}
    />
  );
}

function Room({ session, onLeave }: { session: Session; onLeave: (reason?: string) => void }) {
  const conn = useRoom(session, onLeave);
  const isHost = session.role === 'host';
  return (
    <div className={`h-full ${isHost ? 'need-landscape' : 'need-portrait'}`}>
      <RotateHint to={isHost ? 'landscape' : 'portrait'} />
      <OfflineBanner connected={conn.connected || !conn.view} />
      <Toast text={conn.toast} />
      {!conn.view ? (
        <div className="app-dark flex h-full flex-col items-center justify-center gap-4">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-amber-300 border-t-transparent" />
          <div className="text-sm opacity-70">正在连接房间 {session.code}…</div>
          <button className="text-xs underline opacity-50" onClick={() => onLeave()}>
            返回首页
          </button>
        </div>
      ) : isHost ? (
        <HostApp view={conn.view} send={conn.send} offset={conn.offset} onExit={onLeave} />
      ) : (
        <PlayerApp view={conn.view} send={conn.send} offset={conn.offset} onExit={onLeave} />
      )}
    </div>
  );
}
