// How far the hero's 3D Beagly has loaded, shared between HeroStage (which loads it) and the
// loading screen (which waits for it). Module state, so the screen also sees a load that finished
// before it started listening.

type Listener = (progress: number, done: boolean) => void;

let progress = 0;
let done = false;
const listeners = new Set<Listener>();

/** Download progress of the model, 0 to 1. */
export function reportModelProgress(p: number) {
  if (done) return;
  progress = Math.max(progress, Math.min(1, p));
  for (const l of listeners) l(progress, done);
}

/** The model is on screen, or could not load (the page goes on without it). */
export function reportModelDone() {
  if (done) return;
  done = true;
  progress = 1;
  for (const l of listeners) l(progress, done);
}

/** Calls back now with the current state, then on every change; returns the unsubscribe. */
export function onModelLoad(listener: Listener) {
  listeners.add(listener);
  listener(progress, done);
  return () => {
    listeners.delete(listener);
  };
}
