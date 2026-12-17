import type { ActionType, LegalActions, LogType, Street } from './engine';

/* ----------------------------- settings ----------------------------- */

export interface Settings {
  /** chips per buy-in (cash game) */
  buyIn: number;
  sb: number;
  bb: number;
  /** seconds per decision; 0 = unlimited */
  actionTime: number;
  /** extra seconds per player, used automatically */
  timeBank: number;
  allowRebuy: boolean;
  /** show current hand strength on the phone */
  handHint: boolean;
  /** show win % on the table during all-in run-outs */
  showEquity: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  buyIn: 2000,
  sb: 10,
  bb: 20,
  actionTime: 20,
  timeBank: 60,
  allowRebuy: true,
  handHint: true,
  showEquity: true,
};

export const MAX_PLAYERS = 10;
export const MIN_PLAYERS = 2;

const clampInt = (v: unknown, min: number, max: number, def: number) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

export function sanitizeSettings(input: Partial<Settings> | undefined): Settings {
  const s = { ...DEFAULT_SETTINGS, ...(input ?? {}) };
  const bb = clampInt(s.bb, 2, 100_000, DEFAULT_SETTINGS.bb);
  const sb = clampInt(s.sb, 1, bb, Math.max(1, Math.floor(bb / 2)));
  return {
    buyIn: clampInt(s.buyIn, bb * 10, 10_000_000, Math.max(bb * 100, 200)),
    sb,
    bb,
    actionTime: [0, 10, 15, 20, 30, 45, 60].includes(Number(s.actionTime)) ? Number(s.actionTime) : 20,
    timeBank: clampInt(s.timeBank, 0, 300, 60),
    allowRebuy: Boolean(s.allowRebuy),
    handHint: Boolean(s.handHint),
    showEquity: Boolean(s.showEquity),
  };
}

/* ------------------------------- views ------------------------------ */

export type Phase = 'lobby' | 'playing' | 'ended';
export type PreAction = 'check_fold' | 'call_any' | 'check' | null;

export interface PublicPlayer {
  id: string;
  name: string;
  /** seat index = join order (host may reorder in the lobby) */
  seat: number;
  ready: boolean;
  stack: number;
  /** total chips bought (cash game ledger) */
  buyIn: number;
  connected: boolean;
  sittingOut: boolean;
  sitOutNext: boolean;
  waitingForBB: boolean;
  pendingRebuy: boolean;
  leaving: boolean;
  /** dealt into the current hand */
  inHand: boolean;
  folded: boolean;
  allIn: boolean;
  /** chips in front of the player on this street */
  bet: number;
  lastAction: { type: LogType; amount: number } | null;
  /** face-up cards (only at showdown / all-in) */
  shownCards: string[] | null;
}

export interface PublicHand {
  handNo: number;
  street: Street;
  /** visible community cards */
  board: string[];
  /** pots collected so far (excludes chips in front of players) */
  pots: { amount: number; eligible: string[] }[];
  totalPot: number;
  buttonId: string;
  sbId: string;
  bbId: string;
  toActId: string | null;
  /** absolute server timestamp (ms) when the current decision times out */
  deadline: number | null;
  usingTimeBank: boolean;
  currentBet: number;
  /** min raise-to for the player to act (for the table hint) */
  minRaiseTo: number | null;
  complete: boolean;
  /** result, only once all cards are revealed */
  result: {
    uncontested: boolean;
    pots: { amount: number; winners: string[] }[];
    payouts: Record<string, number>;
    hands: Record<string, { name: string; best: string[] }>;
  } | null;
  /** win probability during all-in run-outs */
  equity: Record<string, number> | null;
  /** public action log of the current hand (no cards), oldest first */
  log: LiveAction[];
}

export interface LiveAction {
  id: string;
  name: string;
  street: Street;
  type: LogType;
  amount: number;
  allIn: boolean;
}

export interface HistoryAction {
  id: string;
  name: string;
  type: LogType;
  amount: number;
  allIn: boolean;
}

export interface HistoryEntry {
  handNo: number;
  board: string[];
  buttonId: string;
  sbId: string;
  bbId: string;
  /** total chips awarded */
  pot: number;
  uncontested: boolean;
  /** action log per street, with the community cards dealt on that street */
  streets: { street: Street; cards: string[]; actions: HistoryAction[] }[];
  winners: { id: string; name: string; amount: number; hand: string | null }[];
  /** showdown hands, best hand first */
  shown: { id: string; name: string; cards: string[]; hand: string; won: number }[];
}

export interface LedgerView {
  entries: { id: string; name: string; buyIn: number; finalStack: number; net: number }[];
  transfers: { from: string; to: string; amount: number }[];
  hands: number;
  durationMs: number;
}

export type YouView =
  | { role: 'host' }
  | {
      role: 'player';
      id: string;
      /** hostless mode: this player controls the room */
      isOwner: boolean;
      hole: string[];
      legal: LegalActions | null;
      preAction: PreAction;
      timeBank: number;
    };

export interface RoomView {
  code: string;
  /** 'host' = dedicated table screen; 'hostless' = a player (the owner) controls the game */
  mode: 'host' | 'hostless';
  ownerId: string | null;
  hostConnected: boolean;
  phase: Phase;
  settings: Settings;
  players: PublicPlayer[];
  hand: PublicHand | null;
  paused: boolean;
  endAfterHand: boolean;
  nextHandAt: number | null;
  /** last hand is over; waiting for the host to deal the next one */
  awaitingNext: boolean;
  waitingReason: string | null;
  serverNow: number;
  startedAt: number | null;
  history: HistoryEntry[];
  ledger: LedgerView | null;
  you: YouView;
}

/* ----------------------------- messages ----------------------------- */

export type ClientMsg =
  | { t: 'ping' }
  | { t: 'ready'; ready: boolean }
  | { t: 'action'; handNo: number; type: ActionType; amount?: number }
  | { t: 'preAction'; value: PreAction }
  | { t: 'sitOut'; value: boolean }
  | { t: 'rebuy' }
  | { t: 'leave' }
  // host only
  | { t: 'swap'; a: string; b: string }
  | { t: 'shuffleSeats' }
  | { t: 'kick'; id: string }
  | { t: 'start' }
  | { t: 'pause'; value: boolean }
  | { t: 'endGame' }
  | { t: 'newGame' }
  | { t: 'nextHand' }
  | { t: 'closeRoom' }
  | { t: 'settings'; settings: Partial<Settings> };

export type ServerMsg = { t: 'state'; view: RoomView } | { t: 'error'; message: string } | { t: 'pong' };

export const CLOSE_INVALID = 4001;
export const CLOSE_KICKED = 4003;
export const CLOSE_GONE = 4004;
export const CLOSE_LEFT = 4005;
