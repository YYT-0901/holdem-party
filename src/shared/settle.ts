export interface LedgerEntry {
  id: string;
  name: string;
  buyIn: number;
  finalStack: number;
}

export interface Transfer {
  from: string;
  to: string;
  amount: number;
}

/** Net result per player: final stack − total buy-in. */
export const netOf = (e: LedgerEntry) => e.finalStack - e.buyIn;

/**
 * Greedy settlement: repeatedly match the biggest loser with the biggest winner.
 * Produces at most n−1 transfers (scorekeeping only — no real money involved).
 */
export function settle(entries: readonly LedgerEntry[]): Transfer[] {
  const debtors = entries.map((e) => ({ id: e.id, v: -netOf(e) })).filter((x) => x.v > 0);
  const creditors = entries.map((e) => ({ id: e.id, v: netOf(e) })).filter((x) => x.v > 0);
  const out: Transfer[] = [];
  debtors.sort((a, b) => b.v - a.v);
  creditors.sort((a, b) => b.v - a.v);
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const amt = Math.min(debtors[i].v, creditors[j].v);
    if (amt > 0) out.push({ from: debtors[i].id, to: creditors[j].id, amount: amt });
    debtors[i].v -= amt;
    creditors[j].v -= amt;
    if (debtors[i].v === 0) i++;
    if (creditors[j].v === 0) j++;
  }
  return out;
}
