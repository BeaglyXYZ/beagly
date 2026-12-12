export function streaks(rightInOrder: readonly boolean[]): { current: number; best: number } {
  let current = 0;
  let best = 0;
  for (const right of rightInOrder) {
    current = right ? current + 1 : 0;
    if (current > best) best = current;
  }
  return { current, best };
}
