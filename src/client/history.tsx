import { useEffect, useRef } from 'react';
import type { HistoryAction, HistoryEntry, LiveAction, RoomView } from '../shared/protocol';
import { PCard } from './components';
import { actionLabel, COLORS, fmt } from './util';

const STREET_LABEL: Record<string, string> = { preflop: '翻牌前', flop: '翻牌', turn: '转牌', river: '河牌' };

export function PosBadge({ kind, size = 20 }: { kind: 'D' | 'SB' | 'BB'; size?: number }) {
  const cls = kind === 'D' ? 'bg-white text-[#111]' : kind === 'SB' ? 'bg-sky-400 text-[#04202e]' : 'bg-amber-500 text-[#2a1600]';
  return (
    <span
      className={`inline-grid flex-none place-items-center rounded-full font-extrabold leading-none shadow ${cls}`}
      style={{ minWidth: size, height: size, fontSize: size * 0.5, padding: '0 3px' }}
      title={kind === 'D' ? '庄位' : kind === 'SB' ? '小盲' : '大盲'}
    >
      {kind}
    </span>
  );
}

function positions(e: HistoryEntry, id: string): ('D' | 'SB' | 'BB')[] {
  const out: ('D' | 'SB' | 'BB')[] = [];
  if (e.buttonId === id) out.push('D');
  if (e.sbId === id) out.push('SB');
  if (e.bbId === id) out.push('BB');
  return out;
}

export function ActionTag({ a }: { a: HistoryAction }) {
  let text = '';
  let cls = 'bg-white/10 text-slate-300';
  switch (a.type) {
    case 'fold':
      text = '弃牌';
      cls = 'bg-white/5 text-slate-500';
      break;
    case 'check':
      text = '过牌';
      break;
    case 'call':
      text = `跟注 ${fmt(a.amount)}`;
      cls = 'bg-sky-500/20 text-sky-200';
      break;
    case 'bet':
      text = `下注 ${fmt(a.amount)}`;
      cls = 'bg-amber-400/20 text-amber-200';
      break;
    case 'raise':
      text = `加注到 ${fmt(a.amount)}`;
      cls = 'bg-amber-400/20 text-amber-200';
      break;
    case 'refund':
      text = `退回 ${fmt(a.amount)}`;
      cls = 'bg-emerald-500/10 text-emerald-300/80';
      break;
    case 'sb':
    case 'bb':
      text = fmt(a.amount);
      cls = 'bg-white/10 text-slate-200';
      break;
  }
  if (a.allIn && a.type !== 'refund') {
    cls = 'bg-rose-600 text-white';
    text = `ALL IN ${a.type === 'call' || a.type === 'sb' || a.type === 'bb' ? fmt(a.amount) : text.replace(/^\D+/, '')}`;
  }
  return <span className={`rounded-md px-1.5 py-0.5 text-[12px] font-semibold tabular-nums ${cls}`}>{text}</span>;
}

function ActionChip({ a }: { a: HistoryAction }) {
  const blind = a.type === 'sb' || a.type === 'bb';
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] py-1 pl-1.5 pr-1 ${a.type === 'fold' ? 'opacity-60' : ''}`}>
      {blind && <PosBadge kind={a.type === 'sb' ? 'SB' : 'BB'} size={18} />}
      <span className="text-[13px]">{a.name}</span>
      <ActionTag a={a} />
    </span>
  );
}

/** Pretty rendering of one finished hand (host log panel & player review). */
export function HandHistory({ e, meId }: { e: HistoryEntry; meId?: string }) {
  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <b className="text-base">第 {e.handNo} 手</b>
          <span className="text-xs opacity-60">底池 {fmt(e.pot)}</span>
        </div>
        <div className="flex gap-1">
          {Array.from({ length: 5 }, (_, i) => (
            <PCard key={e.board[i] ?? `s${i}`} code={e.board[i] ?? 'slot'} w={24} />
          ))}
        </div>
      </div>

      {e.streets.map((st) => (
        <div key={st.street} className="rounded-xl border border-white/5 bg-white/[0.03] p-2">
          <div className="mb-1.5 flex items-center gap-2">
            <span className="rounded-full bg-emerald-700/50 px-2 py-0.5 text-[11px] font-bold tracking-wider text-emerald-100">{STREET_LABEL[st.street]}</span>
            <div className="flex gap-1">
              {st.cards.map((c) => (
                <PCard key={c} code={c} w={20} />
              ))}
            </div>
          </div>
          {st.actions.length ? (
            <div className="flex flex-wrap gap-1.5">
              {st.actions.map((a, i) => (
                <ActionChip key={i} a={a} />
              ))}
            </div>
          ) : (
            <div className="text-xs opacity-40">无人行动（全下后自动发牌）</div>
          )}
        </div>
      ))}

      {e.shown.length > 0 ? (
        <ShowdownTable e={e} meId={meId} />
      ) : (
        <div className="rounded-xl bg-emerald-500/10 px-3 py-2 text-sm text-emerald-300">
          🏆 {e.winners.map((w) => `${w.name} 赢得 ${fmt(w.amount)}`).join('、')}
          <span className="ml-1 text-xs opacity-70">· 其他玩家弃牌</span>
        </div>
      )}
    </div>
  );
}

/** Showdown hands as a table: name | hole cards | hand, best hand first. */
export function ShowdownTable({ e, meId, compact = false }: { e: HistoryEntry; meId?: string; compact?: boolean }) {
  const cols = compact ? 'grid-cols-[minmax(0,1.2fr)_56px_minmax(0,1fr)]' : 'grid-cols-[minmax(0,1.3fr)_64px_minmax(0,1fr)]';
  return (
    <div className="overflow-hidden rounded-xl border border-white/10">
      <div className={`grid ${cols} items-center gap-x-3 bg-white/[0.06] px-3 py-1.5 text-[11px] opacity-70`}>
        <span>玩家</span>
        <span>手牌</span>
        <span>牌型</span>
      </div>
      {e.shown.map((s, i) => (
        <div key={s.id} className={`grid ${cols} items-center gap-x-3 border-t border-white/5 px-3 ${compact ? 'py-1.5' : 'py-2'} ${s.won > 0 ? 'bg-emerald-500/10' : ''}`}>
          <div className="flex min-w-0 items-center gap-1.5">
            <span className={`w-4 text-xs font-black ${i === 0 ? 'text-amber-300' : 'opacity-50'}`}>{i + 1}</span>
            <span className={`truncate text-sm ${s.id === meId ? 'font-bold text-sky-200' : ''}`}>{s.name}</span>
            {!compact &&
              positions(e, s.id).map((k) => (
                <PosBadge key={k} kind={k} size={16} />
              ))}
            {s.won > 0 && <span className="whitespace-nowrap text-xs font-bold text-emerald-300">+{fmt(s.won)}</span>}
          </div>
          <div className="flex gap-1">
            {s.cards.map((c) => (
              <PCard key={c} code={c} w={compact ? 24 : 28} />
            ))}
          </div>
          <span className={`text-sm ${s.won > 0 ? 'font-bold text-amber-300' : 'opacity-80'}`}>{s.hand}</span>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Compact table overview for hostless rooms (no big screen)          */
/* ------------------------------------------------------------------ */

export function TableStrip({ view, meId }: { view: RoomView; meId: string }) {
  const h = view.hand;
  const result = h?.result ?? null;
  return (
    <div className="flex gap-1.5 overflow-x-auto pb-1 pt-2">
      {view.players.map((p, i) => {
        const isTurn = !!h && h.toActId === p.id && !h.complete;
        const won = result?.payouts[p.id] ?? 0;
        const eq = h?.equity?.[p.id];
        let status = '';
        let cls = 'text-slate-300';
        if (won) {
          status = `+${fmt(won)}`;
          cls = 'text-emerald-300 font-bold';
        } else if (!p.inHand || !h) {
          status = p.sittingOut ? '暂离' : p.stack === 0 ? '待补码' : p.waitingForBB ? '等大盲' : '下手加入';
          cls = 'text-slate-500';
        } else if (p.folded) {
          status = '弃牌';
          cls = 'text-slate-500';
        } else if (p.allIn) {
          status = 'ALL IN';
          cls = 'text-rose-300 font-bold';
        } else if (isTurn) {
          status = '思考中…';
          cls = 'text-amber-300 font-bold';
        } else if (p.lastAction) {
          status = actionLabel(p.lastAction);
          cls = 'text-sky-200';
        } else status = '等待';
        const roles: ('D' | 'SB' | 'BB')[] = [];
        if (h && p.inHand) {
          if (h.buttonId === p.id) roles.push('D');
          if (h.sbId === p.id) roles.push('SB');
          if (h.bbId === p.id) roles.push('BB');
        }
        return (
          <div
            key={p.id}
            className={`relative w-[78px] flex-none rounded-xl border px-2 pb-1.5 pt-1.5 ${
              isTurn ? 'border-amber-300 bg-amber-300/10' : p.id === meId ? 'border-sky-400/60 bg-sky-500/10' : 'border-white/10 bg-white/[0.04]'
            } ${p.folded || !p.inHand ? 'opacity-60' : ''}`}
          >
            <div className="absolute -top-2 right-1 flex gap-0.5">
              {roles.map((k) => (
                <PosBadge key={k} kind={k} size={15} />
              ))}
            </div>
            <div className="flex items-center gap-1">
              <span className="grid h-4 w-4 flex-none place-items-center rounded-full text-[9px] font-extrabold text-[#0b121b]" style={{ background: COLORS[i % 10] }}>
                {p.name[0]}
              </span>
              <span className="truncate text-[12px] font-semibold">{p.id === meId ? '我' : p.name}</span>
              {!p.connected && <span className="text-[10px] text-rose-300">⚠</span>}
            </div>
            <div className="text-[12px] font-bold tabular-nums text-amber-300">{fmt(p.stack)}</div>
            <div className={`truncate text-[11px] ${cls}`}>{status}</div>
            {eq !== undefined && !result && <div className="text-[11px] font-bold text-sky-300">胜率 {Math.round(eq * 100)}%</div>}
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Live action feed for the current hand (player phone)               */
/* ------------------------------------------------------------------ */

const STREETS = ['preflop', 'flop', 'turn', 'river'] as const;

/** Every action of the current hand, one row per action; newest at the bottom (auto-scrolls). */
export function ActionFeed({ view, meId }: { view: RoomView; meId: string }) {
  const h = view.hand;
  const ref = useRef<HTMLDivElement>(null);
  const log: LiveAction[] = h?.log ?? [];
  const board = h?.board ?? [];
  const toAct = h?.toActId && !h.complete ? view.players.find((p) => p.id === h.toActId) : null;

  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [log.length, board.length, toAct?.id, h?.handNo]);

  if (!h) return <div className="flex h-full items-center justify-center text-xs opacity-40">本手的操作记录会显示在这里</div>;

  const seatOf = (id: string) => view.players.findIndex((p) => p.id === id);
  const streetCards: Record<string, string[]> = { preflop: [], flop: board.slice(0, 3), turn: board.slice(3, 4), river: board.slice(4, 5) };
  const reached = (st: (typeof STREETS)[number]) => st === 'preflop' || streetCards[st].length > 0;

  return (
    <div ref={ref} className="h-full overflow-y-auto overscroll-contain rounded-2xl border border-white/10 bg-[#0d1a29] px-2.5 pb-2">
      {STREETS.filter((st) => reached(st) || log.some((a) => a.street === st)).map((st) => {
        const actions = log.filter((a) => a.street === st);
        return (
          <div key={st}>
            <div className="sticky top-0 z-[1] -mx-2.5 mb-1 flex items-center gap-2 bg-[#0d1a29] px-2.5 pb-1 pt-1.5 shadow-[0_6px_8px_-6px_rgba(0,0,0,.6)]">
              <span className="rounded-full bg-emerald-700/60 px-2 py-0.5 text-[11px] font-bold tracking-wider text-emerald-100">{STREET_LABEL[st]}</span>
              <div className="flex gap-1">
                {streetCards[st].map((c) => (
                  <PCard key={c} code={c} w={18} />
                ))}
              </div>
              <div className="h-px flex-1 bg-white/10" />
            </div>
            {actions.length === 0 && st !== 'preflop' && h.complete && <div className="py-1 text-center text-[11px] opacity-40">全下后自动发牌</div>}
            {actions.map((a, i) => {
              const seat = seatOf(a.id);
              const mine = a.id === meId;
              const blind = a.type === 'sb' || a.type === 'bb';
              return (
                <div
                  key={`${st}-${i}`}
                  className={`flex items-center gap-2 rounded-lg px-1.5 py-1 ${mine ? 'bg-sky-500/10' : ''} ${a.type === 'fold' ? 'opacity-55' : ''}`}
                >
                  <span
                    className="grid h-5 w-5 flex-none place-items-center rounded-full text-[10px] font-extrabold text-[#0b121b]"
                    style={{ background: seat >= 0 ? COLORS[seat % 10] : '#64748b' }}
                  >
                    {a.name[0]}
                  </span>
                  <span className={`min-w-0 flex-1 truncate text-[13px] ${mine ? 'font-bold text-sky-200' : ''}`}>
                    {a.name}
                    {mine && <span className="ml-1 text-[11px] font-normal opacity-60">(我)</span>}
                  </span>
                  {blind && <PosBadge kind={a.type === 'sb' ? 'SB' : 'BB'} size={18} />}
                  <ActionTag a={a} />
                </div>
              );
            })}
          </div>
        );
      })}
      {toAct && !view.paused && (
        <div className={`flex items-center gap-2 rounded-lg px-1.5 py-1 ${toAct.id === meId ? 'bg-amber-300/15' : ''}`}>
          <span className="grid h-5 w-5 flex-none place-items-center">
            <span className="h-2 w-2 animate-pulse rounded-full bg-amber-300" />
          </span>
          <span className="flex-1 text-[13px] text-amber-200">{toAct.id === meId ? '轮到你行动…' : `${toAct.name} 思考中…`}</span>
        </div>
      )}
    </div>
  );
}
