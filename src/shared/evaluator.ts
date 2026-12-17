import { type Card, rankOf, suitOf, RANKS } from './cards';

/**
 * Fast evaluator for 5–7 cards. Returns a comparable integer score:
 * category (0 high card … 8 straight flush) << 20 | five 4-bit rank slots.
 */
export const CATEGORY_NAMES = ['高牌', '一对', '两对', '三条', '顺子', '同花', '葫芦', '四条', '同花顺'] as const;

function make(cat: number, ranks: number[]): number {
  let v = cat;
  for (let i = 0; i < 5; i++) v = (v << 4) | (ranks[i] ?? 0);
  return v;
}

function straightHigh(mask: number): number {
  for (let hi = 12; hi >= 4; hi--) {
    const m = 0b11111 << (hi - 4);
    if ((mask & m) === m) return hi;
  }
  // wheel A-2-3-4-5
  const wheel = (1 << 12) | 0b1111;
  if ((mask & wheel) === wheel) return 3;
  return -1;
}

function topBits(mask: number, n: number, exclude: number[] = []): number[] {
  const out: number[] = [];
  for (let r = 12; r >= 0 && out.length < n; r--) {
    if (mask & (1 << r) && !exclude.includes(r)) out.push(r);
  }
  return out;
}

export function evaluate(cards: readonly Card[]): number {
  const rankCount = new Array<number>(13).fill(0);
  const suitMask = [0, 0, 0, 0];
  const suitCount = [0, 0, 0, 0];
  let rankMask = 0;
  for (const c of cards) {
    const r = rankOf(c);
    const s = suitOf(c);
    rankCount[r]++;
    suitMask[s] |= 1 << r;
    suitCount[s]++;
    rankMask |= 1 << r;
  }
  // With ≤7 cards a flush excludes quads / full house, so it can be resolved first.
  for (let s = 0; s < 4; s++) {
    if (suitCount[s] >= 5) {
      const sf = straightHigh(suitMask[s]);
      if (sf >= 0) return make(8, [sf]);
      return make(5, topBits(suitMask[s], 5));
    }
  }
  const quads: number[] = [];
  const trips: number[] = [];
  const pairs: number[] = [];
  for (let r = 12; r >= 0; r--) {
    if (rankCount[r] === 4) quads.push(r);
    else if (rankCount[r] === 3) trips.push(r);
    else if (rankCount[r] === 2) pairs.push(r);
  }
  if (quads.length) {
    const q = quads[0];
    return make(7, [q, ...topBits(rankMask, 1, [q])]);
  }
  if (trips.length && (trips.length >= 2 || pairs.length)) {
    const t = trips[0];
    const p = Math.max(trips[1] ?? -1, pairs[0] ?? -1);
    return make(6, [t, p]);
  }
  const st = straightHigh(rankMask);
  if (st >= 0) return make(4, [st]);
  if (trips.length) {
    const t = trips[0];
    return make(3, [t, ...topBits(rankMask, 2, [t])]);
  }
  if (pairs.length >= 2) {
    const [p1, p2] = pairs;
    return make(2, [p1, p2, ...topBits(rankMask, 1, [p1, p2])]);
  }
  if (pairs.length === 1) {
    const p = pairs[0];
    return make(1, [p, ...topBits(rankMask, 3, [p])]);
  }
  return make(0, topBits(rankMask, 5));
}

export const categoryOf = (score: number) => score >> 20;
const slot = (score: number, i: number) => (score >> (16 - i * 4)) & 0xf;
const rn = (r: number) => (RANKS[r] === 'T' ? '10' : RANKS[r]);

/** Chinese description, e.g. "葫芦 K满7". */
export function describe(score: number): string {
  const cat = categoryOf(score);
  const a = rn(slot(score, 0));
  const b = rn(slot(score, 1));
  switch (cat) {
    case 8:
      return slot(score, 0) === 12 ? '皇家同花顺' : `同花顺 ${a}高`;
    case 7:
      return `四条 ${a}`;
    case 6:
      return `葫芦 ${a}满${b}`;
    case 5:
      return `同花 ${a}高`;
    case 4:
      return `顺子 ${a}高`;
    case 3:
      return `三条 ${a}`;
    case 2:
      return `两对 ${a}和${b}`;
    case 1:
      return `一对 ${a}`;
    default:
      return `高牌 ${a}`;
  }
}

/** Returns the 5 cards forming the best hand (for highlighting). */
export function bestFive(cards: readonly Card[]): Card[] {
  if (cards.length <= 5) return [...cards];
  const target = evaluate(cards);
  const n = cards.length;
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++)
      for (let c = b + 1; c < n; c++)
        for (let d = c + 1; d < n; d++)
          for (let e = d + 1; e < n; e++) {
            const five = [cards[a], cards[b], cards[c], cards[d], cards[e]];
            if (evaluate(five) === target) return five;
          }
  return cards.slice(0, 5);
}

/** Description for 2–7 cards (pre-flop hints use pair / high card only). */
export function describeAny(cards: readonly Card[]): string {
  if (cards.length >= 5) return describe(evaluate(cards));
  const ranks = cards.map(rankOf).sort((x, y) => y - x);
  for (let i = 0; i < ranks.length - 1; i++) {
    if (ranks[i] === ranks[i + 1]) return `一对 ${rn(ranks[i])}`;
  }
  return ranks.length ? `高牌 ${rn(ranks[0])}` : '';
}
