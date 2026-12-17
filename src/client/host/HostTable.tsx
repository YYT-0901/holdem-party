import { useEffect, useState } from 'react';
import type { PublicPlayer } from '../../shared/protocol';
import { PCard } from '../components';
import { HandHistory } from '../history';
import { actionLabel, COLORS, durationText, enterFullscreen, fmt, STREET_NAME, useServerClock } from '../util';
import { Stage, type HostProps } from './HostApp';

const STREET_EN: Record<string, string> = { preflop: 'PRE-FLOP', flop: 'FLOP', turn: 'TURN', river: 'RIVER', showdown: 'SHOWDOWN' };

export function HostTable({ view, send, offset }: HostProps) {
  const now = useServerClock(offset);
  const [showLog, setShowLog] = useState(false);
  const h = view.hand;
  const players = view.players;
  const n = players.length;
  const name = (id: string) => players.find((p) => p.id === id)?.name ?? '?';
  const result = h?.result ?? null;
  const toAct = h?.toActId ? players.find((p) => p.id === h.toActId) : null;

  // ellipse layout (percent of stage)
  const cx = 50,
    cy = 51,
    rx = 42,
    ry = 39;
  const pos = (i: number) => {
    const a = ((90 + (i * 360) / n) * Math.PI) / 180;
    return { a, x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) };
  };

  const callAmt = toAct && h ? Math.max(0, h.currentBet - toAct.bet) : 0;
  const remaining = h?.deadline ? Math.max(0, Math.ceil((h.deadline - now) / 1000)) : null;
  const nextIn = view.nextHandAt ? Math.max(0, Math.ceil((view.nextHandAt - now) / 1000)) : null;

  let status = '';
  if (view.paused) status = '⏸ 已暂停';
  else if (view.endAfterHand) status = nextIn !== null ? `牌局将在 ${nextIn}s 后结算` : '本手结束后结算';
  else if (view.waitingReason) status = view.waitingReason;
  else if (view.awaitingNext) status = '本手已结束 · 等待主机开始下一手';
  else if (h?.complete && !result) status = '发牌中…';

  const canDeal = view.awaitingNext && !view.paused && !view.endAfterHand;
  const deal = () => canDeal && send({ t: 'nextHand' });
  useEffect(() => {
    if (!canDeal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        send({ t: 'nextHand' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canDeal, send]);

  const board = h?.board ?? [];
  const highlight = new Set<string>();
  if (result && !result.uncontested) {
    for (const pot of result.pots) for (const w of pot.winners) result.hands[w]?.best.forEach((c) => highlight.add(c));
  }

  return (
    <Stage className="room-bg">
      <div className="felt" />

      {/* corners */}
      <div className="corner" style={{ left: 16, top: 14 }}>
        房间 <b className="tracking-wider text-amber-300">{view.code}</b> · 第 {h?.handNo ?? 0} 手 · {players.filter((p) => !p.sittingOut).length}/{n} 人在座
      </div>
      <div className="corner" style={{ right: 16, top: 14 }}>
        盲注{' '}
        <b>
          {fmt(view.settings.sb)}/{fmt(view.settings.bb)}
        </b>{' '}
        · 现金局 · {durationText(now - (view.startedAt ?? now))}
      </div>
      {status && (
        <div className="corner" style={{ left: 16, bottom: 14 }}>
          {status}
        </div>
      )}
      <div className="absolute flex gap-2" style={{ right: 16, bottom: 14, zIndex: 9 }}>
        <button className="hbtn" onClick={() => send({ t: 'pause', value: !view.paused })}>
          {view.paused ? '▶ 继续' : '⏸ 暂停'}
        </button>
        <button className="hbtn" onClick={() => setShowLog((v) => !v)}>
          📜 记录
        </button>
        <button className="hbtn" onClick={() => enterFullscreen('landscape')}>
          ⛶
        </button>
        <button
          className="hbtn"
          disabled={view.endAfterHand}
          onClick={() => {
            if (confirm('确定结束牌局并结算吗？（进行中的一手会打完）')) send({ t: 'endGame' });
          }}
        >
          🏁 {view.endAfterHand ? '即将结算' : '结束牌局'}
        </button>
      </div>

      {/* center */}
      <div className="absolute flex flex-col items-center" style={{ left: '50%', top: '50%', transform: 'translate(-50%,-50%)', zIndex: 3 }}>
        {h && (
          <div className="mb-3 rounded-full bg-black/30 px-4 py-0.5 text-sm tracking-widest text-emerald-100">
            {STREET_NAME[h.street]} {STREET_EN[h.street]}
          </div>
        )}
        <div className="flex gap-3">
          {Array.from({ length: 5 }, (_, i) => {
            const c = board[i];
            const cls = c && result && !result.uncontested ? (highlight.has(c) ? 'hl' : 'dim') : '';
            return <PCard key={c ?? `s${i}`} code={c ?? 'slot'} w={78} className={c ? `deal ${cls}` : ''} />;
          })}
        </div>
        {h && !result && (
          <div className="mt-4 flex gap-2 text-sm">
            {h.pots.length <= 1 ? (
              <span className="rounded-full bg-black/40 px-5 py-1.5 text-base">
                底池 <b className="text-lg text-amber-300">{fmt(h.totalPot)}</b>
              </span>
            ) : (
              h.pots.map((p, i) => (
                <span key={i} className="rounded-full bg-black/40 px-4 py-1.5">
                  {i === 0 ? '主池' : `边池 ${i}`} <b className="text-amber-300">{fmt(p.amount)}</b>
                </span>
              ))
            )}
          </div>
        )}
        {h && toAct && !h.complete && (
          <div className="mt-3 rounded-full bg-amber-300 px-5 py-2 text-base font-bold text-[#2a1d00] shadow-lg">
            ⏱ 轮到 {toAct.name} · {callAmt > 0 ? `跟注 ${fmt(Math.min(callAmt, toAct.stack))}` : '可过牌'} / {h.currentBet ? '加注' : '下注'} / 弃牌
            {remaining !== null && <span className="ml-2 tabular-nums">{h.usingTimeBank ? `⌛ 时间银行 ${remaining}s` : `${remaining}s`}</span>}
          </div>
        )}
        {result && (
          <div className="mt-4 flex max-w-[640px] flex-col items-center gap-1.5">
            {result.pots.map((pot, i) => (
              <div key={i} className="rounded-full bg-emerald-400 px-5 py-1.5 text-center text-base font-bold text-[#022c22] shadow-lg">
                🏆 {pot.winners.map(name).join('、')}
                {pot.winners.length > 1 ? ' 平分' : ' 赢得'}
                {result.pots.length > 1 ? (i === 0 ? '主池' : `边池 ${i}`) : '底池'} {fmt(pot.amount)}
                {!result.uncontested && pot.winners[0] && result.hands[pot.winners[0]] && <span>（{result.hands[pot.winners[0]].name}）</span>}
              </div>
            ))}
          </div>
        )}
        {canDeal && (
          <button
            className="bigbtn gold mt-5 !h-14 !w-auto px-10 !text-xl shadow-[0_0_30px_rgba(245,196,81,.45)]"
            onClick={deal}
          >
            {h ? '▶ 开始下一手' : '▶ 发牌'}
            <span className="ml-3 text-xs font-semibold opacity-60">回车 / 空格</span>
          </button>
        )}
      </div>

      {/* bets */}
      {h &&
        players.map((p, i) => {
          if (!p.bet) return null;
          const { a } = pos(i);
          return (
            <div key={`b${p.id}`} className="bet" style={{ left: `${cx + rx * 0.6 * Math.cos(a)}%`, top: `${cy + ry * 0.56 * Math.sin(a)}%` }}>
              <span className="chip" />
              {fmt(p.bet)}
            </div>
          );
        })}

      {/* seats */}
      {players.map((p, i) => (
        <Seat key={p.id} p={p} i={i} {...pos(i)} view={view} now={now} />
      ))}

      {view.paused && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/50">
          <div className="rounded-3xl bg-[#0f2133] px-10 py-6 text-center shadow-2xl">
            <div className="text-4xl font-black">⏸ 已暂停</div>
            <button className="bigbtn gold mt-5" onClick={() => send({ t: 'pause', value: false })}>
              继续游戏
            </button>
          </div>
        </div>
      )}

      {showLog && (
        <div className="absolute bottom-16 right-4 top-16 z-50 w-[480px] overflow-auto rounded-2xl border border-white/10 bg-[#0b1624]/95 p-4 text-sm shadow-2xl">
          <div className="mb-3 flex items-center justify-between">
            <b className="text-base">📜 手牌记录（最近 {view.history.length} 手）</b>
            <button className="opacity-60" onClick={() => setShowLog(false)}>
              ✕
            </button>
          </div>
          {view.history.length === 0 && <div className="opacity-50">暂无记录</div>}
          <div className="space-y-5">
            {view.history.map((e) => (
              <div key={e.handNo} className="border-b border-white/10 pb-5 last:border-none">
                <HandHistory e={e} />
              </div>
            ))}
          </div>
        </div>
      )}
    </Stage>
  );
}

function Seat({ p, i, x, y, view, now }: { p: PublicPlayer; i: number; x: number; y: number; view: HostProps['view']; now: number }) {
  const h = view.hand;
  const result = h?.result ?? null;
  const isTurn = h?.toActId === p.id;
  const won = result?.payouts[p.id] ?? 0;
  const handName = result?.hands[p.id]?.name;
  const eq = h?.equity?.[p.id];

  let pillCls = '';
  let pill = '';
  let state = '';
  if (won) {
    pillCls = 'pill-win';
    pill = `🏆 +${fmt(won)}`;
    state = 'winner';
  } else if (!p.inHand || !h) {
    state = 'out';
    if (p.leaving) pill = '离开中';
    else if (p.sittingOut) pill = '暂离';
    else if (p.stack === 0) pill = p.pendingRebuy ? '补码中' : view.settings.allowRebuy ? '待补码' : '已出局';
    else if (p.waitingForBB) pill = '等待大盲';
    else pill = h ? '下一手加入' : '等待';
  } else if (p.folded) {
    pillCls = 'pill-folded';
    pill = '弃牌';
    state = 'folded';
  } else if (handName && result) {
    pillCls = 'pill-hand';
    pill = handName;
  } else if (p.allIn) {
    pillCls = 'pill-allin';
    pill = 'ALL IN';
    state = 'allin';
  } else if (isTurn) {
    pillCls = 'pill-active';
    pill = h.usingTimeBank ? '⌛ 时间银行' : '思考中…';
    state = 'active';
  } else if (p.lastAction) {
    pillCls = 'pill-acted';
    pill = actionLabel(p.lastAction);
  } else pill = '等待';

  const role =
    h && p.inHand
      ? h.buttonId === p.id && h.sbId === p.id
        ? ['D', 'rb-d']
        : h.buttonId === p.id
          ? ['D', 'rb-d']
          : h.sbId === p.id
            ? ['SB', 'rb-sb']
            : h.bbId === p.id
              ? ['BB', 'rb-bb']
              : null
      : null;

  let timerPct = 0;
  if (isTurn && h?.deadline) {
    const total = h.usingTimeBank ? Math.max(1, (h.deadline - now) / 1000) : view.settings.actionTime;
    timerPct = h.usingTimeBank ? 100 : Math.max(0, Math.min(100, ((h.deadline - now) / 1000 / total) * 100));
  }

  const shown = p.shownCards;
  return (
    <div className={`seat ${state}`} style={{ left: `${x}%`, top: `${y}%` }}>
      {p.inHand && !p.folded && h && (
        <div className={`seat-cards ${shown ? (y < 35 ? 'sd sd-down' : 'sd') : ''}`}>
          {shown ? (
            shown.map((c) => <PCard key={c} code={c} w={36} className={highlightCls(view, p.id, c)} />)
          ) : (
            <>
              <PCard code="back" w={24} />
              <PCard code="back" w={24} />
            </>
          )}
        </div>
      )}
      <div className="box">
        <span className="seatno">#{i + 1}</span>
        <div className="flex items-center gap-2">
          <div className="av" style={{ background: COLORS[i % 10] }}>
            {p.name[0]}
          </div>
          <div className="min-w-0 text-left">
            <div className="truncate text-[15px] font-bold leading-tight">
              {p.name}
              {!p.connected && <span className="ml-1 text-xs text-rose-300">⚠</span>}
            </div>
            <div className={`text-sm font-bold tabular-nums ${p.stack === 0 ? 'text-rose-300' : 'text-amber-300'}`}>{fmt(p.stack)}</div>
          </div>
        </div>
        <div className={`pill ${pillCls}`}>{pill}</div>
        {isTurn && h?.deadline && (
          <div className={`tb ${h.usingTimeBank ? 'bank' : ''}`}>
            <i style={{ width: `${timerPct}%` }} />
          </div>
        )}
        {eq !== undefined && !result && <div className="eq">{Math.round(eq * 100)}%</div>}
      </div>
      {role && <span className={`rb ${role[1]}`}>{role[0]}</span>}
    </div>
  );
}

function highlightCls(view: HostProps['view'], id: string, card: string) {
  const r = view.hand?.result;
  if (!r || r.uncontested) return '';
  const isWinner = r.pots.some((p) => p.winners.includes(id));
  if (!isWinner) return '';
  return r.hands[id]?.best.includes(card) ? 'hl' : 'dim';
}
