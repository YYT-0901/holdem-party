import { useEffect, useMemo, useRef, useState } from 'react';
import { parseCard } from '../../shared/cards';
import { describeAny } from '../../shared/evaluator';
import type { ClientMsg, PreAction, PublicPlayer, RoomView } from '../../shared/protocol';
import QRCode from 'qrcode';
import { PCard, SettingsForm } from '../components';
import { ActionFeed, HandHistory, ShowdownTable, TableStrip } from '../history';
import { beep, COLORS, fmt, positionNames, STREET_NAME, useServerClock, useWakeLock, vibrate } from '../util';

interface Props {
  view: RoomView;
  send: (m: ClientMsg) => void;
  offset: number;
  onExit: (reason?: string) => void;
}

export function PlayerApp(props: Props) {
  useWakeLock(true);
  const { view } = props;
  if (view.phase === 'lobby') return <PlayerLobby {...props} />;
  if (view.phase === 'ended') return <PlayerResults {...props} />;
  return <PlayerGame {...props} />;
}

const meOf = (view: RoomView) => (view.you.role === 'player' ? view.you : null);

/* ------------------------------- lobby ------------------------------ */

function PlayerLobby({ view, send, onExit }: Props) {
  const me = meOf(view)!;
  const self = view.players.find((p) => p.id === me.id);
  const ready = !!self?.ready;
  const owner = me.isOwner;
  const ctrl = controllerName(view);
  const [selected, setSelected] = useState<string | null>(null);
  const [showQr, setShowQr] = useState(true);
  const [qr, setQr] = useState('');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(view.settings);
  const joinUrl = `${location.origin}/?join=${view.code}`;
  useEffect(() => {
    if (!owner) return;
    QRCode.toString(joinUrl, { type: 'svg', margin: 1, width: 160, color: { dark: '#0b121b', light: '#ffffff' } }).then(setQr);
  }, [joinUrl, owner]);

  const others = view.players.filter((p) => p.id !== me.id);
  const othersReady = others.filter((p) => p.ready).length;
  const canStart = owner && others.length >= 1 && othersReady === others.length;

  const tapPlayer = (id: string) => {
    if (!owner) return;
    if (!selected) setSelected(id);
    else if (selected === id) setSelected(null);
    else {
      send({ t: 'swap', a: selected, b: id });
      setSelected(null);
    }
  };

  return (
    <div className="app-dark relative flex h-full flex-col px-5 pb-6 pt-5">
      <div className="flex items-center justify-between text-sm opacity-70">
        <span>{owner ? '👑 你是房主' : '房间'}</span>
        <button
          onClick={() => {
            if (owner) {
              if (confirm('确定解散房间吗？所有玩家都会退出。')) closeRoom(send, onExit);
            } else if (confirm('确定离开房间吗？')) send({ t: 'leave' });
          }}
        >
          {owner ? '解散房间' : '离开'}
        </button>
      </div>
      <div className="mt-1 text-center text-4xl font-black tracking-[0.25em]">{view.code}</div>
      <div className="mt-1 text-center text-xs opacity-60">
        {view.players.length} / 10 人 · 现金局 · 盲注 {view.settings.sb}/{view.settings.bb} · 买入 {fmt(view.settings.buyIn)}
      </div>

      {owner && (
        <div className="mt-3 flex flex-none flex-col items-center gap-2">
          {showQr && qr && <div className="overflow-hidden rounded-xl bg-white p-1" style={{ width: 150, height: 150 }} dangerouslySetInnerHTML={{ __html: qr }} />}
          <div className="flex gap-2 text-xs">
            <button className="rounded-full bg-white/10 px-3 py-1" onClick={() => setShowQr((v) => !v)}>
              {showQr ? '收起二维码' : '显示二维码'}
            </button>
            <button className="rounded-full bg-white/10 px-3 py-1" onClick={() => send({ t: 'shuffleSeats' })}>
              🔀 随机座位
            </button>
            <button
              className="rounded-full bg-white/10 px-3 py-1"
              onClick={() => {
                setDraft(view.settings);
                setEditing(true);
              }}
            >
              ⚙ 设置
            </button>
          </div>
          <div className="text-center text-[11px] opacity-50">
            让朋友扫码或输入房间码加入 · 点两名玩家可交换座位
            {selected && <span className="ml-1 text-amber-300">（已选中 1 人）</span>}
          </div>
        </div>
      )}

      <div className="mt-3 min-h-0 flex-1 overflow-auto rounded-2xl border border-white/10 bg-white/5 px-3 py-1">
        {view.players.map((p, i) => (
          <div
            key={p.id}
            onClick={() => tapPlayer(p.id)}
            className={`flex items-center gap-3 border-b border-white/5 py-2.5 last:border-none ${owner ? 'cursor-pointer' : ''} ${selected === p.id ? '-mx-3 bg-amber-300/15 px-3' : ''}`}
          >
            <span className="w-6 text-xs opacity-40">#{i + 1}</span>
            <div className="av !h-7 !w-7 !text-xs" style={{ background: COLORS[i % 10] }}>
              {p.name[0]}
            </div>
            <span className={`min-w-0 flex-1 truncate text-sm ${p.id === me.id ? 'font-bold' : ''}`}>
              {p.name}
              {p.id === view.ownerId && <span className="ml-1 rounded bg-amber-400/20 px-1 text-[10px] text-amber-300">房主</span>}
              {p.id === me.id && <span className="ml-1 text-xs opacity-50">(我)</span>}
              {!p.connected && <span className="ml-1 text-xs text-rose-300">⚠</span>}
            </span>
            {p.id === view.ownerId ? (
              <span className="text-xs opacity-40">最后准备</span>
            ) : p.ready ? (
              <span className="text-xs font-semibold text-emerald-400">✓ 已准备</span>
            ) : (
              <span className="text-xs opacity-40">未准备</span>
            )}
            {owner && p.id !== me.id && (
              <button
                className="px-1 text-base opacity-40"
                onClick={(e) => {
                  e.stopPropagation();
                  if (confirm(`确定把 ${p.name} 移出房间吗？`)) send({ t: 'kick', id: p.id });
                }}
              >
                ✕
              </button>
            )}
          </div>
        ))}
      </div>

      {owner ? (
        <>
          <div className="mb-3 mt-4 text-center text-xs opacity-60">
            {others.length === 0 ? '等待其他玩家加入…' : canStart ? '所有人都准备好了，点击开始！' : `等待其他玩家准备（${othersReady}/${others.length}）`}
          </div>
          <button className={`bigbtn ${canStart ? 'gold' : 'disabled-btn'}`} disabled={!canStart} onClick={() => send({ t: 'ready', ready: true })}>
            准备并开始游戏
          </button>
        </>
      ) : (
        <>
          <div className="mb-3 mt-4 text-center text-xs opacity-60">{ready ? `等待其他玩家准备，${ctrl}将开始游戏…` : '准备好了就点下方按钮'}</div>
          <button className={`bigbtn ${ready ? 'ghost' : 'gold'}`} onClick={() => send({ t: 'ready', ready: !ready })}>
            {ready ? '取消准备' : '准 备'}
          </button>
        </>
      )}

      {editing && (
        <div className="absolute inset-0 z-50 flex flex-col bg-[#0b1624] p-4">
          <div className="mb-3 flex items-center justify-between">
            <b className="text-lg">牌局设置</b>
            <button className="rounded-full bg-white/10 px-3 py-1 text-sm" onClick={() => setEditing(false)}>
              取消
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            <SettingsForm value={draft} onChange={setDraft} />
          </div>
          <button
            className="bigbtn gold mt-3 flex-none"
            onClick={() => {
              send({ t: 'settings', settings: draft });
              setEditing(false);
            }}
          >
            保存
          </button>
        </div>
      )}
    </div>
  );
}

/** Who controls the room, for status texts. */
const controllerName = (view: RoomView) => (view.mode === 'hostless' ? '房主' : '主机');

function closeRoom(send: Props['send'], onExit: Props['onExit']) {
  send({ t: 'closeRoom' });
  setTimeout(() => onExit('房间已解散'), 800);
}

/* -------------------------------- game ------------------------------ */

function PlayerGame({ view, send, offset }: Props) {
  const now = useServerClock(offset);
  const me = meOf(view)!;
  const self = view.players.find((p) => p.id === me.id) as PublicPlayer | undefined;
  const h = view.hand;
  const legal = me.legal;
  const [peek, setPeek] = useState(false);
  const [lockOpen, setLockOpen] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [menu, setMenu] = useState(false);
  const [review, setReview] = useState(false);
  const open = peek || lockOpen;

  // turn notification
  const wasTurn = useRef(false);
  useEffect(() => {
    const turn = !!legal;
    if (turn && !wasTurn.current) {
      vibrate();
      beep();
    }
    if (!turn) setSheet(false);
    wasTurn.current = turn;
  }, [legal]);

  // reset peek lock on new hand
  const handNo = h?.handNo;
  useEffect(() => {
    setLockOpen(false);
    setSheet(false);
  }, [handNo]);

  if (!self) return null;
  const inHand = self.inHand && !!h;
  const hole = me.hole;
  const board = h?.board ?? [];
  const hint = view.settings.handHint && hole.length === 2 ? describeAny([...hole, ...board].map(parseCard)) : '';
  const dealtIds = view.players.filter((p) => p.inHand).map((p) => p.id);
  const posName = h && inHand ? positionNames(dealtIds, h.buttonId, h.sbId, h.bbId)[self.id] : '';
  const toActName = h?.toActId ? view.players.find((p) => p.id === h.toActId)?.name : null;
  const result = h?.result ?? null;
  const won = result?.payouts[self.id] ?? 0;
  const myHandName = result?.hands[self.id]?.name;
  const remaining = h?.deadline ? Math.max(0, (h.deadline - now) / 1000) : null;
  const callNeed = h && inHand ? Math.max(0, Math.min(h.currentBet - self.bet, self.stack)) : 0;

  const act = (type: 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'allin', amount?: number) => {
    if (!h) return;
    send({ t: 'action', handNo: h.handNo, type, amount });
    setSheet(false);
  };
  const setPre = (v: PreAction) => send({ t: 'preAction', value: me.preAction === v ? null : v });

  const handOver = !!result && !view.paused;
  const ctrl = controllerName(view);
  const lastEntry = h && view.history[0]?.handNo === h.handNo ? view.history[0] : null;
  const net = self.stack - self.buyIn;
  const myResultHand = result?.hands[self.id];
  const winnerLines = result
    ? result.pots.map((pot, i) => ({
        label: result.pots.length > 1 ? (i === 0 ? '主池' : `边池 ${i}`) : '底池',
        names: pot.winners.map((id) => view.players.find((p) => p.id === id)?.name ?? '?').join('、'),
        amount: pot.amount,
        hand: !result.uncontested ? (result.hands[pot.winners[0]]?.name ?? '') : '',
      }))
    : [];

  /* --------- bottom area by state --------- */
  let bottom: React.ReactNode = null;
  let statusLine: React.ReactNode = null;
  if (view.paused) {
    statusLine = <span>⏸ {controllerName(view)}已暂停牌局</span>;
  } else if (legal) {
    const pct = remaining !== null && view.settings.actionTime ? Math.min(100, (remaining / (h!.usingTimeBank ? Math.max(remaining, 1) : view.settings.actionTime)) * 100) : 100;
    statusLine = (
      <div className="w-full">
        <div className="mb-1 flex justify-between text-sm font-bold text-amber-300">
          <span>轮到你了！</span>
          {remaining !== null && <span className="tabular-nums">{h!.usingTimeBank ? `⌛ 时间银行 ${Math.ceil(remaining)}s` : `${Math.ceil(remaining)}s`}</span>}
        </div>
        <div className={`turnbar ${h!.usingTimeBank ? 'bank' : ''}`}>
          <i style={{ width: `${pct}%` }} />
        </div>
      </div>
    );
    const callIsAllIn = legal.callAmount > 0 && legal.callAmount >= legal.stack;
    bottom = (
      <div className="flex gap-2">
        <button className="abtn b-fold" onClick={() => act('fold')}>
          弃牌
        </button>
        {legal.canCheck ? (
          <button className="abtn b-call" onClick={() => act('check')}>
            过牌
          </button>
        ) : (
          <button className="abtn b-call" onClick={() => act('call')}>
            {callIsAllIn ? '全下' : '跟注'}
            <small>{fmt(legal.callAmount)}</small>
          </button>
        )}
        {legal.canRaise && (
          <button className="abtn b-raise" onClick={() => setSheet(true)}>
            {legal.isBet ? '下注' : '加注'}
            <small>{legal.minRaiseTo >= legal.maxRaiseTo ? '全下' : `最小 ${fmt(legal.minRaiseTo)}`}</small>
          </button>
        )}
      </div>
    );
  } else if (inHand && self.folded) {
    statusLine = <span className="opacity-70">你已弃牌，等待本手结束</span>;
  } else if (inHand && self.allIn && !h!.complete) {
    statusLine = <span>你已全下 · 无需再操作</span>;
  } else if (inHand && !h!.complete) {
    statusLine = (
      <span>
        <span className="mr-1 inline-block h-2 w-2 animate-pulse rounded-full bg-amber-300" />
        等待 <b>{toActName}</b> 行动…
      </span>
    );
    bottom = (
      <div className="space-y-2">
        <div className="text-xs opacity-50">预操作（轮到你时自动执行）</div>
        <div className="grid grid-cols-2 gap-2">
          <button className={`pre ${me.preAction === 'check_fold' ? 'on' : ''}`} onClick={() => setPre('check_fold')}>
            <i />
            过牌/弃牌
          </button>
          <button className={`pre ${me.preAction === 'call_any' ? 'on' : ''}`} onClick={() => setPre('call_any')}>
            <i />
            {callNeed > 0 ? `跟注 ${fmt(callNeed)}+` : '跟任何注'}
          </button>
        </div>
        <button className={`pre w-full ${me.preAction === 'check' ? 'on' : ''}`} onClick={() => setPre('check')}>
          <i />
          过牌（有人下注则取消）
        </button>
      </div>
    );
  } else if (result || h?.complete) {
    const winnerText = result
      ? result.pots
          .map((pot) => {
            const names = pot.winners.map((id) => view.players.find((p) => p.id === id)?.name ?? '?').join('、');
            const hn = !result.uncontested ? result.hands[pot.winners[0]]?.name : '';
            return `${names} 赢得 ${fmt(pot.amount)}${hn ? `（${hn}）` : ''}`;
          })
          .join('；')
      : '';
    statusLine = result ? (
      won > 0 ? (
        <span className="font-bold text-emerald-300">本手赢得 +{fmt(won)}</span>
      ) : (
        <span className="opacity-80">
          {winnerText}
          {myHandName ? <span className="block text-xs opacity-60">你的牌：{myHandName}</span> : null}
        </span>
      )
    ) : (
      <span>发牌中…</span>
    );
  }
  if (!inHand || (h?.complete && !legal)) {
    // between hands / not dealt in
    if (self.sittingOut) {
      statusLine = <span className="opacity-80">你处于暂离状态，不会被发牌</span>;
      bottom = (
        <button className="bigbtn gold" onClick={() => send({ t: 'sitOut', value: false })}>
          回到牌桌
        </button>
      );
    } else if (self.stack === 0 && !inHand) {
      statusLine = <span className="text-rose-300">筹码已输光</span>;
      bottom = view.settings.allowRebuy ? (
        self.pendingRebuy ? (
          <div className="text-center text-sm opacity-70">补码申请已提交，下一手生效</div>
        ) : (
          <button className="bigbtn gold" onClick={() => send({ t: 'rebuy' })}>
            补码 {fmt(view.settings.buyIn)}
          </button>
        )
      ) : (
        <div className="text-center text-sm opacity-70">本局不允许补码，可以继续观战</div>
      );
    } else if (!inHand && self.waitingForBB) {
      statusLine = <span className="opacity-80">等待轮到大盲位后入局</span>;
    } else if (!inHand && h) {
      statusLine = <span className="opacity-80">下一手开始时入局</span>;
    } else if (!h && view.waitingReason) {
      statusLine = <span className="opacity-80">{view.waitingReason}</span>;
    }
    if (!h && me.isOwner && view.awaitingNext && !view.paused && !self.sittingOut && !(self.stack === 0)) {
      bottom = (
        <button className="bigbtn gold" onClick={() => send({ t: 'nextHand' })}>
          ▶ 发牌
        </button>
      );
    }
  }

  /* raise presets */
  return (
    <div className="app-dark relative flex h-full select-none flex-col overflow-hidden">
      {/* header */}
      <div className="flex items-center justify-between px-5 pt-3 text-xs opacity-70">
        <span>
          房间 {view.code} · 第 {h?.handNo ?? 0} 手
        </span>
        <span className="flex items-center gap-3">
          盲注 {view.settings.sb}/{view.settings.bb}
          <button className="rounded-full bg-white/10 px-2.5 py-0.5 text-base leading-none" onClick={() => setMenu(true)}>
            ⋯
          </button>
        </span>
      </div>

      {/* hole cards */}
      <div className="relative mt-8 flex-none">
        {hole.length === 2 && !handOver && !view.paused && (
          <button className="absolute -top-7 right-4 z-10 rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-xs" onClick={() => setLockOpen((v) => !v)}>
            {lockOpen ? '盖牌' : '常显'}
          </button>
        )}
        <div
          className="peek"
          onPointerDown={() => setPeek(true)}
          onPointerUp={() => setPeek(false)}
          onPointerLeave={() => setPeek(false)}
          onPointerCancel={() => setPeek(false)}
          onContextMenu={(e) => e.preventDefault()}
        >
          <div className="hole" style={{ height: 'min(150px, 22vh)' }}>
            {hole.length === 2 ? (
              <div className={`flex ${self.folded ? 'grayscale brightness-50' : ''}`}>
                <PCard code={open ? hole[0] : 'back'} w={cardW()} className="rot-l" />
                <PCard code={open ? hole[1] : 'back'} w={cardW()} className="rot-r" />
              </div>
            ) : (
              <div className="flex opacity-30">
                <PCard code="slot" w={cardW()} className="rot-l" />
                <PCard code="slot" w={cardW()} className="rot-r" />
              </div>
            )}
          </div>
          {self.folded && inHand && <div className="stamp">已弃牌</div>}
          {self.allIn && inHand && !self.folded && <div className="stamp red">ALL IN</div>}
          <div className="mt-1 h-5 text-xs">
            {hole.length === 2 ? (
              open ? (
                hint ? (
                  <span>
                    当前牌型：<b className="text-amber-300">{hint}</b>
                  </span>
                ) : null
              ) : (
                <span className="opacity-50">👆 按住查看手牌 · 松开自动盖牌</span>
              )
            ) : (
              <span className="opacity-40">{inHand ? '' : '本手未参与'}</span>
            )}
          </div>
        </div>
        {/* mini board */}
        <div className="mt-1 flex items-center justify-center gap-1.5">
          <span className="mr-1 text-xs opacity-50">公共牌</span>
          {Array.from({ length: 5 }, (_, i) => (
            <PCard key={board[i] ?? `s${i}`} code={board[i] ?? 'slot'} w={26} />
          ))}
        </div>
      </div>

      {/* chips */}
      <div className="mt-3 flex-none px-5">
        <div className="flex items-center justify-between">
          {posName ? <span className="posb">{posName}</span> : <span />}
          <span className="text-xs opacity-60">{h ? STREET_NAME[h.street] : ''}</span>
        </div>
        <div className="mt-1 text-center">
          <div className="text-xs opacity-60">我的筹码</div>
          <div className={`text-[36px] font-extrabold leading-tight tabular-nums ${self.stack === 0 ? 'text-rose-400' : ''}`}>{fmt(self.stack)}</div>
          <div className="text-sm">
            <span className="opacity-60">总盈亏 </span>
            <NetText value={net} className="font-bold" />
            <span className="ml-1 text-xs opacity-40">（买入 {fmt(self.buyIn)}）</span>
          </div>
        </div>
        <div className="mt-1 grid grid-cols-3 gap-2">
          <div className="kv">
            <span>本轮已下</span>
            <b>{fmt(self.bet)}</b>
          </div>
          <div className="kv">
            <span>底池</span>
            <b className="text-amber-300">{fmt(h?.totalPot ?? 0)}</b>
          </div>
          <div className="kv">
            <span>需跟注</span>
            <b className="text-sky-300">{inHand && !self.folded && callNeed > 0 ? fmt(callNeed) : '—'}</b>
          </div>
        </div>
      </div>

      <div className="mt-3 flex min-h-[40px] flex-none items-center justify-center px-5 text-center text-sm">{statusLine}</div>
      {view.mode === 'hostless' && (
        <div className="mx-4 mb-1 flex-none">
          <TableStrip view={view} meId={self.id} />
        </div>
      )}
      <div className="mx-4 mb-3 mt-1 min-h-[72px] flex-1">
        <ActionFeed view={view} meId={self.id} />
      </div>
      <div className="flex-none px-4 pb-[max(20px,env(safe-area-inset-bottom))]">{bottom}</div>

      {sheet && legal && h && <RaiseSheet legal={legal} pot={h.totalPot} bb={view.settings.bb} sb={view.settings.sb} onClose={() => setSheet(false)} onConfirm={(to) => act(legal.isBet ? 'bet' : 'raise', to)} />}

      {handOver && (
        <div className="absolute inset-x-0 bottom-0 top-10 z-30 flex flex-col items-center justify-center gap-2 overflow-auto bg-[#0b1320]/[0.93] px-6 py-6 text-center backdrop-blur-md backdrop-grayscale">
          {won > 0 ? (
            <>
              <div className="text-5xl">🏆</div>
              <div className="text-lg font-bold">你赢了！</div>
              <div className="text-[46px] font-black leading-tight tabular-nums text-emerald-300">+{fmt(won)}</div>
              {myHandName && <div className="font-bold text-amber-300">{myHandName}</div>}
              {myResultHand && (
                <div className="mt-1 flex gap-1.5">
                  {myResultHand.best.map((c) => (
                    <PCard key={c} code={c} w={40} />
                  ))}
                </div>
              )}
              {result?.uncontested && <div className="text-sm opacity-70">其他玩家全部弃牌</div>}
            </>
          ) : (
            <>
              <div className="text-xl font-bold opacity-90">本手结束</div>
              <div className="w-full space-y-1.5">
                {winnerLines.map((w, i) => (
                  <div key={i} className="rounded-xl bg-emerald-500/15 px-3 py-2 text-sm">
                    🏆 <b>{w.names}</b> 赢得{winnerLines.length > 1 ? w.label : ''} <b className="text-emerald-300">{fmt(w.amount)}</b>
                    {w.hand && <div className="text-xs text-amber-300">{w.hand}</div>}
                  </div>
                ))}
              </div>
              {inHand && hole.length === 2 && (
                <div className="mt-1 flex items-center gap-2 text-sm">
                  <span className="opacity-60">你的牌</span>
                  <PCard code={hole[0]} w={30} />
                  <PCard code={hole[1]} w={30} />
                  <span className="opacity-80">{self.folded ? '已弃牌' : (myHandName ?? '')}</span>
                </div>
              )}
            </>
          )}
          {view.mode === 'hostless' && lastEntry && lastEntry.shown.length > 0 && (
            <div className="mt-2 w-full text-left">
              <ShowdownTable e={lastEntry} meId={self.id} compact />
            </div>
          )}
          <div className="mt-2 text-sm">
            <span className="opacity-60">总盈亏 </span>
            <NetText value={net} className="text-base font-bold" />
          </div>
          <div className="mt-2 flex w-full flex-col gap-2">
            {self.stack === 0 && view.settings.allowRebuy && !self.pendingRebuy && (
              <button className="bigbtn gold" onClick={() => send({ t: 'rebuy' })}>
                补码 {fmt(view.settings.buyIn)}
              </button>
            )}
            {self.pendingRebuy && <div className="text-sm opacity-70">补码已提交，下一手生效</div>}
            {self.sittingOut && (
              <button className="bigbtn gold" onClick={() => send({ t: 'sitOut', value: false })}>
                回到牌桌
              </button>
            )}
            <button className="bigbtn ghost !h-11 !text-sm" onClick={() => setReview(true)}>
              📜 本手回顾
            </button>
            {me.isOwner && view.awaitingNext && !view.endAfterHand && (
              <button className="bigbtn gold !h-14 !text-lg" onClick={() => send({ t: 'nextHand' })}>
                ▶ 开始下一手
              </button>
            )}
          </div>
          {!(me.isOwner && view.awaitingNext && !view.endAfterHand) && (
            <div className="mt-1 flex items-center gap-2 text-xs opacity-70">
              <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-amber-300" />
              {view.endAfterHand ? '牌局即将结算…' : `等待${ctrl}开始下一手…`}
            </div>
          )}
        </div>
      )}

      {view.paused && (
        <div className="absolute inset-x-0 bottom-0 top-10 z-40 flex flex-col items-center justify-center gap-2 bg-[#0b1320]/[0.88] px-8 text-center backdrop-blur-md backdrop-grayscale">
          <div className="text-6xl">⏸</div>
          <div className="text-2xl font-bold">牌局已暂停</div>
          {me.isOwner ? (
            <button className="bigbtn gold mt-4" onClick={() => send({ t: 'pause', value: false })}>
              ▶ 继续游戏
            </button>
          ) : (
            <div className="text-sm opacity-60">等待{ctrl}继续…</div>
          )}
        </div>
      )}

      {menu && (
        <div className="absolute inset-0 z-50 flex items-end bg-black/60" onClick={() => setMenu(false)}>
          <div className="w-full space-y-2 rounded-t-3xl border-t border-white/10 bg-[#13263a] p-4 pb-8" onClick={(e) => e.stopPropagation()}>
            <div className="mb-1 text-center text-sm opacity-60">
              {self.name}
              {me.isOwner && ' · 👑 房主'} · 买入合计 {fmt(self.buyIn)} · 时间银行 {me.timeBank}s
            </div>
            {me.isOwner && (
              <div className="grid grid-cols-2 gap-2">
                <button className="bigbtn ghost" onClick={() => (send({ t: 'pause', value: !view.paused }), setMenu(false))}>
                  {view.paused ? '▶ 继续' : '⏸ 暂停牌局'}
                </button>
                <button
                  className="bigbtn ghost !text-amber-300"
                  disabled={view.endAfterHand}
                  onClick={() => {
                    if (confirm('确定结束牌局并结算吗？（进行中的一手会打完）')) {
                      send({ t: 'endGame' });
                      setMenu(false);
                    }
                  }}
                >
                  🏁 {view.endAfterHand ? '即将结算' : '结束牌局'}
                </button>
              </div>
            )}
            <button className="bigbtn ghost" onClick={() => (setReview(true), setMenu(false))}>
              📜 手牌记录
            </button>
            {self.sittingOut || self.sitOutNext ? (
              <button className="bigbtn ghost" onClick={() => (send({ t: 'sitOut', value: false }), setMenu(false))}>
                回到牌桌
              </button>
            ) : (
              <button className="bigbtn ghost" onClick={() => (send({ t: 'sitOut', value: true }), setMenu(false))}>
                暂离（{inHand && !self.folded ? '本手结束后' : '立即'}坐出）
              </button>
            )}
            <button
              className="bigbtn ghost !text-rose-300"
              onClick={() => {
                if (confirm(`确定离开牌局吗？你的筹码 ${fmt(self.stack)} 将计入结算。${me.isOwner ? '房主身份会转交给其他玩家。' : ''}`)) send({ t: 'leave' });
              }}
            >
              离开牌局
            </button>
            <button className="bigbtn" onClick={() => setMenu(false)}>
              取消
            </button>
          </div>
        </div>
      )}

      {review && (
        <div className="absolute inset-0 z-50 flex flex-col bg-[#0b1624] p-4">
          <div className="mb-3 flex items-center justify-between">
            <b className="text-lg">📜 手牌回顾</b>
            <button className="rounded-full bg-white/10 px-3 py-1 text-sm" onClick={() => setReview(false)}>
              关闭
            </button>
          </div>
          <div className="min-h-0 flex-1 space-y-5 overflow-auto pb-4">
            {view.history.length ? (
              view.history.map((e) => (
                <div key={e.handNo} className="border-b border-white/10 pb-5 last:border-none">
                  <HandHistory e={e} meId={self.id} />
                </div>
              ))
            ) : (
              <div className="opacity-60">暂无记录</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function NetText({ value, className = '' }: { value: number; className?: string }) {
  const color = value > 0 ? 'text-emerald-400' : value < 0 ? 'text-rose-400' : 'text-slate-300';
  return (
    <span className={`tabular-nums ${color} ${className}`}>
      {value > 0 ? '+' : ''}
      {fmt(value)}
    </span>
  );
}

function cardW() {
  if (typeof window === 'undefined') return 92;
  return Math.max(70, Math.min(100, Math.floor(window.innerHeight * 0.13)));
}

/* ----------------------------- raise sheet ----------------------------- */

function RaiseSheet({
  legal,
  pot,
  sb,
  onClose,
  onConfirm,
}: {
  legal: NonNullable<Extract<RoomView['you'], { role: 'player' }>['legal']>;
  pot: number;
  bb: number;
  sb: number;
  onClose: () => void;
  onConfirm: (to: number) => void;
}) {
  const { minRaiseTo: min, maxRaiseTo: max } = legal;
  const [to, setTo] = useState(min);
  const clamp = (v: number) => Math.max(min, Math.min(max, Math.round(v)));
  const presets = useMemo(() => {
    // pot-relative sizing: raise to = currentBet + f × (pot after calling)
    const potAfterCall = pot + legal.callAmount;
    const mk = (f: number) => clamp(legal.isBet ? f * pot : legal.currentBet + f * potAfterCall);
    const list: [string, number][] = [
      ['最小', min],
      ['½池', mk(0.5)],
      ['⅔池', mk(2 / 3)],
      ['1池', mk(1)],
      ['全下', max],
    ];
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [min, max, pot, legal.callAmount, legal.currentBet, legal.isBet]);
  const step = Math.max(1, sb);
  const allIn = to >= max;
  return (
    <>
      <div className="absolute inset-0 z-20 bg-black/55" onClick={onClose} />
      <div className="absolute bottom-0 left-0 right-0 z-30 rounded-t-[26px] border-t border-white/10 bg-[#13263a] px-4 pb-[max(24px,env(safe-area-inset-bottom))] pt-3">
        <div className="mx-auto mb-2 h-1 w-10 rounded bg-white/20" />
        <div className="flex items-end justify-between">
          <span className="text-sm opacity-70">{legal.isBet ? '下注' : '加注到'}</span>
          <span className="text-xs opacity-50">
            最小 {fmt(min)} · 最大 {fmt(max)}
          </span>
        </div>
        <div className="text-center text-[42px] font-black leading-tight tabular-nums text-amber-300">{fmt(to)}</div>
        <div className="mt-1 flex gap-1.5">
          {presets.map(([label, v]) => (
            <button key={label} className={`preset ${to === v ? 'on' : ''}`} onClick={() => setTo(v)}>
              {label}
              <b>{v >= 10000 ? `${(v / 1000).toFixed(1)}k` : fmt(v)}</b>
            </button>
          ))}
        </div>
        <div className="mt-3 flex items-center gap-3">
          <button className="h-10 w-10 flex-none rounded-full bg-white/10 text-xl" onClick={() => setTo((v) => clamp(v - step))}>
            −
          </button>
          <input type="range" className="gr" min={min} max={max} step={step} value={to} onChange={(e) => setTo(clamp(Number(e.target.value)))} />
          <button className="h-10 w-10 flex-none rounded-full bg-white/10 text-xl" onClick={() => setTo((v) => clamp(v + step))}>
            ＋
          </button>
        </div>
        <div className="mt-3 flex gap-2">
          <button className="abtn disabled-btn !h-[54px]" style={{ flex: 0.6 }} onClick={onClose}>
            取消
          </button>
          <button className="abtn b-raise !h-[54px]" onClick={() => onConfirm(allIn ? max : to)}>
            {allIn ? `全下 ${fmt(max)}` : `确认${legal.isBet ? '下注' : '加注到'} ${fmt(to)}`}
          </button>
        </div>
      </div>
    </>
  );
}

/* ------------------------------ results ----------------------------- */

function PlayerResults({ view, send, onExit }: Props) {
  const me = meOf(view)!;
  const l = view.ledger;
  const idx = l?.entries.findIndex((e) => e.id === me.id) ?? -1;
  const mine = idx >= 0 ? l!.entries[idx] : null;
  const name = (id: string) => l?.entries.find((e) => e.id === id)?.name ?? '?';
  const myTransfers = l?.transfers.filter((t) => t.from === me.id || t.to === me.id) ?? [];
  return (
    <div className="app-dark flex h-full flex-col items-center px-6 pb-8 pt-12 text-center">
      <div className="text-sm opacity-60">牌局结束 · 现金局</div>
      {mine ? (
        <>
          <div className={`mt-4 text-[56px] font-black leading-none tabular-nums ${mine.net > 0 ? 'text-emerald-300' : mine.net < 0 ? 'text-rose-300' : ''}`}>
            {mine.net > 0 ? '+' : ''}
            {fmt(mine.net)}
          </div>
          <div className="mt-2 text-sm opacity-70">
            买入 {fmt(mine.buyIn)} · 剩余 {fmt(mine.finalStack)} · 排名 #{idx + 1}
          </div>
        </>
      ) : (
        <div className="mt-4 opacity-60">无记录</div>
      )}
      <div className="mt-6 w-full space-y-1.5 rounded-2xl border border-white/10 bg-white/5 p-4 text-left text-sm">
        <div className="mb-1 font-bold">我的结算</div>
        {myTransfers.length ? (
          myTransfers.map((t, i) => (
            <div key={i} className="flex justify-between">
              <span>{t.from === me.id ? `付给 ${name(t.to)}` : `收到 ${name(t.from)}`}</span>
              <b className="tabular-nums">{fmt(t.amount)}</b>
            </div>
          ))
        ) : (
          <div className="opacity-60">无需结算</div>
        )}
      </div>
      <div className="mt-4 w-full space-y-1 text-left text-sm">
        {l?.entries.map((e, i) => (
          <div key={e.id} className="flex justify-between border-b border-white/5 py-1.5">
            <span>
              {i + 1}. {e.name}
            </span>
            <span className={`tabular-nums ${e.net > 0 ? 'text-emerald-400' : e.net < 0 ? 'text-rose-400' : ''}`}>
              {e.net > 0 ? '+' : ''}
              {fmt(e.net)}
            </span>
          </div>
        ))}
      </div>
      <div className="flex-1" />
      {me.isOwner ? (
        <>
          <div className="mb-3 text-xs opacity-60">筹码仅为娱乐记分</div>
          <div className="flex w-full gap-3">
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
        </>
      ) : (
        <>
          <div className="mb-3 text-xs opacity-60">等待{controllerName(view)}开始下一局…（筹码仅为娱乐记分）</div>
          <button className="bigbtn ghost" onClick={() => send({ t: 'leave' })}>
            退出房间
          </button>
        </>
      )}
    </div>
  );
}
