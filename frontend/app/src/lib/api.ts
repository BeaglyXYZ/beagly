// The backend's /v1 API (contract: packages/shared/src/api.ts, docs/design/api-contract.md).
// Every call goes to our backend, never to CoinGecko (frontend/app/CLAUDE.md).

import type {
  ApiError,
  FaucetResponse,
  FaucetStatusResponse,
  HintsResponse,
  LeaderboardResponse,
  PracticeNextResponse,
  PredictResponse,
  ProgressResponse,
  RelayInfo,
  RevealResponse,
  RoomResponse,
  RoomsResponse,
  RoundResponse,
  Side,
} from "@beagly/shared";
import { API_URL } from "./env";

/** A failed call, with the backend's error code and its plain-language message. */
export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly body?: unknown,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: { "content-type": "application/json", ...init?.headers },
    });
  } catch {
    throw new ApiFailure(
      0,
      "network",
      "Can't reach Beagly right now. Check your connection and try again.",
    );
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const e = (body as ApiError | null)?.error;
    throw new ApiFailure(
      res.status,
      e?.code ?? "error",
      e?.message ?? "Something went wrong.",
      body,
    );
  }
  return body as T;
}

const post = <T>(path: string, data: unknown) =>
  api<T>(path, { method: "POST", body: JSON.stringify(data) });

// ---------- Practice (no wallet) ----------
export const practiceNext = (exclude: number[] = []) =>
  api<PracticeNextResponse>(
    `/v1/practice/next${exclude.length ? `?exclude=${exclude.join(",")}` : ""}`,
  );
export const practicePredict = (setId: number, leafIndex: number, side: Side) =>
  post<PredictResponse>("/v1/practice/predict", { setId, leafIndex, side });

// ---------- Cards ----------
export const reveal = (setId: number, leafIndex: number) =>
  api<RevealResponse>(`/v1/reveal/${setId}/${leafIndex}`);
/** The Detective's hints for the card in play (only that card: the backend gates it). */
/** Quick cards need the deal that holds them (`deal`), Royale cards the room (`room`). */
export const hints = (setId: number, leafIndex: number, scope?: { deal?: string; room?: string }) =>
  api<HintsResponse>(
    `/v1/cards/${setId}/${leafIndex}/hints${
      scope?.deal ? `?deal=${scope.deal}` : scope?.room ? `?room=${scope.room}` : ""
    }`,
  );

// ---------- Relay, faucet ----------
export const relayInfo = () => api<RelayInfo>("/v1/relay");
export const faucet = (wallet: string) => post<FaucetResponse>("/v1/faucet", { wallet });
export const faucetStatus = (wallet: string) =>
  api<FaucetStatusResponse>(`/v1/faucet/status?wallet=${wallet}`);

// ---------- Battle Royale ----------
export const rooms = () => api<RoomsResponse>("/v1/rooms");
export const room = (address: string) => api<RoomResponse>(`/v1/rooms/${address}`);
export const roomByCode = (code: string) => api<RoomResponse>(`/v1/rooms/code/${code}`);
export const roomRound = (address: string) => api<RoundResponse>(`/v1/rooms/${address}/round`);

// ---------- Progress ----------
export const leaderboard = (
  period: "day" | "all" = "all",
  mode: "all" | "quick" | "royale" = "all",
) => api<LeaderboardResponse>(`/v1/leaderboard?period=${period}&mode=${mode}`);
export const progress = (wallet: string) => api<ProgressResponse>(`/v1/players/${wallet}/progress`);
