"use client";

import type { AdminOverview, KeyBalance } from "@/lib/admin/types";
import { PAUSE_BITS } from "@/lib/admin/types";
import { count, tusdc, UNKNOWN } from "@/lib/format";
import { Addr, bps, Panel, Stat, Stats, secs } from "./ui";

const sol = (k: KeyBalance | null) =>
  k ? `${k.sol.toLocaleString("en-US", { maximumFractionDigits: 3 })} SOL` : UNKNOWN;

const num = (v: string | null | undefined) => (v == null ? null : count(Number(v)));

/** Vault, config, Royale settings and the backend keys' SOL, as labelled cards. */
export function Overview({ o }: { o: AdminOverview }) {
  const v = o.vault;
  const c = o.config;
  const r = o.royaleSettings;
  const pnl = v.pnl == null ? null : Number(v.pnl);
  return (
    <div className="flex flex-col gap-4">
      <Panel title="House vault">
        <Stats>
          <Stat label="Balance" value={tusdc(v.balance)} />
          <Stat
            label="PnL (balance minus funded plus withdrawn)"
            value={tusdc(v.pnl, true)}
            tone={pnl == null ? "" : pnl < 0 ? "text-rug" : pnl > 0 ? "text-run" : ""}
          />
          <Stat label="Reserved for open predictions" value={tusdc(v.reservedLiability)} />
          <Stat label="Total funded" value={tusdc(v.totalFunded)} />
          <Stat label="Total withdrawn" value={tusdc(v.totalWithdrawn)} />
          <Stat label="Quick stakes kept" value={tusdc(v.quickWon)} />
          <Stat label="Quick paid out" value={tusdc(v.quickPaid)} />
          <Stat label="Battle Royale fees" value={tusdc(v.royaleFees)} />
          <Stat label="Quick predictions" value={num(v.predictions)} />
          <Stat label="Player right" value={num(v.playerWins)} />
          <Stat label="Player wrong" value={num(v.playerLosses)} />
          <Stat label="Paid by timeout" value={num(v.timeouts)} />
        </Stats>
        <p className="mt-2 text-xs text-white/50">
          House token account <Addr a={v.houseToken} />
        </p>
      </Panel>

      <Panel title="Play status">
        <div className="flex flex-wrap gap-2">
          {PAUSE_BITS.map((p) => {
            const paused = (c.paused & p.bit) !== 0;
            return (
              <span
                key={p.bit}
                className={`rounded-full px-3 py-1 text-sm font-medium ${paused ? "bg-rug/15 text-rug" : "bg-run/15 text-run"}`}
              >
                {p.label}: {paused ? "paused" : "open"}
              </span>
            );
          })}
        </div>
      </Panel>

      <Panel title="Quick rules (Config)">
        <Stats>
          <Stat label="House edge" value={bps(c.params?.houseEdgeBps)} />
          <Stat
            label="Max payout per prediction (of free vault)"
            value={bps(c.params?.maxLiabilityBps)}
          />
          <Stat label="Daily limit per player" value={tusdc(c.params?.quickDailyLimit)} />
          <Stat
            label="Timeout before a player can claim"
            value={secs(c.params?.quickRevealTimeoutSecs)}
          />
          <Stat label="Deal open for" value={secs(c.params?.quickDealTtlSecs)} />
        </Stats>
      </Panel>

      <Panel title="Battle Royale settings">
        {r ? (
          <Stats>
            <Stat label="Time to pick" value={secs(r.pickTimeSecs)} />
            <Stat label="Time to reveal" value={secs(r.revealTimeSecs)} />
            <Stat label="Rounds at most" value={r.roundsMax} />
            <Stat label="Players at most" value={r.maxPlayers} />
            <Stat label="Fee on the pot" value={bps(r.feeBps)} />
            <Stat
              label="Entries allowed"
              value={
                r.allowedEntries
                  .filter((e) => e !== "0")
                  .map((e) => tusdc(e))
                  .join(", ") || UNKNOWN
              }
            />
            <Stat label="Start at least" value={`${secs(r.minLeadSecs)} ahead`} />
            <Stat label="Start at most" value={`${secs(r.maxLeadSecs)} ahead`} />
            <Stat label="Cancel when stuck for" value={secs(r.stuckTimeoutSecs)} />
          </Stats>
        ) : (
          <p className="text-sm text-white/60">Not set onchain yet.</p>
        )}
      </Panel>

      <Panel title="Backend keys (SOL for fees and rent)">
        <Stats>
          {(["relayer", "faucet", "scheduler"] as const).map((k) => {
            const b = o.keys[k];
            const low = b != null && b.sol < 0.1;
            return (
              <Stat
                key={k}
                label={`${k[0]?.toUpperCase()}${k.slice(1)}`}
                tone={low ? "text-rug" : ""}
                value={
                  <>
                    {sol(b)} {b && <Addr a={b.address} />}
                  </>
                }
              />
            );
          })}
        </Stats>
      </Panel>

      <Panel title="Who can change things">
        <ul className="flex flex-col gap-1 text-sm">
          <li>
            Config authority: <Addr a={c.authority} />
          </li>
          <li>
            Relayer: <Addr a={c.relayer} />
          </li>
          <li>
            Admins ({c.admins.length}):{" "}
            {c.admins.length === 0
              ? "none"
              : c.admins.map((a, i) => (
                  <span key={a}>
                    {i > 0 && ", "}
                    <Addr a={a} />
                  </span>
                ))}
          </li>
        </ul>
      </Panel>
    </div>
  );
}
