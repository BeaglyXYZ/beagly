// The subset of the Solana Actions spec that the Daily Challenge uses.
// Source: solana-developers/solana-actions, packages/actions-spec (SPEC-v2.3.md, index.d.ts) and
// packages/solana-actions/src/{constants,utils}.ts (CORS headers, X-Action-Version,
// X-Blockchain-Ids). Typed here instead of adding @solana/actions, which pulls in web3.js v1.

/** Highest spec feature we use: `external-link` linked actions (v2.3). */
export const ACTION_VERSION = "2.3";

/** CAIP-2 id of Solana devnet, as `BLOCKCHAIN_IDS.devnet` in @solana/actions. */
export const DEVNET_BLOCKCHAIN_ID = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1";

/** SPL Memo program v2. */
export const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";

/**
 * Headers for every Actions route and `actions.json` (spec "OPTIONS response": `*` origin,
 * `GET,POST,PUT,OPTIONS`, and at least `Content-Type, Authorization, Content-Encoding,
 * Accept-Encoding`). Same values as `ACTIONS_CORS_HEADERS` + `createActionHeaders` in
 * @solana/actions. `*` belongs on these routes only, never on the rest of the API.
 */
export const ACTION_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Accept-Action-Version, X-Accept-Blockchain-Ids",
  "Access-Control-Expose-Headers": "X-Action-Version, X-Blockchain-Ids",
  "X-Action-Version": ACTION_VERSION,
  "X-Blockchain-Ids": DEVNET_BLOCKCHAIN_ID,
};

export interface ActionError {
  message: string;
}

export type LinkedActionType = "transaction" | "message" | "post" | "external-link";

export interface LinkedAction {
  type: LinkedActionType;
  href: string;
  label: string;
}

export interface Action<T extends "action" | "completed" = "action"> {
  type: T;
  icon: string;
  title: string;
  description: string;
  label: string;
  disabled?: boolean;
  links?: { actions: LinkedAction[] };
  error?: ActionError;
}

export type NextAction = Action<"action"> | Omit<Action<"completed">, "links">;

export interface TransactionResponse {
  type: "transaction";
  transaction: string;
  message?: string;
  links?: { next: { type: "inline"; action: NextAction } | { type: "post"; href: string } };
}

export interface ExternalLinkResponse {
  type: "external-link";
  externalLink: string;
  message?: string;
}

export interface ActionsJson {
  rules: { pathPattern: string; apiPath: string }[];
}
