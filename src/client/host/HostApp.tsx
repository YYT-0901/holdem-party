import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import type { ClientMsg, RoomView } from '../../shared/protocol';
import { MIN_PLAYERS } from '../../shared/protocol';
import { COLORS, durationText, enterFullscreen, fmt, useWakeLock } from '../util';
import { SettingsForm } from '../components';
import { HostTable } from './HostTable';

export interface HostProps {
  view: RoomView;
  send: (m: ClientMsg) => void;
  offset: number;
  onExit: (reason?: string) => void;
}

function closeRoom(send: HostProps['send'], onExit: HostProps['onExit']) {
  send({ t: 'closeRoom' });
  setTimeout(() => onExit('房间已解散'), 800);
}

/** Renders a fixed-size 1280×720 design scaled to fit the screen. */
export function Stage({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const fit = () => {
      const el = ref.current?.parentElement;
      if (!el) return;
      setScale(Math.min(el.clientWidth / 1280, el.clientHeight / 720));
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  return (
    <div className={`relative h-full w-full overflow-hidden ${className}`}>
      <div
        ref={ref}
        className="absolute left-1/2 top-1/2"
        style={{ width: 1280, height: 720, transform: `translate(-50%, -50%) scale(${scale})`, transformOrigin: 'center' }}
      >
        {children}
      </div>
    </div>
  );
}

export function HostApp(props: HostProps) {
  useWakeLock(true);
  const { view } = props;
  if (view.phase === 'lobby') return <HostLobby {...props} />;
  if (view.phase === 'ended') return <HostResults {...props} />;
  return <HostTable {...props} />;
}

/* ------------------------------- lobby ------------------------------ */

function HostLobby({ view, send, onExit }: HostProps) {
  const [qr, setQr] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(view.settings);
  const joinUrl = `${location.origin}/?join=${view.code}`;
  useEffect(() => {
    QRCode.toString(joinUrl, { type: 'svg', margin: 1, width: 180, color: { dark: '#0b121b', light: '#ffffff' } }).then(setQr);
  }, [joinUrl]);

  const players = view.players;
  const allReady = players.length >= MIN_PLAYERS && players.every((p) => p.ready);
  const notReady = players.filter((p) => !p.ready).length;
  const s = view.settings;

  const clickSlot = (id: string) => {
    if (!selected) setSelected(id);
    else if (selected === id) setSelected(null);
    else {
      send({ t: 'swap', a: selected, b: id });
      setSelected(null);
    }
  };

  return (
    <Stage className="room-bg">
      <div className="grid h-full gap-5 p-8" style={{ gridTemplateColumns: '280px 1fr 280px' }}>
        <div className="hpanel flex flex-col items-center gap-3 text-center">
          <div className="text-sm tracking-widest opacity-60">房间码</div>
          <div className="text-[52px] font-black leading-none tracking-[0.1em] text-amber-300">{view.code}</div>
          <div className="mt-2 overflow-hidden rounded-xl bg-white p-1" style={{ width: 190, height: 190 }} dangerouslySetInnerHTML={{ __html: qr }} />
          <div className="text-sm opacity-70">
            手机扫码，或打开
            <br />
            <span className="font-mono text-amber-200">{location.host}</span>
            <br />
            输入房间码加入
          </div>
          <div className="flex-1" />
          <button className="hbtn w-full" onClick={() => enterFullscreen('landscape')}>
            ⛶ 全屏显示
          </button>
          <button
            className="text-xs opacity-50 underline"
            onClick={() => {
              if (confirm('确定解散房间并返回首页吗？')) closeRoom(send, onExit);
            }}
          >
            解散并退出
          </button>
        </div>

        <div className="hpanel flex min-h-0 flex-col">
          <div className="mb-3 flex items-center justify-between">
            <div className="text-lg font-bold">玩家 {players.length} / 10</div>
            <div className="flex gap-2 text-sm">
              <button className="hbtn" onClick={() => send({ t: 'shuffleSeats' })}>
                🔀 随机座位
              </button>
            </div>
          </div>
          <div className="mb-3 text-xs opacity-60">
            座位顺序 = 牌桌上顺时针顺序。点击两名玩家可交换座位，使之与大家的真实座位一致。
            {selected && <span className="ml-2 text-amber-300">已选中 1 人，再点另一人交换</span>}
          </div>
          <div className="grid grid-cols-2 gap-3">
            {Array.from({ length: 10 }, (_, i) => {
              const p = players[i];
              if (!p)
                return (
                  <div key={i} className="flex h-[74px] items-center gap-3 rounded-2xl border-[1.5px] border-dashed border-white/15 px-4 opacity-50">
                    <span className="w-6 text-sm opacity-60">#{i + 1}</span>
                    <span className="text-sm">等待加入…</span>
                  </div>
                );
              return (
                <div
                  key={p.id}
                  onClick={() => clickSlot(p.id)}
                  className={`flex h-[74px] cursor-pointer items-center gap-3 rounded-2xl border-[1.5px] px-4 transition ${
                    selected === p.id ? 'border-amber-300 bg-amber-300/15' : p.ready ? 'border-emerald-500 bg-emerald-500/10' : 'border-white/15 bg-white/5'
                  }`}
                >
                  <span className="w-6 text-sm opacity-50">#{i + 1}</span>
                  <div className="av" style={{ background: COLORS[i % 10] }}>
                    {p.name[0]}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-bold">
                      {p.name} {!p.connected && <span className="text-xs font-normal text-rose-300">⚠ 已断开</span>}
                    </div>
                    <div className={`text-sm ${p.ready ? 'text-emerald-400' : 'opacity-50'}`}>{p.ready ? '✓ 已准备' : '未准备'}</div>
                  </div>
                  <button
                    className="px-2 text-lg opacity-40 hover:opacity-100"
                    title="移出房间"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (confirm(`确定把 ${p.name} 移出房间吗？`)) send({ t: 'kick', id: p.id });
                    }}
                  >
                    ✕
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col gap-4">
          <div className="hpanel space-y-1.5 text-sm">
            <div className="mb-1 text-base font-bold">牌局设置 · 现金局</div>
            <div>买入：{fmt(s.buyIn)}</div>
            <div>
              盲注：{fmt(s.sb)} / {fmt(s.bb)}
            </div>
            <div>行动时间：{s.actionTime ? `${s.actionTime}s` : '不限'} · 时间银行 {s.timeBank}s</div>
            <div>补码：{s.allowRebuy ? '允许' : '不允许'}</div>
            <div>
              牌力提示 {s.handHint ? '开' : '关'} · 全下胜率 {s.showEquity ? '开' : '关'}
            </div>
            <button
              className="pt-1 text-sky-300"
              onClick={() => {
                setDraft(view.settings);
                setEditing(true);
              }}
            >
              修改设置 ›
            </button>
          </div>
          <div className="flex-1" />
          <div className="text-center text-sm opacity-70">
            {players.length < MIN_PLAYERS ? `至少需要 ${MIN_PLAYERS} 名玩家` : allReady ? '全员就绪！' : `还有 ${notReady} 名玩家未准备`}
          </div>
          <button className={`bigbtn !h-16 !text-xl ${allReady ? 'gold' : 'disabled-btn'}`} disabled={!allReady} onClick={() => send({ t: 'start' })}>
            开始游戏
          </button>
        </div>
      </div>

      {editing && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/70 p-10">
          <div className="app-dark w-full max-w-5xl space-y-4 rounded-3xl border border-white/10 p-6">
            <div className="text-xl font-bold">修改牌局设置</div>
            <SettingsForm value={draft} onChange={setDraft} />
            <div className="flex justify-end gap-3">
              <button className="bigbtn ghost !w-32" onClick={() => setEditing(false)}>
                取消
              </button>
              <button
                className="bigbtn gold !w-40"
                onClick={() => {
                  send({ t: 'settings', settings: draft });
                  setEditing(false);
                }}
              >
                保存
              </button>
            </div>
          </div>
        </div>
      )}
    </Stage>
  );
}

/* ------------------------------ results ----------------------------- */

function HostResults({ view, send, onExit }: HostProps) {
  const l = view.ledger;
  const name = (id: string) => l?.entries.find((e) => e.id === id)?.name ?? '?';
  return (
    <Stage className="room-bg">
      <div className="grid h-full gap-6 p-9" style={{ gridTemplateColumns: '1.3fr 1fr' }}>
        <div className="hpanel flex min-h-0 flex-col">
          <div className="mb-4 flex items-baseline justify-between">
            <div className="text-3xl font-black">🏁 牌局结束</div>
            <div className="text-sm opacity-60">
              现金局 · {durationText(l?.durationMs ?? 0)} · {l?.hands ?? 0} 手
            </div>
          </div>
          <div className="grid grid-cols-[40px_1fr_100px_100px_110px] gap-2 border-b border-white/10 pb-2 text-sm opacity-60">
            <span>#</span>
            <span>玩家</span>
            <span className="text-right">买入</span>
            <span className="text-right">剩余</span>
            <span className="text-right">净输赢</span>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {l?.entries.map((e, i) => (
              <div key={e.id} className="grid grid-cols-[40px_1fr_100px_100px_110px] items-center gap-2 border-b border-white/5 py-2.5 text-lg">
                <span className={`font-black ${i === 0 ? 'text-amber-300' : 'opacity-60'}`}>{i + 1}</span>
                <span className="font-bold">{e.name}</span>
                <span className="text-right tabular-nums opacity-80">{fmt(e.buyIn)}</span>
                <span className="text-right tabular-nums opacity-80">{fmt(e.finalStack)}</span>
                <span className={`text-right font-bold tabular-nums ${e.net > 0 ? 'text-emerald-400' : e.net < 0 ? 'text-rose-400' : ''}`}>
                  {e.net > 0 ? '+' : ''}
                  {fmt(e.net)}
                </span>
              </div>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-4">
          <div className="hpanel space-y-2">
            <div className="text-lg font-bold text-amber-300">结算建议（最少转账）</div>
            {l && l.transfers.length ? (
              l.transfers.map((t, i) => (
                <div key={i} className="flex items-center justify-between text-lg">
                  <span>
                    {name(t.from)} <span className="opacity-50">→</span> {name(t.to)}
                  </span>
                  <b className="tabular-nums">{fmt(t.amount)}</b>
                </div>
              ))
            ) : (
              <div className="opacity-60">无需结算</div>
            )}
            <div className="pt-2 text-xs opacity-50">筹码仅为娱乐记分，本应用不涉及任何真实货币。</div>
          </div>
          <div className="flex-1" />
          <div className="flex gap-3">
            <button
              className="bigbtn ghost"
              onClick={() => {
                if (confirm('确定解散房间吗？')) closeRoom(send, onExit);
              }}
            >
              解散房间
            </button>
            <button className="bigbtn gold" onClick={() => send({ t: 'newGame' })}>
              再来一局
            </button>
          </div>
        </div>
      </div>
    </Stage>
  );
}
