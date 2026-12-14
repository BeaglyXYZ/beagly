// Practice cards this browser has already played or skipped: a skipped card never comes back
// (issue #31). Kept in localStorage per card set.

const key = (setId: number) => `beagly:seen:${setId}`;

export function seen(setId: number): number[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const v = JSON.parse(localStorage.getItem(key(setId)) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => Number.isInteger(x)) : [];
  } catch {
    return [];
  }
}

export function markSeen(setId: number, leafIndex: number) {
  if (typeof localStorage === "undefined") return;
  const all = new Set(seen(setId));
  all.add(leafIndex);
  localStorage.setItem(key(setId), JSON.stringify([...all]));
}
