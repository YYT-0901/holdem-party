import { describe, expect, it } from 'vitest';
import { parseCards, type Card } from '../src/shared/cards';
import {
  applyAction,
  chipsInPlay,
  collectedPots,
  legalActions,
  startHand,
  type HandState,
  type ActionType,
} from '../src/shared/engine';
import { computePots } from '../src/shared/pots';
import { settle } from '../src/shared/settle';
import { computeEquity } from '../src/shared/equity';

/** Build a stacked deck: holes[i] = "AsKs" for player i, board = "Ks Kh 7d 2c 9h". */
function deckFor(n: number, button: number, holes: string[], board = ''): Card[] {
  const used = new Set<Card>();
  const deck: (Card | null)[] = new Array(52).fill(null);
  const hc = holes.map((h) => (h ? parseCards(h.replace(/(..)(..)/, '$1 $2')) : []));
  let pos = 0;
  for (let r = 0; r < 2; r++) {
    for (let k = 1; k <= n; k++) {
      const i = (button + k) % n;
      const c = hc[i]?.[r];
      if (c !== undefined) {
        deck[pos] = c;
        used.add(c);
      }
      pos++;
    }
  }
  const b = board ? parseCards(board) : [];
  const slots = [pos + 1, pos + 2, pos + 3, pos + 5, pos + 7]; // burns at pos, pos+4, pos+6
  b.forEach((c, i) => {
    deck[slots[i]] = c;
    used.add(c);
  });
  const rest: Card[] = [];
  for (let c = 0; c < 52; c++) if (!used.has(c)) rest.push(c);
  return deck.map((c) => (c === null ? rest.shift()! : c));
}

const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`);

function hand(stacks: number[], opts: Partial<{ button: number; holes: string[]; board: string; sb: number; bb: number }> = {}) {
  const n = stacks.length;
  const button = opts.button ?? 0;
  const hu = n === 2;
  const sbIdx = hu ? button : (button + 1) % n;
  const bbIdx = hu ? (button + 1) % n : (button + 2) % n;
  return startHand({
    handNo: 1,
    players: ids(n).map((id, i) => ({ id, stack: stacks[i] })),
    button,
    sbIdx,
    bbIdx,
    sb: opts.sb ?? 10,
    bb: opts.bb ?? 20,
    deck: opts.holes ? deckFor(n, button, opts.holes, opts.board) : undefined,
  });
}

const cur = (s: HandState) => s.players[s.toAct]?.id;
const act = (s: HandState, type: ActionType, amount = 0) => applyAction(s, cur(s)!, type, amount);

describe('blinds and action order', () => {
  it('3+ players: UTG acts first pre-flop, left of button post-flop', () => {
    const s = hand([1000, 1000, 1000, 1000]);
    expect(s.players[1].bet).toBe(10);
    expect(s.players[2].bet).toBe(20);
    expect(cur(s)).toBe('p3');
    act(s, 'call');
    act(s, 'call'); // button
    act(s, 'call'); // sb
    expect(cur(s)).toBe('p2'); // BB option
    act(s, 'check');
    expect(s.street).toBe('flop');
    expect(cur(s)).toBe('p1');
  });

  it('heads-up: button is SB, acts first pre-flop and last post-flop', () => {
    const s = hand([1000, 1000], { button: 0 });
    expect(s.players[0].bet).toBe(10);
    expect(s.players[1].bet).toBe(20);
    expect(cur(s)).toBe('p0');
    act(s, 'call');
    expect(cur(s)).toBe('p1');
    act(s, 'check');
    expect(s.street).toBe('flop');
    expect(cur(s)).toBe('p1');
    act(s, 'check');
    expect(cur(s)).toBe('p0');
  });

  it('big blind keeps the option to raise when everyone limps', () => {
    const s = hand([1000, 1000, 1000]);
    act(s, 'call');
    act(s, 'call');
    expect(cur(s)).toBe('p2');
    const la = legalActions(s)!;
    expect(la.canCheck).toBe(true);
    expect(la.canRaise).toBe(true);
    expect(la.minRaiseTo).toBe(40);
  });

  it('short big blind all-in still requires calling the full big blind', () => {
    const s = hand([1000, 15], { button: 0 });
    expect(s.players[1].allIn).toBe(true);
    const la = legalActions(s)!;
    expect(la.callAmount).toBe(10);
    expect(la.canRaise).toBe(false);
    act(s, 'call');
    expect(s.complete).toBe(true);
    expect(s.players[0].stack + s.players[1].stack).toBe(1015);
  });
});

describe('raising rules', () => {
  it('minimum raise equals the previous raise increment', () => {
    const s = hand([1000, 1000, 1000, 1000]);
    act(s, 'raise', 60); // +40
    expect(legalActions(s)!.minRaiseTo).toBe(100);
    expect(() => act(s, 'raise', 90)).toThrow();
    act(s, 'raise', 150); // +90
    expect(legalActions(s)!.minRaiseTo).toBe(240);
  });

  it('incomplete all-in raise does not reopen betting for players who acted', () => {
    // p0 = button(UTG 3-handed), p1 = SB, p2 = BB with 150
    const s = hand([1000, 1000, 150]);
    act(s, 'raise', 100); // p0, increment 80
    act(s, 'call'); // p1
    act(s, 'allin'); // p2 → 150, increment 50 < 80
    expect(cur(s)).toBe('p0');
    let la = legalActions(s)!;
    expect(la.callAmount).toBe(50);
    expect(la.canRaise).toBe(false);
    act(s, 'call');
    la = legalActions(s)!;
    expect(cur(s)).toBe('p1');
    expect(la.canRaise).toBe(false);
  });

  it('cumulative short all-ins that add up to a full raise reopen betting', () => {
    // p0 btn, p1 sb, p2 bb, p3 utg(150), p4(190)
    const s = hand([1000, 1000, 1000, 150, 190], { button: 0 });
    // order: p3, p4, p0, p1, p2
    act(s, 'raise', 100); // p3? p3 has 150 → raise to 100, increment 80
    act(s, 'call'); // p4 calls 100
    act(s, 'call'); // p0 calls 100
    act(s, 'call'); // p1
    act(s, 'call'); // p2
    expect(s.street).toBe('flop');
  });

  it('cumulative incomplete raises reopen (TDA rule)', () => {
    // p0 btn, p1 sb, p2 bb, p3 (big), p4 150, p5 190
    const s = hand([1000, 1000, 1000, 1000, 150, 190], { button: 0 });
    act(s, 'raise', 100); // p3 +80
    act(s, 'allin'); // p4 → 150 (+50, incomplete)
    act(s, 'allin'); // p5 → 190 (+40, incomplete)
    act(s, 'fold'); // p0
    act(s, 'fold'); // p1
    act(s, 'call'); // p2 calls 190 (still has chips behind)
    expect(cur(s)).toBe('p3');
    // 190 - 100 = 90 ≥ 80 → p3 may re-raise
    expect(legalActions(s)!.canRaise).toBe(true);
  });

  it('cannot raise when every opponent is all-in', () => {
    const s = hand([1000, 1000], { button: 0 });
    act(s, 'raise', 1000); // p0 all-in
    const la = legalActions(s)!;
    expect(la.canRaise).toBe(false);
    expect(la.callAmount).toBe(980);
  });
});

describe('pots and showdown', () => {
  it('computes side pots (spec example)', () => {
    const pots = computePots([
      { id: 'A', amount: 100, folded: false },
      { id: 'B', amount: 300, folded: false },
      { id: 'C', amount: 500, folded: false },
      { id: 'D', amount: 500, folded: true },
    ]);
    expect(pots).toEqual([
      { amount: 400, eligible: ['A', 'B', 'C'] },
      { amount: 600, eligible: ['B', 'C'] },
      { amount: 400, eligible: ['C'] },
    ]);
  });

  it('awards main and side pots to different winners', () => {
    // p0 btn 1000, p1 sb 100, p2 bb 300 → p1 best, p2 second, p0 worst
    const s = hand([1000, 100, 300], {
      holes: ['7c2d', 'AsAh', 'KsKh'],
      board: 'Ad Kd 9c 5s 3h',
    });
    act(s, 'raise', 1000); // p0 all-in shove
    act(s, 'call'); // p1 all-in 100
    act(s, 'call'); // p2 all-in 300
    expect(s.complete).toBe(true);
    expect(s.runoutFrom).toBe(0);
    const r = s.result!;
    expect(r.payouts.p1).toBe(300); // main pot 100×3
    expect(r.payouts.p2).toBe(400); // side pot 200×2
    expect(s.players[0].stack).toBe(700); // uncalled 700 refunded
    expect(chipsInPlay(s)).toBe(1400);
  });

  it('splits pots and gives the odd chip left of the button', () => {
    // sb 5 / bb 10, p0 btn calls, p1 sb folds (5 dead), p2 checks → pot 25
    const s = hand([1000, 1000, 1000], {
      sb: 5,
      bb: 10,
      holes: ['Ac2d', '3c4d', 'Ad2h'],
      board: 'Ks Qs Jh 9d 8c',
    });
    act(s, 'call');
    act(s, 'fold');
    act(s, 'check');
    for (let i = 0; i < 6; i++) act(s, 'check');
    expect(s.complete).toBe(true);
    expect(s.result!.payouts.p2).toBe(13);
    expect(s.result!.payouts.p0).toBe(12);
  });

  it('uncontested winner gets the pot and the uncalled bet back', () => {
    const s = hand([1000, 1000, 1000]);
    act(s, 'raise', 80);
    act(s, 'fold');
    act(s, 'fold');
    expect(s.complete).toBe(true);
    expect(s.result!.uncontested).toBe(true);
    expect(s.players[0].stack).toBe(1030);
  });

  it('collected pots exclude current street bets', () => {
    const s = hand([1000, 1000, 1000]);
    act(s, 'call');
    act(s, 'call');
    act(s, 'check');
    act(s, 'bet', 40);
    expect(collectedPots(s)).toEqual([{ amount: 60, eligible: ['p0', 'p1', 'p2'] }]);
  });
});

describe('random simulation', () => {
  it('conserves chips and always finishes over thousands of hands', () => {
    for (let h = 0; h < 4000; h++) {
      const n = 2 + Math.floor(Math.random() * 9);
      const stacks = Array.from({ length: n }, () => 1 + Math.floor(Math.random() * 3000));
      const button = Math.floor(Math.random() * n);
      const s = hand(stacks, { button });
      const total = stacks.reduce((a, b) => a + b, 0);
      let guard = 0;
      while (!s.complete) {
        expect(chipsInPlay(s)).toBe(total);
        const la = legalActions(s)!;
        expect(la).not.toBeNull();
        const r = Math.random();
        if (r < 0.15) act(s, 'fold');
        else if (r < 0.55) act(s, la.canCheck ? 'check' : 'call');
        else if (la.canRaise && r < 0.85) {
          const to = la.minRaiseTo + Math.floor(Math.random() * (la.maxRaiseTo - la.minRaiseTo + 1));
          act(s, la.isBet ? 'bet' : 'raise', to);
        } else if (la.canRaise) act(s, 'allin');
        else act(s, la.canCheck ? 'check' : 'call');
        if (++guard > 500) throw new Error('hand did not finish');
      }
      const after = s.players.reduce((a, p) => a + p.stack, 0);
      expect(after).toBe(total);
      expect(s.players.every((p) => p.stack >= 0)).toBe(true);
    }
  });
});

describe('ledger & equity', () => {
  it('settles with minimal transfers', () => {
    const t = settle([
      { id: 'a', name: 'a', buyIn: 2000, finalStack: 3500 },
      { id: 'b', name: 'b', buyIn: 2000, finalStack: 1700 },
      { id: 'c', name: 'c', buyIn: 4000, finalStack: 2800 },
    ]);
    expect(t).toEqual([
      { from: 'c', to: 'a', amount: 1200 },
      { from: 'b', to: 'a', amount: 300 },
    ]);
  });

  it('computes river equity exactly', () => {
    const eq = computeEquity([parseCards('As Ah'), parseCards('Ks Kh')], parseCards('2c 7d 9h Js 3d'));
    expect(eq).toEqual([1, 0]);
    const eq2 = computeEquity([parseCards('As Ah'), parseCards('Ks Kh')], parseCards('2c 7d 9h'));
    expect(eq2[0]).toBeGreaterThan(0.9);
  });
});
