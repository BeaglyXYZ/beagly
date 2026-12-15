// Made-up admin data for designing /admin without an admin wallet. Development only: opened with
// /admin?mock=1 under `next dev`, never in a production build. Nothing here is real or onchain.

import type { ActionResult, ActionStep, AdminSession } from "./client";
import type { AdminLogEntry, AdminOverview, AdminPlayer, AdminRoom, AdminSet } from "./types";

export const MOCK_TOKEN = "mock";

/** True under `next dev` when the URL has ?mock=1. */
export function mockWanted(): boolean {
  if (process.env.NODE_ENV !== "development" || typeof window === "undefined") return false;
  return new URLSearchParams(window.location.search).get("mock") === "1";
}

const W = [
  "MASi45ub7Qe4ZE36UT5G6cU4ud8Fhhe4deS4F3cw9KTA",
  "b8dLcukC7edhDQ7cn5d4gEYkbUrMWeWQLGsCmrG6dLaY",
  "yNoVKf58ZTBqNAYT3j5qcdsyuMNmPfYetW5v6JXmj54o",
  "mLidkuVKnRyjP2WPBg8Y4ErK9pGSSxY6BVScJy9uUxcJ",
  "nTPkyRFA6CAFjF1YveCHK1ATbQgdM9mwZgikp4Wzxrxk",
  "tcSSSS7XhS4D5EVB8Nf471dAb7Qg25xEgRAhHPfQX88w",
  "YWXXL6A7pNpHXvmBa2EaQAmb2qaLix6mwHaQBPrFbbrZ",
  "NhFgtsqwDtGuSptFDaYPo22sJXHDmfPVtoPQ6F7FXDNE",
  "Xgzgv1XiPti6vj8RsnqDXyCUshN6toSWSp6oBB92AezW",
  "tiAgufXjPAcc921toi7ap9UxDuxE2HEKZGqeMHbTv94p",
  "PzWjeuzaTuyZ9bAaZ2xVrCf1rtACAXgo8c4MkaacXsr7",
  "yc4GDJ3r7ZVc2qz5VMgZfZDmJVZbtXZGmayyHczDvV9T",
  "8SVM5jGU5EjLs8zrAnijQAHy9WFp7SyYBjvFBnUZSNTD",
  "PM6oQ2NcWVn2RNagKZ58sFy76HJ3zrCJq9uUwkuHSAbZ",
  "dYmM6J4tmCUz5J2h6tH6fwF5Hx8W1NcTJg93anG8BH4C",
  "DLhLaqEKVZkCJPt2H312oZcDZXGV7juiUjYbvySZLmEF",
] as const;
const SIG = [
  "NDvynoh9SP4v915hpyHUB46jvRxZjKfGmK3WCBJV1HQNcMG3yLEPC1NR6XJZiDGZr16Hu6ASe3S2LLhF6eawqAjz",
  "nsyfRqMoYAKogiA3uvnzZhUomtZ9aqZdvut2uketznkmiF6239hQ7RvVc4h2hbkGYH1Wt5pZzb6ja5ppXHt5wHG",
  "oqEFpiWYwR5XkKr3ghiD5fANHipmLgd91X4YJk7mEkYKnaKWWWr8zcDL6X2KW5uZVJREE5e6ApaHQ9fuhZJy8nQF",
] as const;

const AUTHORITY = W[0];
const now = () => Math.floor(Date.now() / 1000);

export const mockSession = (): AdminSession => ({
  token: MOCK_TOKEN,
  wallet: AUTHORITY,
  expiresAt: now() + 12 * 3600,
});

const overview = (): AdminOverview => ({
  vault: {
    houseToken: W[1],
    balance: "48210500000",
    reservedLiability: "1840000000",
    totalFunded: "50000000000",
    totalWithdrawn: "0",
    pnl: "-1789500000",
    quickWon: "6412000000",
    quickPaid: "8423500000",
    royaleFees: "222000000",
    predictions: "1284",
    playerWins: "703",
    playerLosses: "569",
    timeouts: "12",
  },
  config: {
    authority: AUTHORITY,
    relayer: W[2],
    admins: [AUTHORITY, W[3]],
    paused: 0,
    params: {
      houseEdgeBps: 300,
      maxLiabilityBps: 200,
      quickDailyLimit: "50000000",
      quickRevealTimeoutSecs: "600",
      quickDealTtlSecs: "1800",
    },
  },
  royaleSettings: {
    pickTimeSecs: "20",
    revealTimeSecs: "8",
    roundsMax: 10,
    allowedEntries: ["1000000", "5000000", "10000000"],
    maxPlayers: 16,
    feeBps: 200,
    minLeadSecs: "60",
    maxLeadSecs: "86400",
    stuckTimeoutSecs: "3600",
  },
  keys: {
    relayer: { address: W[2], lamports: "4210000000", sol: 4.21 },
    faucet: { address: W[4], lamports: "880000000", sol: 0.88 },
    scheduler: { address: W[3], lamports: "120000000", sol: 0.12 },
  },
});

const STATUS = ["open", "open", "running", "finished", "finished", "cancelled", "finished"];
const rooms = (): AdminRoom[] =>
  STATUS.map((status, i) => {
    const startsAt = now() + (2 - i) * 900;
    const started = status !== "open" && status !== "cancelled";
    return {
      address: W[5 + i] as string,
      roomId: String(1040 - i),
      setId: 3,
      private: i % 3 === 1,
      creator: i % 3 === 1 ? (W[8 + i] ?? null) : null,
      entry: ["1000000", "5000000", "10000000"][i % 3] as string,
      players: [3, 1, 9, 16, 6, 1, 4][i] as number,
      maxPlayers: 16,
      startsAt,
      status,
      rounds: status === "finished" ? 3 + i : status === "running" ? 2 : 0,
      startedAt: started ? startsAt : null,
      finishedAt: status === "finished" ? startsAt + 420 : null,
      closedAt: status === "finished" && i > 4 ? startsAt + 600 : null,
      createTx: SIG[i % 3] as string,
    };
  });

const sets = (): AdminSet[] => [
  {
    setId: 3,
    kind: "royale",
    ruleVersion: "R6v1",
    address: W[13],
    leafCount: 240,
    nRug: 151,
    root: "7f3a9c0e5b2d4f61a8e9c3b7d0f2e4a6c8b1d3f5a7e9c2b4d6f8a0c3e5b7d9f1",
    publishTx: SIG[0],
    stake: null,
    used: null,
    left: null,
    revealedRecorded: 96,
  },
  {
    setId: 2,
    kind: "quick",
    ruleVersion: "R6v1",
    address: W[14],
    leafCount: 500,
    nRug: 318,
    root: "c41e8b2f6a9d0357e1b4c8f2a6d9e03b7c1f5a8d2e6b9c04f7a1d5e8b2c6f9a3",
    publishTx: SIG[1],
    stake: "1000000",
    used: 412,
    left: 88,
    revealedRecorded: 409,
  },
  {
    setId: 1,
    kind: "practice",
    ruleVersion: "R6v1",
    address: W[15],
    leafCount: 300,
    nRug: 187,
    root: "0a9e7c5b3d1f8e6a4c2b0d9f7e5a3c1b8d6f4e2a0c9b7d5f3e1a8c6b4d2f0e9a",
    publishTx: SIG[2],
    stake: null,
    used: null,
    left: null,
    revealedRecorded: 300,
  },
];

const players = (): AdminPlayer[] =>
  W.slice(4).map((wallet, i) => {
    const predictions = [214, 167, 120, 98, 77, 61, 44, 38, 25, 19, 9, 3][i] ?? 1;
    return {
      wallet,
      playerAccount: i === 11 ? null : (W[(i + 7) % W.length] as string),
      firstSeenAt: now() - (12 - i) * 86400,
      lastSeenAt: now() - i * 1800,
      predictions,
      correct: Math.round(predictions * (0.62 - i * 0.02)),
      pnl: String((i % 2 ? -1 : 1) * (14 - i) * 1_250_000),
      rooms: (12 - i) % 5,
    };
  });

const ACTIONS = [
  ["schedule_room", { entry: "5000000", setId: 3 }],
  ["set_pause", { paused: 0 }],
  ["fund_house", { amount: "10000000000" }],
  ["set_royale_settings", { pickTimeSecs: 20 }],
  ["update_config", { houseEdgeBps: 300 }],
  ["set_card_set_stake", { setId: 2, stake: "1000000" }],
] as const;
const log = (): AdminLogEntry[] =>
  Array.from({ length: 14 }, (_, i) => {
    const [action, params] = ACTIONS[i % ACTIONS.length] as (typeof ACTIONS)[number];
    const status = i === 2 ? "failed" : i === 0 ? "prepared" : "confirmed";
    return {
      id: 200 - i,
      admin: i % 4 === 3 ? W[3] : AUTHORITY,
      action,
      params: { ...params },
      status,
      tx: status === "prepared" ? null : (SIG[i % 3] as string),
      at: now() - i * 5400,
    };
  });

const later = <T>(f: () => T, ms = 450) => new Promise<T>((r) => setTimeout(() => r(f()), ms));

/** The same reads as `adminReads`, made up. */
export const mockReads = {
  overview: () => later(overview),
  rooms: () => later(() => ({ rooms: rooms() })),
  sets: () => later(() => ({ sets: sets() })),
  players: (limit: number, offset: number) =>
    later(() => {
      const all = players();
      return { total: all.length, players: all.slice(offset, offset + limit) };
    }),
  log: () => later(() => ({ entries: log() })),
};

/** An action that walks through the steps and "confirms" without touching the chain. */
export async function mockAction(onStep: (s: ActionStep) => void): Promise<ActionResult> {
  onStep("preparing");
  await later(() => 0, 600);
  onStep("signing");
  await later(() => 0, 900);
  onStep("confirming");
  await later(() => 0, 700);
  return { id: 999, status: "confirmed", signature: SIG[0] } as ActionResult;
}
