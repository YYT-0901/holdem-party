import type { Card } from './cards';
import { evaluate } from './evaluator';

/**
 * Win equity (0..1, ties split) for each hand given a partial board.
 * Exact enumeration when cheap, Monte Carlo otherwise.
 */
export function computeEquity(holes: Card[][], board: Card[], dead: Card[] = [], samples = 1500): number[] {
  const used = new Set<Card>([...holes.flat(), ...board, ...dead]);
  const remaining: Card[] = [];
  for (let c = 0; c < 52; c++) if (!used.has(c)) remaining.push(c);
  const need = 5 - board.length;
  const wins = new Array<number>(holes.length).fill(0);
  let total = 0;

  const score = (full: Card[]) => {
    let best = -1;
    let winners: number[] = [];
    holes.forEach((h, i) => {
      const v = evaluate([...h, ...full]);
      if (v > best) {
        best = v;
        winners = [i];
      } else if (v === best) winners.push(i);
    });
    for (const w of winners) wins[w] += 1 / winners.length;
    total++;
  };

  if (need === 0) {
    score(board);
  } else if (combos(remaining.length, need) <= 2000) {
    const pick: Card[] = [];
    const rec = (start: number) => {
      if (pick.length === need) {
        score([...board, ...pick]);
        return;
      }
      for (let i = start; i < remaining.length; i++) {
        pick.push(remaining[i]);
        rec(i + 1);
        pick.pop();
      }
    };
    rec(0);
  } else {
    const arr = [...remaining];
    for (let s = 0; s < samples; s++) {
      for (let k = 0; k < need; k++) {
        const j = k + Math.floor(Math.random() * (arr.length - k));
        [arr[k], arr[j]] = [arr[j], arr[k]];
      }
      score([...board, ...arr.slice(0, need)]);
    }
  }
  return wins.map((w) => (total ? w / total : 0));
}

function combos(n: number, k: number): number {
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}
