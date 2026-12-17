export interface Contribution {
  id: string;
  amount: number;
  folded: boolean;
}

export interface Pot {
  amount: number;
  eligible: string[];
}

/**
 * Splits total contributions into main pot + side pots.
 * Folded players' chips stay in the pots, but they are never eligible.
 */
export function computePots(contribs: readonly Contribution[]): Pot[] {
  const levels = [...new Set(contribs.map((c) => c.amount).filter((a) => a > 0))].sort((a, b) => a - b);
  const pots: Pot[] = [];
  let prev = 0;
  for (const level of levels) {
    let amount = 0;
    for (const c of contribs) amount += Math.min(c.amount, level) - Math.min(c.amount, prev);
    const eligible = contribs.filter((c) => !c.folded && c.amount >= level).map((c) => c.id);
    prev = level;
    if (amount <= 0) continue;
    const last = pots[pots.length - 1];
    if (eligible.length === 0) {
      // Only folded players reached this level (should not happen after uncalled-bet refunds).
      if (last) last.amount += amount;
      else pots.push({ amount, eligible });
      continue;
    }
    if (last && sameSet(last.eligible, eligible)) last.amount += amount;
    else pots.push({ amount, eligible });
  }
  return pots;
}

function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x));
}
