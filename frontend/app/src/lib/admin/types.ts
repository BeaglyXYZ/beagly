// Response shapes of the admin reads (backend/src/admin/service.ts). u64 / i64 values from the
// chain arrive as decimal strings; anything the backend could not read is null.

export interface KeyBalance {
  address: string;
  lamports: string;
  sol: number;
}

export interface AdminOverview {
  vault: {
    houseToken: string;
    balance: string;
    reservedLiability: string;
    totalFunded: string;
    totalWithdrawn: string;
    pnl: string;
    quickWon: string;
    quickPaid: string;
    royaleFees: string;
    predictions: string;
    playerWins: string;
    playerLosses: string;
    timeouts: string;
  };
  config: {
    authority: string;
    relayer: string;
    admins: string[];
    /** Bit mask: 1 Practice, 2 Quick, 4 Royale. */
    paused: number;
    params: {
      houseEdgeBps: number;
      maxLiabilityBps: number;
      quickDailyLimit: string;
      quickRevealTimeoutSecs: string;
      quickDealTtlSecs: string;
    };
  };
  royaleSettings: {
    pickTimeSecs: string;
    revealTimeSecs: string;
    roundsMax: number;
    allowedEntries: string[];
    maxPlayers: number;
    feeBps: number;
    minLeadSecs: string;
    maxLeadSecs: string;
    stuckTimeoutSecs: string;
  } | null;
  keys: {
    relayer: KeyBalance | null;
    faucet: KeyBalance | null;
    scheduler: KeyBalance | null;
  };
}

export interface AdminRoom {
  address: string;
  roomId: string;
  setId: number;
  private: boolean;
  creator: string | null;
  entry: string;
  players: number;
  maxPlayers: number;
  startsAt: number;
  status: string;
  rounds: number;
  startedAt: number | null;
  finishedAt: number | null;
  closedAt: number | null;
  createTx: string | null;
}

export interface AdminSet {
  setId: number;
  kind: string;
  ruleVersion: string;
  address: string;
  leafCount: number;
  nRug: number;
  root: string;
  publishTx: string | null;
  stake: string | null;
  used: number | null;
  left: number | null;
  revealedRecorded: number;
}

export interface AdminPlayer {
  wallet: string;
  playerAccount: string | null;
  firstSeenAt: number;
  lastSeenAt: number;
  predictions: number;
  correct: number;
  pnl: string;
  rooms: number;
}

export interface AdminLogEntry {
  id: number;
  admin: string;
  action: string;
  params: Record<string, unknown> | null;
  status: "prepared" | "confirmed" | "failed" | string;
  tx: string | null;
  at: number;
}

/** The actions backend/src/admin/service.ts `ACTIONS` accepts. */
export type AdminAction =
  | "schedule_room"
  | "set_royale_settings"
  | "set_pause"
  | "update_config"
  | "set_card_set_stake"
  | "fund_house";

export const AUTHORITY_ONLY: ReadonlySet<AdminAction> = new Set([
  "update_config",
  "set_card_set_stake",
]);

export const PAUSE_BITS = [
  { bit: 1, label: "Practice" },
  { bit: 2, label: "Quick" },
  { bit: 4, label: "Battle Royale" },
] as const;
