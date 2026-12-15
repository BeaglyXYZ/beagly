"use client";

import {
  Activity,
  ExternalLink,
  Gauge,
  Lock,
  ShieldCheck,
  TrendingDown,
  Vibrate,
} from "lucide-react";
import { type ReactNode, useSyncExternalStore } from "react";
import { Attribution } from "@/components/attribution";
import { CARD_SURFACE } from "@/components/card/card-front";
import { IconCopy, R6V1 } from "@/components/reveal/reveal-view";
import { CHAIN, EXPLORER_CLUSTER, explorer, PROGRAM_ID } from "@/lib/env";
import { shortAddr, usd } from "@/lib/format";
import {
  haptic,
  hapticsSupported,
  type Prefs,
  readPrefs,
  subscribePrefs,
  systemReducedMotion,
  writePrefs,
} from "@/lib/prefs";
import { InstallRow } from "./install-app";

const DEFAULT_PREFS: Prefs = { reduceMotion: false, haptics: true };

function usePrefs() {
  const prefs = useSyncExternalStore(subscribePrefs, readPrefs, () => DEFAULT_PREFS);
  const system = useSyncExternalStore(subscribePrefs, systemReducedMotion, () => false);
  const canBuzz = useSyncExternalStore(subscribePrefs, hapticsSupported, () => true);
  return { prefs, system, canBuzz };
}

/** Profile (#58): install (when this browser can), reduce motion and haptics, kept in this browser. */
export function Preferences() {
  const { prefs, system, canBuzz } = usePrefs();
  return (
    <section className="flex flex-col gap-2" aria-labelledby="prefs">
      <h2 id="prefs" className="text-sm font-semibold">
        Preferences
      </h2>
      <ul className={`flex flex-col divide-y divide-white/[0.06] ${CARD_SURFACE}`}>
        <InstallRow />
        <Toggle
          icon={<Gauge size={18} aria-hidden />}
          title="Reduce motion"
          text={
            system
              ? "On, because your device asks for less motion."
              : "Fewer animations: cards fade instead of flying."
          }
          on={system || prefs.reduceMotion}
          disabled={system}
          onChange={(v) => writePrefs({ reduceMotion: v })}
        />
        <Toggle
          icon={<Vibrate size={18} aria-hidden />}
          title="Haptics"
          text={
            canBuzz
              ? "A short buzz when you call and when the answer shows."
              : "This browser can't vibrate (iPhone Safari can't)."
          }
          on={canBuzz && prefs.haptics}
          disabled={!canBuzz}
          onChange={(v) => {
            writePrefs({ haptics: v });
            if (v) haptic("call");
          }}
        />
      </ul>
      <p className="px-1 text-[0.6875rem] text-white/40">Saved in this browser only.</p>
    </section>
  );
}

function Toggle({
  icon,
  title,
  text,
  on,
  disabled,
  onChange,
}: {
  icon: ReactNode;
  title: string;
  text: string;
  on: boolean;
  disabled: boolean;
  onChange: (v: boolean) => void;
}) {
  // A real button with the switch role, no hidden checkbox: a hidden input can sit outside the
  // row, and focusing it on tap scrolls the phone frame's clipped box (the screen jumped up).
  return (
    <li>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        disabled={disabled}
        onClick={() => onChange(!on)}
        className="group flex w-full items-center gap-3 p-3.5 text-left outline-none disabled:cursor-not-allowed"
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white/[0.06] text-accent">
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{title}</span>
          <span className="block text-xs text-white/55">{text}</span>
        </span>
        {/* The switch: a track and a knob that slides. */}
        <span
          aria-hidden
          className={`relative h-7 w-12 shrink-0 rounded-full ring-1 transition-colors duration-200 group-focus-visible:ring-2 group-focus-visible:ring-white/80 motion-reduce:transition-none ${
            on ? "bg-accent ring-accent" : "bg-white/[0.08] ring-white/12"
          } ${disabled ? "opacity-50" : ""}`}
        >
          <span
            className={`absolute top-1 left-1 size-5 rounded-full shadow-[0_2px_6px_rgb(0_0_0/0.4)] transition-transform duration-200 ease-[cubic-bezier(0.34,1.4,0.64,1)] motion-reduce:transition-none ${
              on ? "translate-x-5 bg-ink" : "translate-x-0 bg-white/80"
            }`}
          />
        </span>
      </button>
    </li>
  );
}

/**
 * Profile (#58): how RUG and RUN are decided (the public rule, R6v1) as three steps, then the
 * network, the program and the data attribution, in one card.
 */
export function About() {
  return (
    <section className="flex flex-col gap-2" aria-labelledby="about">
      <h2 id="about" className="text-sm font-semibold">
        About
      </h2>
      <div className={`flex flex-col overflow-hidden ${CARD_SURFACE}`}>
        <Steps />
        <ProofRows />
      </div>
    </section>
  );
}

const FLOOR = `${Math.round(R6V1.priceFloor * 100)}%`;

/** The rule as steps, top to bottom: the card, the day-7 checks, the result. */
function Steps() {
  return (
    <div className="flex flex-col gap-1 p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <ShieldCheck size={16} className="text-accent" aria-hidden />
          How the answer is decided
        </h3>
        <span className="rounded-full bg-white/[0.06] px-2 py-0.5 font-mono text-[0.625rem] text-white/55">
          {R6V1.version}
        </span>
      </div>
      <ol className="flex flex-col">
        <Step n={1} when="Day 1" title="You see the card">
          <p className="text-xs text-white/55">A real Solana token, 24 hours after its launch.</p>
          <p className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-accent/12 px-2 py-0.5 text-[0.6875rem] font-semibold text-accent">
            <Lock size={11} aria-hidden />
            Answer already locked on Solana
          </p>
        </Step>
        <Step n={2} when="Day 7" title="Two checks">
          <div className="flex flex-col gap-1.5">
            <CheckRow
              icon={<TrendingDown size={14} aria-hidden />}
              text={
                <>
                  Price under <b className="text-white">{FLOOR}</b> of the card's
                </>
              }
            />
            <CheckRow
              icon={<Activity size={14} aria-hidden />}
              text={
                <>
                  Under <b className="text-white">{usd(R6V1.minDailyVolumeUsd)}</b> traded a day,
                  last {R6V1.deadDays} days
                </>
              }
            />
          </div>
        </Step>
        <Step n={3} when="Result" title="The answer" last>
          <div className="grid grid-cols-2 gap-2">
            <p className="rounded-xl bg-rug/[0.1] p-2.5 text-[0.6875rem] leading-snug text-white/70 ring-1 ring-rug/25">
              <span className="block text-sm font-black text-rug">RUG</span>
              Any check hits.
            </p>
            <p className="rounded-xl bg-run/[0.1] p-2.5 text-[0.6875rem] leading-snug text-white/70 ring-1 ring-run/25">
              <span className="block text-sm font-black text-run">RUN</span>
              None hit. Survived, not safe.
            </p>
          </div>
        </Step>
      </ol>
    </div>
  );
}

function Step({
  n,
  when,
  title,
  last = false,
  children,
}: {
  n: number;
  when: string;
  title: string;
  last?: boolean;
  children: ReactNode;
}) {
  return (
    <li className="relative flex gap-3 pb-4 last:pb-0">
      {!last && (
        <span
          aria-hidden
          className="absolute top-8 bottom-1 left-[13px] w-0.5 rounded-full bg-white/10"
        />
      )}
      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-accent text-xs font-black text-ink ring-4 ring-accent/15">
        {n}
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        <p className="mb-1.5 flex items-baseline gap-2">
          <span className="text-sm font-semibold">{title}</span>
          <span className="text-[0.6875rem] text-white/40">{when}</span>
        </p>
        {children}
      </div>
    </li>
  );
}

function CheckRow({ icon, text }: { icon: ReactNode; text: ReactNode }) {
  return (
    <p className="flex items-center gap-2.5 rounded-xl bg-white/[0.04] px-3 py-2 text-xs text-white/70">
      <span className="text-rug">{icon}</span>
      <span>{text}</span>
    </p>
  );
}

/** The network, the program (copy, Explorer) and the data attribution: the foot of the About card. */
function ProofRows() {
  const network = CHAIN.replace("solana:", "");
  return (
    <dl className="flex flex-col divide-y divide-white/[0.06] border-t border-white/[0.06] text-xs">
      <div className="flex items-center justify-between gap-3 px-4 py-2.5">
        <dt className="text-white/50">Network</dt>
        <dd className="m-0 inline-flex items-center gap-1.5 rounded-full bg-accent/12 px-2.5 py-0.5 font-semibold text-accent capitalize ring-1 ring-accent/30">
          <span aria-hidden className="size-1.5 rounded-full bg-accent" />
          Solana {network}
        </dd>
      </div>
      <div className="flex items-center justify-between gap-3 py-1.5 pr-2.5 pl-4">
        <dt className="text-white/50">Beagly program</dt>
        <dd className="m-0 flex items-center gap-1">
          <span className="font-mono text-white/80">{shortAddr(PROGRAM_ID)}</span>
          <IconCopy value={PROGRAM_ID} label="Copy the program ID" />
          <a
            href={explorer("address", PROGRAM_ID)}
            target="_blank"
            rel="noreferrer"
            aria-label={`The program on Solana Explorer (${EXPLORER_CLUSTER})`}
            className="grid size-7 place-items-center rounded-full text-white/55 transition-colors hover:bg-white/[0.08] hover:text-white"
          >
            <ExternalLink size={13} aria-hidden />
          </a>
        </dd>
      </div>
      <div className="px-4 py-3">
        <dt className="sr-only">Token data</dt>
        <dd className="m-0">
          <Attribution className="justify-start" />
        </dd>
      </div>
    </dl>
  );
}
