import { DurableObject } from 'cloudflare:workers';
import { cardToString, secureRandomInt, type Card } from '../shared/cards';
import {
  applyAction,
  collectedPots,
  EngineError,
  legalActions,
  startHand,
  totalPot,
  type ActionType,
  type HandState,
  type LogEntry,
} from '../shared/engine';
import { computeEquity } from '../shared/equity';
import { settle } from '../shared/settle';
import {
  CLOSE_GONE,
  CLOSE_INVALID,
  CLOSE_KICKED,
  CLOSE_LEFT,
  MAX_PLAYERS,
  MIN_PLAYERS,
  sanitizeSettings,
  type ClientMsg,
  type HistoryEntry,
  type LedgerView,
  type Phase,
  type PreAction,
  type PublicHand,
  type PublicPlayer,
  type RoomView,
  type ServerMsg,
  type Settings,
} from '../shared/protocol';

interface ServerPlayer {
  id: string;
  token: string;
  name: string;
  ready: boolean;
  stack: number;
  buyIn: number;
  sittingOut: boolean;
  sitOutNext: boolean;
  waitingForBB: boolean;
  missedHands: number;
  timeBank: number;
  timeouts: number;
  preAction: PreAction;
  pendingRebuy: boolean;
  leaveAfterHand: boolean;
  left: boolean;
}

interface RoomState {
  code: string;
  hostToken: string;
  /** 'host' = dedicated big-screen device; 'hostless' = the owner (a player) controls the game */
  mode?: 'host' | 'hostless';
  ownerId?: string | null;
  createdAt: number;
  startedAt: number | null;
  lastActivity: number;
  settings: Settings;
  phase: Phase;
  /** seat order; players who left stay here with left=true (for the ledger) */
  players: ServerPlayer[];
  hand: HandState | null;
  handNo: number;
  lastBBId: string | null;
  /** number of visible community cards */
  revealed: number;
  runoutAt: number | null;
  deadline: number | null;
  usingBank: boolean;
  bankStart: number | null;
  paused: boolean;
  /** remaining ms of timers frozen by pause */
  frozen: { deadline: number | null; nextHand: number | null; runout: number | null } | null;
  nextHandAt: number | null;
  awaitingNext: boolean;
  endAfterHand: boolean;
  waitingReason: string | null;
  equity: Record<string, number> | null;
  history: HistoryEntry[];
  ledger: LedgerView | null;
}

interface Attachment {
  role: 'host' | 'player';
  id: string;
}

export const socketTag = (att: Attachment) => (att.role === 'host' ? 'host' : `p:${att.id}`);

/** Messages that only the controller (host device / hostless owner) may send. */
const CONTROL_MSGS = new Set<ClientMsg['t']>(['swap', 'shuffleSeats', 'kick', 'start', 'pause', 'endGame', 'newGame', 'nextHand', 'settings']);

const IDLE_TTL = 6 * 60 * 60 * 1000;
const RUNOUT_STEP = 1600;
const NEXT_HAND_DELAY = 6000;

const randomId = (len = 8) => {
  const a = 'abcdefghijkmnpqrstuvwxyz23456789';
  let s = '';
  for (let i = 0; i < len; i++) s += a[secureRandomInt(a.length)];
  return s;
};
const cs = (cards: Card[]) => cards.map(cardToString);

export class PokerRoom extends DurableObject<Env> {
  private s: RoomState | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.s = (await ctx.storage.get<RoomState>('state')) ?? null;
    });
  }

  /* ============================== RPC ============================== */

  async create(
    code: string,
    settings: Partial<Settings>,
    opts: { hostless?: boolean; name?: string } = {},
  ): Promise<{ hostToken: string; token?: string; playerId?: string } | { error: string }> {
    if (this.s && Date.now() - this.s.lastActivity < IDLE_TTL) return { error: 'exists' };
    const hostless = !!opts.hostless;
    const ownerName = String(opts.name ?? '').trim().slice(0, 12);
    if (hostless && !ownerName) return { error: '请填写昵称' };
    const now = Date.now();
    this.s = {
      code,
      hostToken: crypto.randomUUID(),
      mode: hostless ? 'hostless' : 'host',
      ownerId: null,
      createdAt: now,
      startedAt: null,
      lastActivity: now,
      settings: sanitizeSettings(settings),
      phase: 'lobby',
      players: [],
      hand: null,
      handNo: 0,
      lastBBId: null,
      revealed: 0,
      runoutAt: null,
      deadline: null,
      usingBank: false,
      bankStart: null,
      paused: false,
      frozen: null,
      nextHandAt: null,
      awaitingNext: false,
      endAfterHand: false,
      waitingReason: null,
      equity: null,
      history: [],
      ledger: null,
    };
    if (hostless) {
      const p = this.addPlayer(ownerName);
      if ('error' in p) return p;
      this.s.ownerId = p.id;
      await this.persist();
      return { hostToken: this.s.hostToken, token: p.token, playerId: p.id };
    }
    await this.persist();
    return { hostToken: this.s.hostToken };
  }

  async join(rawName: string): Promise<{ token: string; playerId: string } | { error: string }> {
    const s = this.s;
    if (!s) return { error: '房间不存在' };
    const p = this.addPlayer(rawName);
    if ('error' in p) return p;
    s.lastActivity = Date.now();
    await this.commit();
    return { token: p.token, playerId: p.id };
  }

  private addPlayer(rawName: string): ServerPlayer | { error: string } {
    const s = this.s!;
    const name = String(rawName ?? '').trim().slice(0, 12);
    if (!name) return { error: '请填写昵称' };
    if (s.phase !== 'lobby') return { error: '游戏已开始，无法加入' };
    const active = s.players.filter((p) => !p.left);
    if (active.length >= MAX_PLAYERS) return { error: '房间已满（最多 10 人）' };
    if (active.some((p) => p.name === name)) return { error: '昵称已被使用' };
    const p: ServerPlayer = {
      id: randomId(),
      token: crypto.randomUUID(),
      name,
      ready: false,
      stack: 0,
      buyIn: 0,
      sittingOut: false,
      sitOutNext: false,
      waitingForBB: false,
      missedHands: 0,
      timeBank: s.settings.timeBank,
      timeouts: 0,
      preAction: null,
      pendingRebuy: false,
      leaveAfterHand: false,
      left: false,
    };
    s.players.push(p);
    return p;
  }

  async info(): Promise<{ exists: boolean; phase?: Phase; players?: number }> {
    if (!this.s) return { exists: false };
    return { exists: true, phase: this.s.phase, players: this.s.players.filter((p) => !p.left).length };
  }

  /* ========================== WebSocket =========================== */

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected WebSocket', { status: 426 });
    const token = new URL(request.url).searchParams.get('token') ?? '';
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    const att = this.authenticate(token);
    if (!att) {
      server.accept();
      server.close(CLOSE_INVALID, 'invalid');
      return new Response(null, { status: 101, webSocket: client });
    }
    this.ctx.acceptWebSocket(server, [socketTag(att)]);
    server.serializeAttachment(att);
    await this.onConnected();
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Resolve a session token to a socket identity (shared by the Workers and Node runtimes). */
  authenticate(token: string): Attachment | null {
    const s = this.s;
    if (!s || !token) return null;
    if (token === s.hostToken) return { role: 'host', id: 'host' };
    const p = s.players.find((x) => x.token === token && !x.left);
    return p ? { role: 'player', id: p.id } : null;
  }

  /** Call after a socket has been accepted and tagged. */
  async onConnected(): Promise<void> {
    if (!this.s) return;
    this.s.lastActivity = Date.now();
    // presence changed → everyone gets a fresh view (includes the new socket)
    this.broadcast();
    await this.persistAndSchedule();
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const att = ws.deserializeAttachment() as Attachment | null;
    if (!att || !this.s) return;
    let msg: ClientMsg;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
    } catch {
      return;
    }
    if (msg.t === 'ping') {
      this.send(ws, { t: 'pong' });
      return;
    }
    if (msg.t === 'closeRoom' && this.isController(att)) {
      await this.destroy('room closed by host');
      return;
    }
    this.s.lastActivity = Date.now();
    try {
      const changed =
        att.role === 'host' || (this.isController(att) && CONTROL_MSGS.has(msg.t)) ? this.onHostMsg(msg, att) : this.onPlayerMsg(att.id, msg);
      if (changed !== false) await this.commit();
    } catch (e) {
      const message = e instanceof EngineError || e instanceof UserError ? e.message : '操作失败';
      if (!(e instanceof EngineError || e instanceof UserError)) console.error(JSON.stringify({ msg: 'handler error', error: String(e) }));
      this.send(ws, { t: 'error', message });
      if (e instanceof EngineError) this.broadcast(); // resync
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code, reason);
    } catch {
      /* already closed */
    }
    if (!this.s) return;
    this.broadcast(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    if (this.s) this.broadcast(ws);
  }

  /* ============================ alarms ============================ */

  async alarm(): Promise<void> {
    const s = this.s;
    if (!s) return;
    const now = Date.now();
    if (now - s.lastActivity > IDLE_TTL) {
      await this.destroy('room expired');
      return;
    }
    if (!s.paused) {
      if (s.runoutAt !== null && now >= s.runoutAt) this.runoutStep();
      if (s.deadline !== null && now >= s.deadline) this.onTimeout();
      if (s.nextHandAt !== null && now >= s.nextHandAt) {
        s.nextHandAt = null;
        this.startNextHand();
      }
    }
    await this.commit();
  }

  /* ========================= host messages ======================== */

  private onHostMsg(msg: ClientMsg, _att?: Attachment): boolean | void {
    const s = this.s!;
    switch (msg.t) {
      case 'swap': {
        this.requirePhase('lobby');
        const ia = s.players.findIndex((p) => p.id === msg.a);
        const ib = s.players.findIndex((p) => p.id === msg.b);
        if (ia < 0 || ib < 0) throw new UserError('玩家不存在');
        [s.players[ia], s.players[ib]] = [s.players[ib], s.players[ia]];
        return;
      }
      case 'shuffleSeats': {
        this.requirePhase('lobby');
        for (let i = s.players.length - 1; i > 0; i--) {
          const j = secureRandomInt(i + 1);
          [s.players[i], s.players[j]] = [s.players[j], s.players[i]];
        }
        return;
      }
      case 'kick':
        this.kick(msg.id);
        return;
      case 'settings':
        this.requirePhase('lobby');
        s.settings = sanitizeSettings({ ...s.settings, ...msg.settings });
        for (const p of s.players) p.timeBank = s.settings.timeBank;
        return;
      case 'start':
        this.startGame();
        return;
      case 'pause':
        this.setPaused(Boolean(msg.value));
        return;
      case 'endGame':
        this.requirePhase('playing');
        if (s.hand && !this.handFinished()) s.endAfterHand = true;
        else this.endGame();
        return;
      case 'newGame':
        this.requirePhase('ended');
        this.resetToLobby();
        return;
      case 'nextHand':
        this.requirePhase('playing');
        if (s.paused) throw new UserError('牌局已暂停');
        if (!this.handFinished()) throw new UserError('本手尚未结束');
        if (s.endAfterHand) throw new UserError('牌局即将结算');
        this.startNextHand();
        return;
      default:
        throw new UserError('主机不能执行该操作');
    }
  }

  /* ======================== player messages ======================= */

  private onPlayerMsg(id: string, msg: ClientMsg): boolean | void {
    const s = this.s!;
    const p = s.players.find((x) => x.id === id && !x.left);
    if (!p) throw new UserError('你已不在房间中');
    switch (msg.t) {
      case 'ready':
        this.requirePhase('lobby');
        if (p.id === s.ownerId) {
          // the owner readies last; that starts the game
          if (!msg.ready) return;
          const others = this.activePlayers().filter((x) => x.id !== p.id);
          if (others.length < 1) throw new UserError('至少还需要 1 名玩家加入');
          if (others.some((x) => !x.ready)) throw new UserError('请等待其他玩家都准备好');
          p.ready = true;
          this.startGame();
          return;
        }
        p.ready = Boolean(msg.ready);
        return;
      case 'action': {
        this.requirePhase('playing');
        const h = s.hand;
        if (!h || h.complete || h.handNo !== msg.handNo) throw new UserError('本手已结束');
        if (s.paused) throw new UserError('牌局已暂停');
        this.chargeTimeBank(p);
        p.timeouts = 0;
        this.act(p.id, msg.type, msg.amount ?? 0);
        return;
      }
      case 'preAction':
        this.requirePhase('playing');
        p.preAction = msg.value === 'check_fold' || msg.value === 'call_any' || msg.value === 'check' ? msg.value : null;
        return;
      case 'sitOut':
        this.requirePhase('playing');
        if (msg.value) {
          if (this.inLiveHand(p.id)) p.sitOutNext = true;
          else p.sittingOut = true;
        } else {
          p.sittingOut = false;
          p.sitOutNext = false;
          p.timeouts = 0;
          if (p.missedHands > 0) p.waitingForBB = true;
        }
        return;
      case 'rebuy':
        this.requirePhase('playing');
        if (!s.settings.allowRebuy) throw new UserError('本局不允许补码');
        if (p.stack > 0 && !this.inLiveHand(p.id)) throw new UserError('筹码用完后才能补码');
        if (this.inLiveHand(p.id)) p.pendingRebuy = true;
        else this.applyRebuy(p);
        return;
      case 'leave':
        if (s.phase === 'lobby') {
          s.players = s.players.filter((x) => x.id !== p.id);
        } else if (s.phase === 'playing' && this.inLiveHand(p.id)) {
          p.leaveAfterHand = true;
          if (s.hand!.players[s.hand!.toAct]?.id === p.id) this.act(p.id, 'fold', 0);
        } else {
          p.left = true;
        }
        if (p.id === s.ownerId) this.transferOwner(p.id);
        this.closeSockets(`p:${p.id}`, CLOSE_LEFT, 'left');
        return;
      default:
        throw new UserError('玩家不能执行该操作');
    }
  }

  /* ========================= game control ========================= */

  private requirePhase(ph: Phase) {
    if (this.s!.phase !== ph) throw new UserError('当前阶段不能执行该操作');
  }

  private activePlayers() {
    return this.s!.players.filter((p) => !p.left);
  }

  private inLiveHand(id: string): boolean {
    const h = this.s!.hand;
    if (!h || this.handFinished()) return false;
    const hp = h.players.find((x) => x.id === id);
    return !!hp && !hp.folded;
  }

  /** hand is over and fully revealed */
  private handFinished(): boolean {
    const s = this.s!;
    return !s.hand || (s.hand.complete && s.runoutAt === null);
  }

  /** host device, or the owner player in hostless mode */
  private isController(att: Attachment): boolean {
    const s = this.s!;
    return att.role === 'host' || (s.mode === 'hostless' && !!s.ownerId && att.id === s.ownerId);
  }

  /** hand the owner role to the next remaining player (prefers connected ones) */
  private transferOwner(fromId: string) {
    const s = this.s!;
    if (s.mode !== 'hostless' || s.ownerId !== fromId) return;
    const remaining = s.players.filter((x) => !x.left && !x.leaveAfterHand && x.id !== fromId);
    const next = remaining.find((x) => this.isConnected(x.id)) ?? remaining[0];
    s.ownerId = next?.id ?? null;
  }

  private kick(id: string) {
    const s = this.s!;
    if (id === s.ownerId) throw new UserError('房主不能移出自己');
    const p = s.players.find((x) => x.id === id && !x.left);
    if (!p) throw new UserError('玩家不存在');
    if (s.phase === 'lobby') s.players = s.players.filter((x) => x.id !== id);
    else if (s.phase === 'playing' && this.inLiveHand(id)) {
      p.leaveAfterHand = true;
      if (s.hand!.players[s.hand!.toAct]?.id === id) this.act(id, 'fold', 0);
    } else p.left = true;
    this.closeSockets(`p:${id}`, CLOSE_KICKED, 'kicked');
  }

  private startGame() {
    const s = this.s!;
    this.requirePhase('lobby');
    const ps = this.activePlayers();
    if (ps.length < MIN_PLAYERS) throw new UserError('至少需要 2 名玩家');
    if (ps.some((p) => !p.ready)) throw new UserError('还有玩家未准备');
    s.players = ps;
    for (const p of ps) {
      p.stack = s.settings.buyIn;
      p.buyIn = s.settings.buyIn;
      p.timeBank = s.settings.timeBank;
      Object.assign(p, { sittingOut: false, sitOutNext: false, waitingForBB: false, missedHands: 0, timeouts: 0, preAction: null });
    }
    s.phase = 'playing';
    s.startedAt = Date.now();
    s.handNo = 0;
    s.lastBBId = null;
    s.history = [];
    s.ledger = null;
    s.endAfterHand = false;
    this.startNextHand();
  }

  private resetToLobby() {
    const s = this.s!;
    s.players = s.players.filter((p) => !p.left);
    for (const p of s.players) {
      Object.assign(p, { ready: false, stack: 0, buyIn: 0, pendingRebuy: false, leaveAfterHand: false, sittingOut: false, sitOutNext: false });
    }
    Object.assign(s, {
      phase: 'lobby',
      hand: null,
      handNo: 0,
      lastBBId: null,
      revealed: 0,
      runoutAt: null,
      deadline: null,
      nextHandAt: null,
      awaitingNext: false,
      paused: false,
      frozen: null,
      endAfterHand: false,
      waitingReason: null,
      equity: null,
      history: [],
      ledger: null,
      startedAt: null,
    } satisfies Partial<RoomState>);
  }

  private applyRebuy(p: ServerPlayer) {
    const s = this.s!;
    p.stack += s.settings.buyIn;
    p.buyIn += s.settings.buyIn;
    p.pendingRebuy = false;
    if (p.missedHands > 0) p.waitingForBB = true;
  }

  private startNextHand() {
    const s = this.s!;
    if (s.phase !== 'playing') return;
    s.awaitingNext = false;
    // between-hands bookkeeping
    for (const p of s.players) {
      if (p.left) continue;
      if (p.pendingRebuy && p.stack === 0) this.applyRebuy(p);
      p.pendingRebuy = false;
      if (p.sitOutNext) {
        p.sittingOut = true;
        p.sitOutNext = false;
      }
      if (p.leaveAfterHand) {
        p.left = true;
        p.leaveAfterHand = false;
      }
    }
    if (s.endAfterHand) {
      this.endGame();
      return;
    }
    const seats = s.players;
    const isCand = (p: ServerPlayer) => !p.left && !p.sittingOut && p.stack > 0;
    const cands = seats.filter(isCand);
    s.equity = null;
    s.revealed = 0;
    if (cands.length < 2) {
      s.hand = null;
      s.deadline = null;
      s.waitingReason = '等待玩家：至少需要 2 名有筹码且在座的玩家';
      s.awaitingNext = true;
      for (const p of seats) if (!p.left && !isCand(p)) p.missedHands++;
      return;
    }
    // --- choose big blind (moving big blind), then derive SB / button ---
    let bb: ServerPlayer;
    let first = false;
    if (!s.lastBBId) {
      first = true;
      for (const p of cands) p.waitingForBB = false;
      const b = secureRandomInt(cands.length);
      bb = cands[(b + (cands.length === 2 ? 1 : 2)) % cands.length];
    } else {
      const lastSeat = seats.findIndex((p) => p.id === s.lastBBId);
      bb = cands[0];
      for (let k = 1; k <= seats.length; k++) {
        const p = seats[(lastSeat + k) % seats.length];
        if (isCand(p)) {
          bb = p;
          break;
        }
      }
    }
    let dealt = cands.filter((p) => !p.waitingForBB || p.id === bb.id);
    if (dealt.length < 2) {
      for (const p of cands) p.waitingForBB = false;
      dealt = cands;
    }
    bb.waitingForBB = false;
    const n = dealt.length;
    const bbIdx = dealt.indexOf(bb);
    const sbIdx = (bbIdx - 1 + n) % n;
    const button = n === 2 ? sbIdx : (bbIdx - 2 + n) % n;
    void first;
    s.lastBBId = bb.id;
    for (const p of seats) {
      if (p.left) continue;
      if (dealt.includes(p)) {
        p.missedHands = 0;
        p.timeBank = Math.min(s.settings.timeBank, p.timeBank + 2);
      } else p.missedHands++;
      p.preAction = null;
    }
    s.handNo += 1;
    s.waitingReason = null;
    s.hand = startHand({
      handNo: s.handNo,
      players: dealt.map((p) => ({ id: p.id, stack: p.stack })),
      button,
      sbIdx,
      bbIdx,
      sb: s.settings.sb,
      bb: s.settings.bb,
    });
    this.afterHandChange('preflop');
  }

  private act(id: string, type: ActionType, amount: number) {
    const h = this.s!.hand!;
    const street = h.street;
    applyAction(h, id, type, amount);
    const p = this.s!.players.find((x) => x.id === id);
    if (p) p.preAction = null;
    this.afterHandChange(street);
  }

  /** Called after every engine mutation: sync stacks, timers, pre-actions, completion. */
  private afterHandChange(prevStreet: string) {
    const s = this.s!;
    const h = s.hand!;
    for (let guard = 0; guard < 50; guard++) {
      if (h.complete) {
        this.onHandComplete();
        return;
      }
      if (h.street !== prevStreet) {
        for (const p of s.players) if (p.preAction === 'check') p.preAction = null;
        prevStreet = h.street;
      }
      s.revealed = h.board.length;
      const cur = h.players[h.toAct];
      const sp = s.players.find((p) => p.id === cur.id)!;
      const la = legalActions(h)!;
      let auto: ActionType | null = null;
      if (sp.leaveAfterHand) auto = 'fold';
      else if (sp.preAction === 'check_fold') auto = la.canCheck ? 'check' : 'fold';
      else if (sp.preAction === 'call_any') auto = la.canCheck ? 'check' : 'call';
      else if (sp.preAction === 'check') {
        if (la.canCheck) auto = 'check';
        else sp.preAction = null;
      }
      if (!auto) break;
      sp.preAction = null;
      applyAction(h, cur.id, auto, 0);
    }
    this.syncStacks();
    this.startTurnTimer();
  }

  private syncStacks() {
    const s = this.s!;
    for (const hp of s.hand?.players ?? []) {
      const p = s.players.find((x) => x.id === hp.id);
      if (p) p.stack = hp.stack;
    }
  }

  private startTurnTimer() {
    const s = this.s!;
    const h = s.hand;
    s.usingBank = false;
    s.bankStart = null;
    if (!h || h.complete || h.toAct < 0 || s.settings.actionTime === 0) {
      s.deadline = null;
      return;
    }
    s.deadline = Date.now() + s.settings.actionTime * 1000;
  }

  private chargeTimeBank(p: ServerPlayer) {
    const s = this.s!;
    const h = s.hand;
    if (!h || !s.usingBank || s.bankStart === null || h.players[h.toAct]?.id !== p.id) return;
    const used = Math.ceil((Date.now() - s.bankStart) / 1000);
    p.timeBank = Math.max(0, p.timeBank - used);
  }

  private onTimeout() {
    const s = this.s!;
    const h = s.hand;
    if (!h || h.complete || h.toAct < 0) {
      s.deadline = null;
      return;
    }
    const id = h.players[h.toAct].id;
    const p = s.players.find((x) => x.id === id)!;
    if (!s.usingBank && p.timeBank > 0 && this.isConnected(id)) {
      s.usingBank = true;
      s.bankStart = Date.now();
      s.deadline = Date.now() + p.timeBank * 1000;
      return;
    }
    if (s.usingBank) p.timeBank = 0;
    const la = legalActions(h)!;
    p.timeouts++;
    if (p.timeouts >= 2) p.sitOutNext = true;
    this.act(id, la.canCheck ? 'check' : 'fold', 0);
  }

  private onHandComplete() {
    const s = this.s!;
    const h = s.hand!;
    s.deadline = null;
    s.usingBank = false;
    this.syncStacks();
    if (h.runoutFrom !== null && h.runoutFrom < 5 && !h.result?.uncontested) {
      s.revealed = h.runoutFrom;
      this.computeRunoutEquity();
      s.runoutAt = Date.now() + RUNOUT_STEP;
      return;
    }
    s.revealed = h.board.length;
    this.finalizeHand();
  }

  private runoutStep() {
    const s = this.s!;
    const h = s.hand;
    if (!h) {
      s.runoutAt = null;
      return;
    }
    s.revealed = s.revealed < 3 ? 3 : s.revealed + 1;
    if (s.revealed >= 5) {
      s.revealed = 5;
      s.runoutAt = null;
      this.finalizeHand();
    } else {
      this.computeRunoutEquity();
      s.runoutAt = Date.now() + RUNOUT_STEP;
    }
  }

  private computeRunoutEquity() {
    const s = this.s!;
    const h = s.hand!;
    if (!s.settings.showEquity) return;
    const live = h.players.filter((p) => !p.folded);
    if (live.length < 2) return;
    const dead = h.players.filter((p) => p.folded).flatMap((p) => p.hole);
    const eq = computeEquity(
      live.map((p) => p.hole),
      h.board.slice(0, s.revealed),
      dead,
      1000,
    );
    s.equity = Object.fromEntries(live.map((p, i) => [p.id, eq[i]]));
  }

  private finalizeHand() {
    const s = this.s!;
    const h = s.hand!;
    s.equity = null;
    s.history.unshift(this.buildHistory(h));
    s.history = s.history.slice(0, 15);
    if (s.endAfterHand) {
      // let everyone see the last result briefly, then settle automatically
      s.nextHandAt = Date.now() + NEXT_HAND_DELAY;
    } else {
      s.nextHandAt = null;
      s.awaitingNext = true;
    }
  }

  private endGame() {
    const s = this.s!;
    s.phase = 'ended';
    s.deadline = null;
    s.nextHandAt = null;
    s.awaitingNext = false;
    s.runoutAt = null;
    s.paused = false;
    s.frozen = null;
    s.endAfterHand = false;
    s.hand = null;
    const entries = s.players
      .filter((p) => p.buyIn > 0)
      .map((p) => ({ id: p.id, name: p.name, buyIn: p.buyIn, finalStack: p.stack, net: p.stack - p.buyIn }))
      .sort((a, b) => b.net - a.net);
    s.ledger = {
      entries,
      transfers: settle(entries),
      hands: s.handNo,
      durationMs: Date.now() - (s.startedAt ?? Date.now()),
    };
  }

  private setPaused(v: boolean) {
    const s = this.s!;
    this.requirePhase('playing');
    if (v === s.paused) return;
    const now = Date.now();
    if (v) {
      s.frozen = {
        deadline: s.deadline !== null ? Math.max(0, s.deadline - now) : null,
        nextHand: s.nextHandAt !== null ? Math.max(0, s.nextHandAt - now) : null,
        runout: s.runoutAt !== null ? Math.max(0, s.runoutAt - now) : null,
      };
      if (s.usingBank && s.bankStart !== null) {
        // pause shouldn't consume the time bank: shift its start on resume
      }
      s.paused = true;
    } else {
      const f = s.frozen;
      s.paused = false;
      if (f) {
        if (f.deadline !== null) {
          if (s.usingBank && s.bankStart !== null && s.deadline !== null) s.bankStart += now - (s.deadline - f.deadline);
          s.deadline = now + Math.max(f.deadline, 3000);
        }
        if (f.nextHand !== null) s.nextHandAt = now + Math.max(f.nextHand, 1500);
        if (f.runout !== null) s.runoutAt = now + Math.max(f.runout, 800);
      }
      s.frozen = null;
    }
  }

  /* ============================ history =========================== */

  private buildHistory(h: HandState): HistoryEntry {
    const name = (id: string) => this.s!.players.find((p) => p.id === id)?.name ?? '?';
    const board = cs(h.board);
    const streetCards: Record<string, string[]> = { preflop: [], flop: board.slice(0, 3), turn: board.slice(3, 4), river: board.slice(4, 5) };
    const streets: HistoryEntry['streets'] = [];
    for (const st of ['preflop', 'flop', 'turn', 'river'] as const) {
      const actions = (h.log as LogEntry[])
        .filter((e) => e.street === st && e.type !== 'win')
        .map((e) => ({ id: e.id, name: name(e.id), type: e.type, amount: e.amount, allIn: !!e.allIn }));
      if (actions.length || streetCards[st].length) streets.push({ street: st, cards: streetCards[st], actions });
    }
    const r = h.result!;
    const shown = r.uncontested
      ? []
      : h.players
          .filter((p) => !p.folded)
          .map((p) => ({ id: p.id, name: name(p.id), cards: cs(p.hole), hand: r.hands[p.id]?.name ?? '', won: r.payouts[p.id] ?? 0, score: r.hands[p.id]?.score ?? -1 }))
          .sort((a, b) => b.score - a.score || b.won - a.won)
          .map(({ id, name, cards, hand, won }) => ({ id, name, cards, hand, won }));
    return {
      handNo: h.handNo,
      board,
      buttonId: h.players[h.button].id,
      sbId: h.players[h.sbIdx].id,
      bbId: h.players[h.bbIdx].id,
      pot: Object.values(r.payouts).reduce((a, b) => a + b, 0),
      uncontested: r.uncontested,
      streets,
      winners: Object.entries(r.payouts).map(([id, amount]) => ({ id, name: name(id), amount, hand: r.hands[id]?.name ?? null })),
      shown,
    };
  }

  /* ============================== views =========================== */

  private isConnected(id: string, exclude?: WebSocket): boolean {
    return this.ctx.getWebSockets(id === 'host' ? 'host' : `p:${id}`).some((ws) => ws !== exclude);
  }

  private publicView(exclude?: WebSocket): Omit<RoomView, 'you'> {
    const s = this.s!;
    const h = s.hand;
    const done = this.handFinished();
    const showCards = !!h && h.complete && !h.result?.uncontested;
    const players: PublicPlayer[] = s.players
      .filter((p) => !p.left)
      .map((p, seat) => {
        const hp = h?.players.find((x) => x.id === p.id);
        // during a run-out, hide final stacks until the result is shown
        const pending = h && h.complete && !done ? (h.result?.payouts[p.id] ?? 0) : 0;
        return {
          id: p.id,
          name: p.name,
          seat,
          ready: p.ready,
          stack: p.stack - pending,
          buyIn: p.buyIn,
          connected: this.isConnected(p.id, exclude),
          sittingOut: p.sittingOut,
          sitOutNext: p.sitOutNext,
          waitingForBB: p.waitingForBB,
          pendingRebuy: p.pendingRebuy,
          leaving: p.leaveAfterHand,
          inHand: !!hp,
          folded: hp?.folded ?? false,
          allIn: hp?.allIn ?? false,
          bet: hp && !h!.complete ? hp.bet : 0,
          lastAction: hp?.lastAction ?? null,
          shownCards: hp && showCards && !hp.folded ? cs(hp.hole) : null,
        };
      });
    let hand: PublicHand | null = null;
    if (h) {
      const la = !h.complete ? legalActions(h) : null;
      const r = h.result;
      hand = {
        handNo: h.handNo,
        street: h.street,
        board: cs(h.board.slice(0, s.revealed)),
        pots: h.complete ? (r?.pots ?? []).map((p) => ({ amount: p.amount, eligible: p.eligible })) : collectedPots(h),
        totalPot: h.complete ? (r ? Object.values(r.payouts).reduce((a, b) => a + b, 0) : 0) : totalPot(h),
        buttonId: h.players[h.button].id,
        sbId: h.players[h.sbIdx].id,
        bbId: h.players[h.bbIdx].id,
        toActId: !h.complete && h.toAct >= 0 ? h.players[h.toAct].id : null,
        deadline: s.paused ? null : s.deadline,
        usingTimeBank: s.usingBank,
        currentBet: h.currentBet,
        minRaiseTo: la?.canRaise ? la.minRaiseTo : null,
        complete: h.complete,
        result:
          r && done
            ? {
                uncontested: r.uncontested,
                pots: r.pots.map((p) => ({ amount: p.amount, winners: p.winners })),
                payouts: r.payouts,
                hands: Object.fromEntries(Object.entries(r.hands).map(([id, v]) => [id, { name: v.name, best: cs(v.best) }])),
              }
            : null,
        equity: s.equity,
        log: (h.log as LogEntry[])
          .filter((e) => e.type !== 'win')
          .map((e) => ({
            id: e.id,
            name: s.players.find((p) => p.id === e.id)?.name ?? '?',
            street: e.street,
            type: e.type,
            amount: e.amount,
            allIn: !!e.allIn,
          })),
      };
    }
    return {
      code: s.code,
      mode: s.mode ?? 'host',
      ownerId: s.ownerId ?? null,
      hostConnected: this.isConnected('host', exclude),
      phase: s.phase,
      settings: s.settings,
      players,
      hand,
      paused: s.paused,
      endAfterHand: s.endAfterHand,
      nextHandAt: s.paused ? null : s.nextHandAt,
      awaitingNext: !!s.awaitingNext && s.phase === 'playing',
      waitingReason: s.waitingReason,
      serverNow: Date.now(),
      startedAt: s.startedAt,
      history: s.history.slice(0, 10),
      ledger: s.ledger,
    };
  }

  private broadcast(exclude?: WebSocket) {
    if (!this.s) return;
    const pub = this.publicView(exclude);
    const h = this.s.hand;
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === exclude) continue;
      const att = ws.deserializeAttachment() as Attachment | null;
      if (!att) continue;
      let view: RoomView;
      if (att.role === 'host') view = { ...pub, you: { role: 'host' } };
      else {
        const p = this.s.players.find((x) => x.id === att.id);
        if (!p || p.left) continue;
        const hp = h?.players.find((x) => x.id === p.id);
        const myTurn = !!h && !h.complete && h.toAct >= 0 && h.players[h.toAct].id === p.id && !this.s.paused;
        view = {
          ...pub,
          you: {
            role: 'player',
            id: p.id,
            isOwner: this.s.mode === 'hostless' && this.s.ownerId === p.id,
            hole: hp ? cs(hp.hole) : [],
            legal: myTurn ? legalActions(h!) : null,
            preAction: p.preAction,
            timeBank: p.timeBank,
          },
        };
      }
      this.send(ws, { t: 'state', view });
    }
  }

  private send(ws: WebSocket, msg: ServerMsg) {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      /* socket gone */
    }
  }

  private closeSockets(tag: string, code: number, reason: string) {
    for (const ws of this.ctx.getWebSockets(tag)) {
      try {
        ws.close(code, reason);
      } catch {
        /* ignore */
      }
    }
  }

  private async destroy(reason: string) {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(CLOSE_GONE, reason);
      } catch {
        /* ignore */
      }
    }
    this.s = null;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  /* =========================== persistence ======================== */

  private async persist() {
    if (this.s) await this.ctx.storage.put('state', this.s);
  }

  private async persistAndSchedule() {
    await this.persist();
    await this.schedule();
  }

  /** persist → broadcast → reschedule alarm */
  private async commit() {
    await this.persist();
    this.broadcast();
    await this.schedule();
  }

  private async schedule() {
    const s = this.s;
    if (!s) return;
    const times: number[] = [s.lastActivity + IDLE_TTL + 1000];
    if (!s.paused) {
      for (const t of [s.deadline, s.nextHandAt, s.runoutAt]) if (t !== null) times.push(t);
    }
    await this.ctx.storage.setAlarm(Math.min(...times));
  }
}

class UserError extends Error {}
