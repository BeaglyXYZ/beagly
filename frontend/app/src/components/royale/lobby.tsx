"use client";

import type { CreatePrivateRoomResponse, RoomState, RoomSummary } from "@beagly/shared";
import { KeyRound, Lock, Plus, Swords } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AlertDialog, AlertWhen } from "@/components/alert-dialog";
import { BottomSheet } from "@/components/bottom-sheet";
import { CARD_SURFACE } from "@/components/card/card-front";
import { Chip } from "@/components/chip";
import { SolanaLoader } from "@/components/loader/solana-loader";
import { QuickSetup } from "@/components/quick/quick-setup";
import { ShimmerButton } from "@/components/shimmer-button";
import { usePlayer } from "@/components/wallet/use-player";
import { useBeaglyWallet } from "@/components/wallet/wallet-provider";
import { ApiFailure, room as getRoom, rooms as listRooms, roomByCode } from "@/lib/api";
import { tusdc } from "@/lib/format";
import {
  buildCreatePrivateTx,
  createPrivateRoom,
  forgetMyRoom,
  type MyRoom,
  type RoyaleRules,
  readMyRooms,
  rememberMyRoom,
  royaleRules,
  royaleSetId,
} from "@/lib/royale";
import { errorText } from "@/lib/solana/relay";
import { useLive } from "@/lib/use-live";
import { clock, RulesList, useNow } from "./shared";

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
  const tick = useLive(3_000);
  // Rooms whose start time has passed: when this count grows, read the list at once (a room
  // starts, ends, or the scheduler opens the next one) instead of waiting for the next tick.
  const started = now === null ? 0 : (rooms?.filter((r) => r.startsAt <= now).length ?? 0);
  const listed = rooms !== null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `tick` and `started` re-read the list
  useEffect(() => {
    let live = true;
    listRooms()
      .then((r) => {
        if (!live) return;
        setRooms(r.rooms);
        setError(null);
      })
      // A failed background read keeps the list on screen; only the first read reports.
      .catch((e) => live && !listed && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, [tick, started]);

  useEffect(() => {
    let live = true;
    royaleRules()
      .then((r) => live && setRules(r))
      .catch(() => {
        // The rules line falls back to the parts that need no chain read.
      });
    return () => {
      live = false;
    };
  }, []);

  const w = useBeaglyWallet();
  const p = usePlayer(w.address);
  const connected = Boolean(w.connected && w.address);
  const balance = p.player?.data.balance ?? null;
  const [sheet, setSheet] = useState(false);
  const [codeSheet, setCodeSheet] = useState(false);

  return (
    <div className="flex flex-1 flex-col gap-4 px-4 pt-1 pb-2">
      {/* Badge and balance on one line, above the banner. */}
      <div className="flex items-center justify-between gap-2">
        <span className="rounded-full bg-accent/12 px-3 py-1 text-[0.6875rem] font-semibold tracking-[0.14em] text-accent uppercase ring-1 ring-accent/30">
          Battle Royale
        </span>
        {connected && (
          <Chip label="Balance">{balance !== null ? tusdc(balance.toString()) : null}</Chip>
        )}
      </div>

      {/* The banner: the rules, with Beagly and a faint view of the Royale room behind. */}
      <section className={`relative overflow-hidden p-4 pr-32 ${CARD_SURFACE}`}>
        <div
          aria-hidden
          className="absolute inset-0 bg-cover bg-[50%_55%] opacity-25 bg-[image:image-set(url('/modes/bg-royale.avif')_type('image/avif'),url('/modes/bg-royale.webp')_type('image/webp'))] [mask-image:linear-gradient(90deg,transparent_25%,black_80%)]"
        />
        <h1 className="relative text-lg leading-snug font-bold tracking-tight">
          Last ones standing split the pot.
        </h1>
        <div className="relative mt-3">
          <RulesList rules={rules} />
        </div>
        <picture>
          <source type="image/avif" srcSet="/modes/royale.avif" />
          <img
            src="/modes/royale.webp"
            alt=""
            width={928}
            height={1152}
            className="pointer-events-none absolute -right-2 -bottom-6 h-40 w-auto"
          />
        </picture>
      </section>

      {w.address && <YourRooms wallet={w.address} now={now} />}

      <section className="flex flex-col gap-2" aria-labelledby="public-rooms">
        <div className="flex items-baseline justify-between">
          <h2 id="public-rooms" className="text-sm font-semibold">
            Open rooms
          </h2>
          {rooms && rooms.length > 0 && (
            <span className="text-xs text-white/45">{rooms.length} listed</span>
          )}
        </div>
        {rooms === null && !error && (
          <div aria-hidden className={`h-24 motion-safe:animate-pulse ${CARD_SURFACE}`} />
        )}
        {rooms?.length === 0 && (
          <p className={`p-4 text-sm text-white/60 ${CARD_SURFACE}`}>
            No public room right now. New ones open every few minutes, or start a private one.
          </p>
        )}
        <ul className="flex flex-col gap-2">
          {rooms?.map((r) => (
            <li key={r.address}>
              <RoomCard
                href={`/royale/${r.address}`}
                entry={r.entry}
                players={r.players}
                maxPlayers={r.maxPlayers}
                privateCode={null}
                status={r.status}
                left={now === null ? null : r.startsAt - now}
              />
            </li>
          ))}
        </ul>
        <AlertWhen message={error} />
      </section>

      {/* Private rooms: join one with its code, or start one. */}
      <div className="grid grid-cols-2 gap-2">
        <ActionTile
          icon={<KeyRound size={18} aria-hidden />}
          title="Join with a code"
          text="A friend's private room"
          onClick={() => setCodeSheet(true)}
        />
        <ActionTile
          icon={<Plus size={18} aria-hidden />}
          title="Create a room"
          text="Private, with a code to share"
          onClick={() => setSheet(true)}
        />
      </div>

      {codeSheet && (
        <BottomSheet
          title="Join with a code"
          peek="/modes/royale.webp"
          peekRatio={1152 / 928}
          peekCut={0.56}
          peekWidth={150}
          peekFront={false}
          onClose={() => setCodeSheet(false)}
        >
          <JoinByCode />
        </BottomSheet>
      )}

      {sheet && (
        <BottomSheet
          title="Private room"
          peek="/modes/royale.webp"
          peekRatio={1152 / 928}
          peekCut={0.56}
          peekWidth={150}
          peekFront={false}
          onClose={() => setSheet(false)}
        >
          <CreatePrivate rules={rules} publicSetIds={rooms?.map((r) => r.setId) ?? []} player={p} />
        </BottomSheet>
      )}
    </div>
  );
}

/**
 * Rooms this wallet created or joined in this browser that are still waiting or playing, so a
 * private room can be opened again after leaving it. Finished and cancelled ones are dropped.
 */
function YourRooms({ wallet, now }: { wallet: string; now: number | null }) {
  const [list, setList] = useState<{ mine: MyRoom; room: RoomState }[] | null>(null);
  const tick = useLive(5_000);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `tick` re-reads the rooms
  useEffect(() => {
    let live = true;
    const load = async () => {
      const mine = readMyRooms(wallet);
      const found = await Promise.all(
        mine.map(async (m) => {
          try {
            return { mine: m, room: (await getRoom(m.address)).room };
          } catch (e) {
            // Closed and gone for good, or only a failed read (kept for the next try).
            return e instanceof ApiFailure && e.code === "no_room" ? "gone" : null;
          }
        }),
      );
      const open: { mine: MyRoom; room: RoomState }[] = [];
      found.forEach((f, i) => {
        const m = mine[i];
        if (f === null || !m) return;
        if (f !== "gone" && (f.room.status === "open" || f.room.status === "running")) open.push(f);
        // Over, or gone: no reason to list it again.
        else forgetMyRoom(wallet, m.address);
      });
      if (live) setList(open);
    };
    void load();
    return () => {
      live = false;
    };
  }, [wallet, tick]);

  if (!list?.length) return null;
  return (
    <section className="flex flex-col gap-2" aria-labelledby="your-rooms">
      <h2 id="your-rooms" className="text-sm font-semibold">
        Your rooms
      </h2>
      <ul className="flex flex-col gap-2">
        {list.map(({ mine, room }) => (
          <li key={room.address}>
            <RoomCard
              href={`/royale/${room.address}${mine.code ? `?code=${mine.code}` : ""}`}
              entry={room.entry}
              players={room.players.length}
              maxPlayers={room.maxPlayers}
              privateCode={room.private ? (mine.code ?? "") : null}
              status={room.status}
              left={now === null || room.endsAt === null ? null : room.endsAt - now}
              mine
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * One room in a list (yours or the open ones): the entry, public or private with its code, the
 * seats as dots, when it starts, and the way in.
 */
function RoomCard({
  href,
  entry,
  players,
  maxPlayers,
  privateCode,
  status,
  left,
  mine = false,
}: {
  href: string;
  entry: string;
  players: number;
  maxPlayers: number;
  /** The code of a private room (may be empty if unknown); null for a public room. */
  privateCode: string | null;
  status: RoomSummary["status"];
  left: number | null;
  mine?: boolean;
}) {
  const open = status === "open" && (left === null || left > 0);
  const when =
    status === "running"
      ? "Playing"
      : status !== "open"
        ? STATUS[status]
        : left === null
          ? "Soon"
          : left > 0
            ? clock(left)
            : "Starting";
  return (
    <Link
      href={href}
      className={`flex flex-col gap-3 p-4 transition-transform active:scale-[0.99] motion-reduce:transition-none ${CARD_SURFACE} ${mine ? "ring-1 ring-accent/35" : ""}`}
    >
      <div className="flex items-center gap-3">
        <span
          className={`grid size-11 shrink-0 place-items-center rounded-2xl ${
            privateCode !== null ? "bg-accent/15 text-accent" : "bg-white/[0.06] text-white/75"
          }`}
        >
          {privateCode !== null ? <Lock size={18} aria-hidden /> : <Swords size={18} aria-hidden />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-base leading-tight font-bold tabular-nums">
            {tusdc(entry)} <span className="text-xs font-medium text-white/45">entry</span>
          </p>
          <p className="mt-0.5 text-xs text-white/50">
            {privateCode !== null
              ? privateCode
                ? `Private, code ${privateCode}`
                : "Private room"
              : "Public room"}
            {mine ? ", you're in" : ""}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-base leading-tight font-bold tabular-nums">{when}</p>
          <p className="text-[0.625rem] text-white/45">
            {status === "open" && left !== null && left > 0 ? "to start" : "\u00a0"}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <div className="flex flex-1 flex-wrap gap-1" aria-hidden>
          {Array.from({ length: maxPlayers }, (_, i) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: fixed seat slots
              key={i}
              className={`size-2 rounded-full ${i < players ? "bg-accent" : "bg-white/10"}`}
            />
          ))}
        </div>
        <span className="shrink-0 text-xs text-white/55 tabular-nums">
          {players}/{maxPlayers}
        </span>
        <span
          className={`shrink-0 rounded-full px-4 py-1.5 text-xs font-semibold ${
            mine || open ? "bg-accent text-ink" : "border border-white/12 text-white/80"
          }`}
        >
          {mine ? "Open" : open ? "Join" : "Watch"}
        </span>
      </div>
    </Link>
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
    <form onSubmit={(e) => void go(e)} className="flex flex-col gap-3">
      <label htmlFor="room-code" className="text-sm text-white/60">
        Enter the 6-letter code your friend shared.
      </label>
      <input
        id="room-code"
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/[^a-z0-9]/gi, "").slice(0, 6))}
        placeholder="ABC123"
        autoCapitalize="characters"
        autoComplete="off"
        spellCheck={false}
        // biome-ignore lint/a11y/noAutofocus: the sheet opens for this one field
        autoFocus
        className="h-14 rounded-2xl border border-white/10 bg-white/[0.04] text-center font-mono text-2xl font-bold tracking-[0.4em] uppercase outline-none placeholder:text-white/20 focus:border-accent/60 focus:ring-2 focus:ring-accent/25"
      />
      <ShimmerButton
        tone="accent"
        type="submit"
        disabled={busy || clean.length !== 6}
        className="h-12 w-full"
      >
        {busy ? "Finding the room…" : "Join"}
      </ShimmerButton>
      {error && <AlertDialog message={error} onClose={() => setError(null)} />}
    </form>
  );
}

/** A square-ish button with an icon, a title and a line under it. */
function ActionTile({
  icon,
  title,
  text,
  onClick,
}: {
  icon: React.ReactNode;
  title: string;
  text: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex flex-col items-start gap-3 p-4 text-left transition-transform active:scale-[0.98] motion-reduce:transition-none ${CARD_SURFACE}`}
    >
      <span className="grid size-9 place-items-center rounded-xl bg-accent/15 text-accent">
        {icon}
      </span>
      <span>
        <span className="block text-sm font-semibold">{title}</span>
        <span className="block text-xs text-white/50">{text}</span>
      </span>
    </button>
  );
}

const STARTS = [3, 5, 10] as const;

function CreatePrivate({
  rules,
  publicSetIds,
  player: p,
}: {
  rules: RoyaleRules | null;
  publicSetIds: number[];
  player: ReturnType<typeof usePlayer>;
}) {
  const w = useBeaglyWallet();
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
      const made = await createPrivateRoom(tx);
      if (w.address) rememberMyRoom(w.address, made.room, made.code);
      setDone(made);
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
      <div className="flex flex-col items-center gap-4 text-center">
        <p className="text-sm text-white/60">Your room is ready. Share this code:</p>
        <p className="font-mono text-4xl font-bold tracking-[0.3em] text-accent">{done.code}</p>
        <div className="grid w-full grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() =>
              void navigator.clipboard?.writeText(link).then(
                () => setCopied(true),
                () => setCopied(false),
              )
            }
            className="h-12 rounded-full border border-white/12 text-sm font-medium"
          >
            {copied ? "Link copied" : "Copy invite link"}
          </button>
          <Link
            href={`/royale/${done.room}?code=${done.code}`}
            className="grid h-12 place-items-center rounded-full bg-accent text-sm font-semibold text-ink"
          >
            Open the room
          </Link>
        </div>
      </div>
    );
  }

  const connected = Boolean(w.connected && w.address);
  const short = chosen !== null && balance !== null && balance < chosen;
  // Not ready, or not enough for the entry: the same three steps as Quick, for this entry.
  if (!connected || (!p.loading && (!ready || short)))
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-white/60">
          Start a room, share its code, and play when the timer runs out. Your entry comes from your
          Beagly balance.
        </p>
        <QuickSetup player={p} stake={chosen} />
      </div>
    );

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-white/60">
        Pick an entry and when it starts. You join your own room, and only people with the code can
        come in.
      </p>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-xs font-semibold tracking-wide text-white/50 uppercase">
          Entry
        </legend>
        <div className="grid grid-cols-3 gap-2">
          {entries.length === 0 &&
            [0, 1, 2].map((i) => (
              <span
                key={i}
                aria-hidden
                className="h-11 rounded-2xl bg-white/[0.05] motion-safe:animate-pulse"
              />
            ))}
          {entries.map((e) => (
            <button
              key={e.toString()}
              type="button"
              aria-pressed={chosen === e}
              onClick={() => setEntry(e)}
              className={`h-11 rounded-2xl text-sm font-semibold tabular-nums transition-colors motion-reduce:transition-none ${
                chosen === e
                  ? "bg-accent text-ink"
                  : "bg-white/[0.05] text-white/80 ring-1 ring-white/10 hover:bg-white/10"
              }`}
            >
              {tusdc(e.toString())}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-xs font-semibold tracking-wide text-white/50 uppercase">
          Starts in
        </legend>
        <div className="grid grid-cols-3 gap-2">
          {STARTS.map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mins === m}
              onClick={() => setMins(m)}
              className={`h-11 rounded-2xl text-sm font-semibold transition-colors motion-reduce:transition-none ${
                mins === m
                  ? "bg-accent text-ink"
                  : "bg-white/[0.05] text-white/80 ring-1 ring-white/10 hover:bg-white/10"
              }`}
            >
              {m} min
            </button>
          ))}
        </div>
      </fieldset>
      <ShimmerButton
        tone="accent"
        disabled={busy || chosen === null || p.loading}
        onClick={() => void create()}
        className="h-12 w-full"
      >
        Create room and join
      </ShimmerButton>
      {busy && <SolanaLoader label="Creating your room on Solana…" />}
      {error ? (
        <AlertDialog message={error} onClose={() => setError(null)} />
      ) : (
        <AlertWhen message={p.error} />
      )}
    </div>
  );
}
