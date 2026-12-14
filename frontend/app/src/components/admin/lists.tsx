"use client";

import { useState } from "react";
import { adminReads } from "@/lib/admin/client";
import { count, share, tusdc, UNKNOWN } from "@/lib/format";
import { Addr, Button, Notice, Panel, Table, useLoad, when } from "./ui";

type ListProps = { token: string; onExpired: () => void; refreshKey?: number };

const Reload = ({ onClick, loading }: { onClick: () => void; loading: boolean }) => (
  <Button onClick={onClick} disabled={loading}>
    {loading ? "Loading…" : "Reload"}
  </Button>
);

const statusTone: Record<string, string> = {
  open: "text-accent",
  running: "text-run",
  confirmed: "text-run",
  finished: "text-white/60",
  cancelled: "text-white/60",
  failed: "text-rug",
  prepared: "text-white/50",
};

export function Rooms({ token, onExpired, refreshKey }: ListProps) {
  const q = useLoad(() => adminReads.rooms(token), onExpired, refreshKey);
  const rooms = q.data?.rooms ?? [];
  return (
    <Panel title="Rooms" aside={<Reload onClick={q.reload} loading={q.loading} />}>
      {q.error && <Notice tone="error">{q.error}</Notice>}
      {q.data && rooms.length === 0 && (
        <p className="text-sm text-white/60">
          No open rooms, and none closed in the last 24 hours.
        </p>
      )}
      {rooms.length > 0 && (
        <Table
          head={[
            "Room",
            "Status",
            "Starts",
            "Players",
            "Entry",
            "Rounds",
            "Set",
            "Type",
            "Created by",
          ]}
        >
          {rooms.map((r) => (
            <tr key={r.address}>
              <td>
                <Addr a={r.address} />
              </td>
              <td className={statusTone[r.status] ?? ""}>{r.status}</td>
              <td>{when(r.startsAt)}</td>
              <td>
                {r.players} of {r.maxPlayers}
              </td>
              <td>{tusdc(r.entry)}</td>
              <td>{r.rounds}</td>
              <td>{r.setId}</td>
              <td>{r.private ? "Private" : "Public"}</td>
              <td>{r.createTx ? <Addr a={r.createTx} kind="tx" /> : <Addr a={r.creator} />}</td>
            </tr>
          ))}
        </Table>
      )}
    </Panel>
  );
}

export function Sets({ token, onExpired, refreshKey }: ListProps) {
  const q = useLoad(() => adminReads.sets(token), onExpired, refreshKey);
  const sets = q.data?.sets ?? [];
  return (
    <Panel title="Card sets" aside={<Reload onClick={q.reload} loading={q.loading} />}>
      {q.error && <Notice tone="error">{q.error}</Notice>}
      {q.data && sets.length === 0 && <p className="text-sm text-white/60">No published sets.</p>}
      {sets.length > 0 && (
        <Table
          head={[
            "Set",
            "Kind",
            "Rule",
            "Cards",
            "RUG share",
            "Used",
            "Cards left",
            "Stake per card",
            "Answers public",
            "Account",
            "Published",
          ]}
        >
          {sets.map((s) => {
            const low = s.kind === "quick" && s.left != null && s.left < s.leafCount * 0.2;
            return (
              <tr key={s.setId}>
                <td>{s.setId}</td>
                <td className="capitalize">{s.kind}</td>
                <td>{s.ruleVersion}</td>
                <td>{count(s.leafCount)}</td>
                <td>{s.leafCount ? share(s.nRug / s.leafCount) : UNKNOWN}</td>
                <td>{count(s.used)}</td>
                <td className={low ? "font-semibold text-rug" : ""}>
                  {s.kind === "practice" ? "reusable" : count(s.left)}
                </td>
                <td>{s.kind === "quick" ? tusdc(s.stake) : UNKNOWN}</td>
                <td>{count(s.revealedRecorded)}</td>
                <td>
                  <Addr a={s.address} />
                </td>
                <td>
                  <Addr a={s.publishTx} kind="tx" />
                </td>
              </tr>
            );
          })}
        </Table>
      )}
    </Panel>
  );
}

const PAGE = 50;

export function Players({ token, onExpired, refreshKey }: ListProps) {
  const [offset, setOffset] = useState(0);
  const q = useLoad(
    () => adminReads.players(token, PAGE, offset),
    onExpired,
    `${offset}:${refreshKey}`,
  );
  const total = q.data?.total ?? 0;
  const players = q.data?.players ?? [];
  return (
    <Panel
      title={q.data ? `Players (${count(total)})` : "Players"}
      aside={<Reload onClick={q.reload} loading={q.loading} />}
    >
      {q.error && <Notice tone="error">{q.error}</Notice>}
      {q.data && players.length === 0 && <p className="text-sm text-white/60">No players yet.</p>}
      {players.length > 0 && (
        <Table
          head={[
            "Wallet",
            "Predictions",
            "Right",
            "Accuracy",
            "PnL",
            "Rooms",
            "First seen",
            "Last seen",
          ]}
        >
          {players.map((p) => {
            const pnl = Number(p.pnl);
            return (
              <tr key={p.wallet}>
                <td>
                  <Addr a={p.wallet} />
                </td>
                <td>{count(p.predictions)}</td>
                <td>{count(p.correct)}</td>
                <td>{p.predictions ? share(p.correct / p.predictions) : UNKNOWN}</td>
                <td className={pnl < 0 ? "text-rug" : pnl > 0 ? "text-run" : ""}>
                  {tusdc(p.pnl, true)}
                </td>
                <td>{count(p.rooms)}</td>
                <td>{when(p.firstSeenAt)}</td>
                <td>{when(p.lastSeenAt)}</td>
              </tr>
            );
          })}
        </Table>
      )}
      {total > PAGE && (
        <div className="mt-3 flex items-center justify-between gap-2 text-sm text-white/60">
          <Button disabled={offset === 0 || q.loading} onClick={() => setOffset(offset - PAGE)}>
            Previous
          </Button>
          <span>
            {offset + 1} to {Math.min(offset + PAGE, total)} of {count(total)}
          </span>
          <Button
            disabled={offset + PAGE >= total || q.loading}
            onClick={() => setOffset(offset + PAGE)}
          >
            Next
          </Button>
        </div>
      )}
    </Panel>
  );
}

/** Params worth a glance; the full logged JSON (instruction bytes too) opens on tap. */
const shortParams = (p: Record<string, unknown> | null) => {
  if (!p) return "";
  if ("prepared" in p) return `for #${String(p.prepared)}${p.error ? ` (${String(p.error)})` : ""}`;
  return Object.entries(p)
    .filter(
      ([k]) =>
        !["instructions", "messageSha256", "slot", "simulation", "room", "roomId"].includes(k),
    )
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join("/") : String(v)}`)
    .join(", ");
};

export function Log({ token, onExpired, refreshKey }: ListProps) {
  const q = useLoad(() => adminReads.log(token, 200), onExpired, refreshKey);
  const entries = q.data?.entries ?? [];
  return (
    <Panel title="Admin log" aside={<Reload onClick={q.reload} loading={q.loading} />}>
      <p className="mb-3 text-xs text-white/50">
        Every action is logged twice: when it is prepared, and when its transaction is confirmed or
        failed on Solana. The log cannot be edited.
      </p>
      {q.error && <Notice tone="error">{q.error}</Notice>}
      {q.data && entries.length === 0 && (
        <p className="text-sm text-white/60">No admin actions yet.</p>
      )}
      {entries.length > 0 && (
        <Table head={["#", "When", "Admin", "Action", "Status", "Transaction", "Details"]}>
          {entries.map((e) => (
            <tr key={e.id} className="align-top">
              <td>{e.id}</td>
              <td>{when(e.at)}</td>
              <td>
                <Addr a={e.admin} />
              </td>
              <td className="font-mono text-xs">{e.action}</td>
              <td className={statusTone[e.status] ?? ""}>{e.status}</td>
              <td>
                <Addr a={e.tx} kind="tx" />
              </td>
              <td className="max-w-[28rem] whitespace-normal! text-xs text-white/70">
                <details>
                  <summary className="cursor-pointer">{shortParams(e.params) || "Show"}</summary>
                  <pre className="mt-1 max-h-60 overflow-auto rounded-lg bg-surface-2 p-2 text-[11px]">
                    {JSON.stringify(e.params, null, 2)}
                  </pre>
                </details>
              </td>
            </tr>
          ))}
        </Table>
      )}
    </Panel>
  );
}
