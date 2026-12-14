"use client";

import type { CreatePrivateRoomResponse, RoomSummary } from "@beagly/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { usePlayer } from "@/components/wallet/use-player";
import { WalletBar, WalletGate } from "@/components/wallet/wallet-gate";
import { useBeaglyWallet } from "@/components/wallet/wallet-provider";
import { rooms as listRooms, roomByCode } from "@/lib/api";
import { tusdc } from "@/lib/format";
import {
  buildCreatePrivateTx,
  createPrivateRoom,
  type RoyaleRules,
  royaleRules,
  royaleSetId,
} from "@/lib/royale";
import { errorText } from "@/lib/solana/relay";
import { clock, RulesLine, SetupNotice, useNow } from "./shared";

const STATUS: Record<RoomSummary["status"], string> = {
  open: "Open",
  running: "Playing",
  finished: "Finished",
  cancelled: "Cancelled",
};

/** /royale: public rooms, join a private room by code, create a private room. */
export function RoyaleLobby() {
  const [rooms, setRooms] = useState<RoomSummary[] | null>(null);
  const [rules, setRules] = useState<RoyaleRules | null>(null);
  const [error, setError] = useState<string | null>(null);
  const now = useNow();

  useEffect(() => {
    let live = true;
    const load = () =>
      listRooms()
        .then((r) => {
          if (!live) return;
          setRooms(r.rooms);
          setError(null);
        })
        .catch((e) => live && setError(errorText(e)));
    void load();
    const id = setInterval(load, 10_000);
    royaleRules()
      .then((r) => live && setRules(r))
      .catch(() => {
        // The rules line falls back to the parts that need no chain read.
      });
    return () => {
      live = false;
      clearInterval(id);
    };
  }, []);

  return (
    <div className="flex flex-col gap-5 px-4 py-4">
      <section className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Battle Royale</h1>
        <RulesLine rules={rules} />
      </section>

      <section className="flex flex-col gap-2" aria-labelledby="public-rooms">
        <h2 id="public-rooms" className="text-sm font-semibold text-white/80">
          Public rooms
        </h2>
        {rooms === null && !error && (
          <p className="py-6 text-center text-sm text-white/60" aria-live="polite">
            Loading rooms…
          </p>
        )}
        {rooms?.length === 0 && (
          <p className="rounded-2xl border border-line bg-surface-2 p-4 text-sm text-white/65">
            No public room is open right now. New rooms are scheduled every few minutes, or create a
            private one below.
          </p>
        )}
        <ul className="flex flex-col gap-2">
          {rooms?.map((r) => {
            const left = now === null ? null : r.startsAt - now;
            const open = r.status === "open" && (left === null || left > 0);
            return (
              <li
                key={r.address}
                className="flex items-center gap-3 rounded-2xl border border-line bg-surface-2 p-4"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <p className="font-semibold">Entry {tusdc(r.entry)}</p>
                  <p className="text-sm text-white/65">
                    {r.players}/{r.maxPlayers} players
                  </p>
                  <p className="text-xs text-white/55">
                    {r.status === "open"
                      ? left === null
                        ? "Starts soon"
                        : left > 0
                          ? `Starts in ${clock(left)}`
                          : "Starting now"
                      : STATUS[r.status]}
                  </p>
                </div>
                <Link
                  href={`/royale/${r.address}`}
                  className={
                    open
                      ? "rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-ink"
                      : "rounded-full border border-line px-5 py-2.5 text-sm text-white/80"
                  }
                >
                  {open ? "Join" : "Watch"}
                </Link>
              </li>
            );
          })}
        </ul>
        {error && (
          <p role="alert" className="text-sm text-rug">
            {error}
          </p>
        )}
      </section>

      <JoinByCode />

      <section className="flex flex-col gap-3 rounded-3xl border border-line bg-surface-2 p-4">
        <h2 className="text-base font-semibold">Create a private room</h2>
        <p className="text-sm text-white/65">
          Pick an entry, share the code with friends, and play when the timer runs out. You join
          your own room, so your entry comes from your Beagly balance.
        </p>
        <WalletGate
          art="royale"
          reason="Rooms play with test tUSDC. It's free and has no real value."
        >
          <CreatePrivate rules={rules} publicSetIds={rooms?.map((r) => r.setId) ?? []} />
        </WalletGate>
      </section>
    </div>
  );
}

function JoinByCode() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clean = code.trim().toUpperCase();

  const go = async (e: React.FormEvent) => {
    e.preventDefault();
    if (clean.length !== 6) return;
    setBusy(true);
    setError(null);
    try {
      const { room } = await roomByCode(clean);
      router.push(`/royale/${room.address}?code=${clean}`);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void go(e)}
      className="flex flex-col gap-2 rounded-3xl border border-line bg-surface-2 p-4"
    >
      <label htmlFor="room-code" className="text-base font-semibold">
        Join with a code
      </label>
      <div className="flex gap-2">
        <input
          id="room-code"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/[^a-z0-9]/gi, "").slice(0, 6))}
          placeholder="6-letter code"
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          className="min-w-0 flex-1 rounded-full border border-line bg-surface px-4 py-2.5 font-mono uppercase tracking-widest placeholder:font-sans placeholder:normal-case placeholder:tracking-normal placeholder:text-white/40"
        />
        <button
          type="submit"
          disabled={busy || clean.length !== 6}
          className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-ink disabled:opacity-50"
        >
          {busy ? "Finding…" : "Find room"}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-rug">
          {error}
        </p>
      )}
    </form>
  );
}

const STARTS = [3, 5, 10] as const;

function CreatePrivate({
  rules,
  publicSetIds,
}: {
  rules: RoyaleRules | null;
  publicSetIds: number[];
}) {
  const w = useBeaglyWallet();
  const p = usePlayer(w.address);
  const entries = rules?.entries ?? [];
  const [entry, setEntry] = useState<bigint | null>(null);
  const [mins, setMins] = useState<number>(5);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<CreatePrivateRoomResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const chosen = entry ?? entries[0] ?? null;

  const ready = p.player !== null && p.sessionStatus === "active" && p.session !== null;
  const balance = p.player?.data.balance ?? null;

  const create = async () => {
    if (!ready || !p.player || !p.session || !p.relayer || chosen === null) return;
    setBusy(true);
    setError(null);
    try {
      const { tx } = await buildCreatePrivateTx({
        session: p.session,
        relayer: p.relayer,
        playerAccount: p.player.address,
        setId: royaleSetId(publicSetIds),
        entry: chosen,
        startTs: Math.floor(Date.now() / 1000) + mins * 60,
      });
      setDone(await createPrivateRoom(tx));
      void p.refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    const link = `${typeof window === "undefined" ? "" : window.location.origin}/royale/${done.room}?code=${done.code}`;
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-white/70">Your room is ready. Share this code:</p>
        <p className="text-center font-mono text-4xl font-semibold tracking-[0.3em] text-accent">
          {done.code}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() =>
              void navigator.clipboard?.writeText(link).then(
                () => setCopied(true),
                () => setCopied(false),
              )
            }
            className="rounded-full border border-line px-4 py-2.5 text-sm"
          >
            {copied ? "Link copied" : "Copy invite link"}
          </button>
          <Link
            href={`/royale/${done.room}?code=${done.code}`}
            className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-ink"
          >
            Open the room
          </Link>
        </div>
        <p className="text-xs text-white/55">Only people with the code can join.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <WalletBar />
      {p.loading && !p.balances ? (
        <p className="text-sm text-white/60" aria-live="polite">
          Reading your account on Solana…
        </p>
      ) : !ready ? (
        <SetupNotice status={p.sessionStatus} hasPlayer={p.player !== null} />
      ) : (
        <>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm text-white/70">Entry</legend>
            <div className="flex gap-2">
              {entries.length === 0 && <p className="text-sm text-white/55">Loading entries…</p>}
              {entries.map((e) => (
                <button
                  key={e.toString()}
                  type="button"
                  aria-pressed={chosen === e}
                  onClick={() => setEntry(e)}
                  className={`flex-1 rounded-full border px-3 py-2.5 text-sm font-semibold transition-colors motion-reduce:transition-none ${
                    chosen === e ? "border-accent bg-accent text-ink" : "border-line"
                  }`}
                >
                  {tusdc(e.toString())}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm text-white/70">Starts in</legend>
            <div className="flex gap-2">
              {STARTS.map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={mins === m}
                  onClick={() => setMins(m)}
                  className={`flex-1 rounded-full border px-3 py-2.5 text-sm transition-colors motion-reduce:transition-none ${
                    mins === m ? "border-accent bg-accent font-semibold text-ink" : "border-line"
                  }`}
                >
                  {m} min
                </button>
              ))}
            </div>
          </fieldset>
          <p className="text-sm text-white/65">
            Your balance:{" "}
            <span className="font-semibold text-white">
              {balance === null ? "—" : tusdc(balance.toString())}
            </span>
          </p>
          {chosen !== null && balance !== null && balance < chosen ? (
            <SetupNotice status={p.sessionStatus} hasPlayer lowBalance={tusdc(chosen.toString())} />
          ) : (
            <button
              type="button"
              disabled={busy || chosen === null}
              onClick={() => void create()}
              className="rounded-full bg-accent px-5 py-3 font-semibold text-ink disabled:opacity-50"
            >
              {busy ? "Creating the room on Solana…" : "Create room and join"}
            </button>
          )}
        </>
      )}
      {(error || p.error) && (
        <p role="alert" className="text-sm text-rug">
          {error ?? p.error}
        </p>
      )}
    </div>
  );
}
