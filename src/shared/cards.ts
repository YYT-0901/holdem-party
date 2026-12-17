/**
 * Card encoding: 0..51. rank = card >> 2 (0 = "2" ... 12 = "A"), suit = card & 3 (0♠ 1♥ 2♦ 3♣).
 */
export type Card = number;

export const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A'] as const;
export const SUITS = ['s', 'h', 'd', 'c'] as const;
export const SUIT_SYMBOL: Record<string, string> = { s: '♠', h: '♥', d: '♦', c: '♣' };

export const rankOf = (c: Card) => c >> 2;
export const suitOf = (c: Card) => c & 3;

export function cardToString(c: Card): string {
  return RANKS[rankOf(c)] + SUITS[suitOf(c)];
}

export function parseCard(s: string): Card {
  const r = RANKS.indexOf(s[0].toUpperCase() as (typeof RANKS)[number]);
  const su = SUITS.indexOf(s[1].toLowerCase() as (typeof SUITS)[number]);
  if (r < 0 || su < 0) throw new Error(`Bad card: ${s}`);
  return (r << 2) | su;
}

export const parseCards = (s: string): Card[] => s.trim().split(/\s+/).filter(Boolean).map(parseCard);

/** Cryptographically secure random integer in [0, max). */
export function secureRandomInt(max: number): number {
  if (max <= 0) throw new Error('max must be > 0');
  const limit = Math.floor(0x100000000 / max) * max;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % max;
  }
}

/** Fisher–Yates shuffle with CSPRNG. */
export function shuffledDeck(): Card[] {
  const deck = Array.from({ length: 52 }, (_, i) => i);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = secureRandomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}
