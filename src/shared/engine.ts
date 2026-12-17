import { type Card, shuffledDeck } from './cards';
import { bestFive, describe, evaluate } from './evaluator';
import { computePots, type Pot } from './pots';

export type Street = 'preflop' | 'flop' | 'turn' | 'river' | 'showdown';
export type ActionType = 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'allin';
export type LogType = ActionType | 'sb' | 'bb' | 'refund' | 'win';

export interface HandPlayer {
  id: string;
  stack: number;
  /** chips put in during the current street */
  bet: number;
  /** chips put in during the whole hand */
  committed: number;
  hole: Card[];
  folded: boolean;
  allIn: boolean;
  /** acted at least once on this street */
  acted: boolean;
  /** currentBet right after this player's last action on this street */
  levelAtAction: number;
  lastAction: { type: LogType; amount: number } | null;
}

export interface LogEntry {
  street: Street;
  id: string;
  type: LogType;
  /** for bet/raise: raise-to total; for call/blinds/refund/win: chips moved */
  amount: number;
  /** the player is all-in after this action */
  allIn?: boolean;
}

export interface PotResult extends Pot {
  winners: string[];
}

export interface ShowdownHand {
  score: number;
  name: string;
  best: Card[];
}

export interface HandResult {
  uncontested: boolean;
  pots: PotResult[];
  /** total chips awarded to each player */
  payouts: Record<string, number>;
  /** evaluated hands of everyone who reached showdown */
  hands: Record<string, ShowdownHand>;
}

export interface HandState {
  handNo: number;
  sb: number;
  bb: number;
  /** dealt-in players, in seat order (clockwise) */
  players: HandPlayer[];
  button: number;
  sbIdx: number;
  bbIdx: number;
  deck: Card[];
  board: Card[];
  street: Street;
  currentBet: number;
  /** size of the last full bet/raise increment (min-raise unit) */
  lastRaiseSize: number;
  /** index of player to act, -1 if none */
  toAct: number;
  log: LogEntry[];
  /** board length when betting closed and the rest was dealt automatically */
  runoutFrom: number | null;
  result: HandResult | null;
  complete: boolean;
}

export interface StartHandOptions {
  handNo: number;
  players: { id: string; stack: number }[];
  button: number;
  sbIdx: number;
  bbIdx: number;
  sb: number;
  bb: number;
  deck?: Card[];
}

export interface LegalActions {
  canFold: boolean;
  canCheck: boolean;
  /** chips needed to call (capped by stack); 0 when check is possible */
  callAmount: number;
  canRaise: boolean;
  /** true if the aggressive action is a "bet" (no bet yet this street) */
  isBet: boolean;
  minRaiseTo: number;
  maxRaiseTo: number;
  /** player's current street bet, for UI math */
  currentBet: number;
  myBet: number;
  stack: number;
}

export class EngineError extends Error {}

/* ------------------------------------------------------------------ */

export function startHand(o: StartHandOptions): HandState {
  const n = o.players.length;
  if (n < 2) throw new EngineError('至少需要 2 名玩家');
  if (o.players.some((p) => p.stack <= 0)) throw new EngineError('玩家筹码必须大于 0');
  const deck = o.deck ? [...o.deck] : shuffledDeck();
  const s: HandState = {
    handNo: o.handNo,
    sb: o.sb,
    bb: o.bb,
    players: o.players.map((p) => ({
      id: p.id,
      stack: p.stack,
      bet: 0,
      committed: 0,
      hole: [],
      folded: false,
      allIn: false,
      acted: false,
      levelAtAction: 0,
      lastAction: null,
    })),
    button: o.button,
    sbIdx: o.sbIdx,
    bbIdx: o.bbIdx,
    deck,
    board: [],
    street: 'preflop',
    currentBet: o.bb,
    lastRaiseSize: o.bb,
    toAct: -1,
    log: [],
    runoutFrom: null,
    result: null,
    complete: false,
  };
  // deal two cards each, starting left of the button
  for (let round = 0; round < 2; round++) {
    for (let k = 1; k <= n; k++) s.players[(s.button + k) % n].hole.push(draw(s));
  }
  post(s, s.sbIdx, o.sb, 'sb');
  post(s, s.bbIdx, o.bb, 'bb');
  s.toAct = nextToAct(s, s.bbIdx);
  if (s.toAct < 0) endRound(s);
  return s;
}

function draw(s: HandState): Card {
  const c = s.deck.shift();
  if (c === undefined) throw new EngineError('牌堆已空');
  return c;
}

function pay(p: HandPlayer, amount: number): number {
  const a = Math.min(amount, p.stack);
  p.stack -= a;
  p.bet += a;
  p.committed += a;
  if (p.stack === 0) p.allIn = true;
  return a;
}

function post(s: HandState, idx: number, amount: number, type: 'sb' | 'bb') {
  const p = s.players[idx];
  const paid = pay(p, amount);
  p.lastAction = { type, amount: paid };
  s.log.push({ street: 'preflop', id: p.id, type, amount: paid, allIn: p.allIn });
}

const canAct = (p: HandPlayer) => !p.folded && !p.allIn;

function othersCanAct(s: HandState, idx: number): boolean {
  return s.players.some((p, i) => i !== idx && canAct(p));
}

function needsToAct(s: HandState, idx: number): boolean {
  const p = s.players[idx];
  if (!canAct(p)) return false;
  if (p.bet < s.currentBet) return true;
  return !p.acted && othersCanAct(s, idx);
}

function nextToAct(s: HandState, from: number): number {
  const n = s.players.length;
  for (let k = 1; k <= n; k++) {
    const i = (from + k) % n;
    if (needsToAct(s, i)) return i;
  }
  return -1;
}

export function legalActions(s: HandState): LegalActions | null {
  if (s.complete || s.toAct < 0) return null;
  const p = s.players[s.toAct];
  const canCheck = s.currentBet <= p.bet;
  const callAmount = canCheck ? 0 : Math.min(s.currentBet - p.bet, p.stack);
  const maxRaiseTo = p.bet + p.stack;
  const reopened = !p.acted || s.currentBet - p.levelAtAction >= s.lastRaiseSize;
  const canRaise = reopened && othersCanAct(s, s.toAct) && maxRaiseTo > s.currentBet;
  const isBet = s.currentBet === 0;
  const fullMin = isBet ? s.bb : s.currentBet + s.lastRaiseSize;
  return {
    canFold: true,
    canCheck,
    callAmount,
    canRaise,
    isBet,
    minRaiseTo: Math.min(fullMin, maxRaiseTo),
    maxRaiseTo,
    currentBet: s.currentBet,
    myBet: p.bet,
    stack: p.stack,
  };
}

export function applyAction(s: HandState, playerId: string, type: ActionType, amount = 0): void {
  if (s.complete) throw new EngineError('本手已结束');
  const idx = s.toAct;
  const p = s.players[idx];
  if (!p || p.id !== playerId) throw new EngineError('还没轮到你');
  const la = legalActions(s)!;

  if (type === 'allin') {
    if (la.canRaise) {
      type = la.isBet ? 'bet' : 'raise';
      amount = la.maxRaiseTo;
    } else if (la.callAmount > 0 && la.callAmount >= p.stack) {
      type = 'call';
    } else {
      throw new EngineError('当前不能全下');
    }
  }

  switch (type) {
    case 'fold':
      p.folded = true;
      p.lastAction = { type: 'fold', amount: 0 };
      s.log.push({ street: s.street, id: p.id, type: 'fold', amount: 0 });
      break;
    case 'check':
      if (!la.canCheck) throw new EngineError('当前不能过牌');
      p.lastAction = { type: 'check', amount: 0 };
      s.log.push({ street: s.street, id: p.id, type: 'check', amount: 0 });
      break;
    case 'call': {
      if (la.canCheck) throw new EngineError('无需跟注，请过牌');
      const paid = pay(p, la.callAmount);
      p.lastAction = { type: p.allIn ? 'allin' : 'call', amount: p.bet };
      s.log.push({ street: s.street, id: p.id, type: 'call', amount: paid, allIn: p.allIn });
      break;
    }
    case 'bet':
    case 'raise': {
      if (!la.canRaise) throw new EngineError('当前不能加注');
      const to = Math.floor(amount);
      if (to > la.maxRaiseTo) throw new EngineError('筹码不足');
      if (to < la.minRaiseTo) throw new EngineError(`最少需加注到 ${la.minRaiseTo}`);
      if (to <= s.currentBet) throw new EngineError('加注额无效');
      const increment = to - s.currentBet;
      pay(p, to - p.bet);
      if (increment >= s.lastRaiseSize) s.lastRaiseSize = increment; // full raise
      s.currentBet = to;
      const t: LogType = la.isBet ? 'bet' : 'raise';
      p.lastAction = { type: p.allIn ? 'allin' : t, amount: to };
      s.log.push({ street: s.street, id: p.id, type: t, amount: to, allIn: p.allIn });
      break;
    }
    default:
      throw new EngineError('未知操作');
  }
  p.acted = true;
  p.levelAtAction = s.currentBet;

  const alive = s.players.filter((x) => !x.folded);
  if (alive.length === 1) {
    finishUncontested(s);
    return;
  }
  s.toAct = nextToAct(s, idx);
  if (s.toAct < 0) endRound(s);
}

function refundUncalled(s: HandState) {
  let top = -1;
  let topBet = 0;
  let second = 0;
  s.players.forEach((p, i) => {
    if (p.bet > topBet) {
      second = topBet;
      topBet = p.bet;
      top = i;
    } else if (p.bet > second) second = p.bet;
  });
  if (top >= 0 && topBet > second) {
    const p = s.players[top];
    const diff = topBet - second;
    p.bet -= diff;
    p.committed -= diff;
    p.stack += diff;
    if (p.stack > 0) p.allIn = false;
    s.log.push({ street: s.street, id: p.id, type: 'refund', amount: diff });
  }
}

function endRound(s: HandState) {
  refundUncalled(s);
  for (const p of s.players) {
    p.bet = 0;
    p.acted = false;
    p.levelAtAction = 0;
  }
  s.currentBet = 0;
  s.lastRaiseSize = s.bb;
  s.toAct = -1;
  if (s.street === 'river') {
    showdown(s);
    return;
  }
  const able = s.players.filter(canAct).length;
  if (able <= 1) {
    s.runoutFrom = s.board.length;
    while (s.board.length < 5) dealStreet(s);
    showdown(s);
    return;
  }
  dealStreet(s);
  for (const p of s.players) if (!p.folded && !p.allIn) p.lastAction = null;
  s.toAct = nextToAct(s, s.button);
  if (s.toAct < 0) endRound(s);
}

function dealStreet(s: HandState) {
  draw(s); // burn
  if (s.board.length === 0) {
    s.board.push(draw(s), draw(s), draw(s));
    s.street = 'flop';
  } else if (s.board.length === 3) {
    s.board.push(draw(s));
    s.street = 'turn';
  } else {
    s.board.push(draw(s));
    s.street = 'river';
  }
}

/** Players ordered starting left of the button (odd-chip order). */
function orderFromButton(s: HandState): HandPlayer[] {
  const n = s.players.length;
  return Array.from({ length: n }, (_, k) => s.players[(s.button + 1 + k) % n]);
}

function showdown(s: HandState) {
  s.street = 'showdown';
  s.toAct = -1;
  const hands: Record<string, ShowdownHand> = {};
  for (const p of s.players) {
    if (p.folded) continue;
    const all = [...p.hole, ...s.board];
    const score = evaluate(all);
    hands[p.id] = { score, name: describe(score), best: bestFive(all) };
  }
  const pots = computePots(s.players.map((p) => ({ id: p.id, amount: p.committed, folded: p.folded })));
  const payouts: Record<string, number> = {};
  const order = orderFromButton(s);
  const results: PotResult[] = pots.map((pot) => {
    const contenders = pot.eligible.length ? pot.eligible : s.players.filter((p) => !p.folded).map((p) => p.id);
    const best = Math.max(...contenders.map((id) => hands[id]?.score ?? -1));
    const winners = order.filter((p) => contenders.includes(p.id) && hands[p.id]?.score === best).map((p) => p.id);
    const share = Math.floor(pot.amount / winners.length);
    let rem = pot.amount - share * winners.length;
    for (const id of winners) {
      const extra = rem > 0 ? 1 : 0;
      rem -= extra;
      payouts[id] = (payouts[id] ?? 0) + share + extra;
    }
    return { ...pot, winners };
  });
  for (const p of s.players) {
    if (payouts[p.id]) {
      p.stack += payouts[p.id];
      s.log.push({ street: 'showdown', id: p.id, type: 'win', amount: payouts[p.id] });
    }
  }
  s.result = { uncontested: false, pots: results, payouts, hands };
  s.complete = true;
}

function finishUncontested(s: HandState) {
  refundUncalled(s);
  const winner = s.players.find((p) => !p.folded)!;
  const total = s.players.reduce((a, p) => a + p.committed, 0);
  winner.stack += total;
  for (const p of s.players) p.bet = 0;
  s.toAct = -1;
  s.log.push({ street: s.street, id: winner.id, type: 'win', amount: total });
  s.result = {
    uncontested: true,
    pots: [{ amount: total, eligible: [winner.id], winners: [winner.id] }],
    payouts: { [winner.id]: total },
    hands: {},
  };
  s.complete = true;
}

/* ---------------------------- helpers ---------------------------- */

/** Pots built from chips already collected (excluding current street bets). */
export function collectedPots(s: HandState): Pot[] {
  return computePots(s.players.map((p) => ({ id: p.id, amount: p.committed - p.bet, folded: p.folded })));
}

export const totalPot = (s: HandState) => s.players.reduce((a, p) => a + p.committed, 0);

/** Sum of stacks + committed chips: must stay constant through a hand. */
export const chipsInPlay = (s: HandState) => s.players.reduce((a, p) => a + p.stack + (s.complete ? 0 : p.committed), 0);
