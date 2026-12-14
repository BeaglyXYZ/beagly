"use client";

import { useEffect, useState } from "react";
import { setDevOption, useDevOption } from "./dev-option";

const OPTIONS = [
  { value: "new", label: "Baru", note: "Hasil besar, alasan aturan, petunjuk, detail token" },
  { value: "old", label: "Lama", note: "Desain jawaban sebelumnya" },
];

/** Dev only: switches the answer sheet's design live, to compare. Not rendered in production. */
export function DevPanel() {
  const v = useDevOption("reveal", "new");
  const [open, setOpen] = useState(true);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest("input, textarea, select")) return;
      const o = OPTIONS[Number(e.key) - 1];
      if (o) setDevOption("reveal", o.value);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div
      data-dev-panel
      className="fixed top-4 left-4 z-[100] w-60 rounded-2xl border border-white/10 bg-[#141417]/95 p-3 text-sm text-white shadow-2xl backdrop-blur"
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between text-xs font-semibold tracking-wide text-white/60 uppercase"
      >
        Dev: isi jawaban
        <span aria-hidden>{open ? "−" : "+"}</span>
      </button>
      {open && (
        <div className="mt-2 flex flex-col gap-1">
          {OPTIONS.map((o) => (
            <button
              key={o.value}
              type="button"
              onClick={() => setDevOption("reveal", o.value)}
              aria-pressed={v === o.value}
              className={`rounded-xl px-3 py-2 text-left transition-colors ${
                v === o.value ? "bg-accent text-ink" : "hover:bg-white/8"
              }`}
            >
              <span className="block font-semibold">{o.label}</span>
              <span className={`block text-xs ${v === o.value ? "text-ink/70" : "text-white/50"}`}>
                {o.note}
              </span>
            </button>
          ))}
          <p className="mt-1 text-[0.6875rem] text-white/40">
            Tombol 1 dan 2 juga bisa. Buka jawaban dulu (swipe kartu).
          </p>
        </div>
      )}
    </div>
  );
}
