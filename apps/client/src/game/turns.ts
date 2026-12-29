const waiting: (() => void)[] = [];
let running = false;
let budget = 4;
let lastFrame = 0;
let sliceStart = 0;

const visible = (): boolean => typeof document < "u" && !document.hidden;

const nextFrame = (fn: () => void): void => {
  if (visible()) {
    requestAnimationFrame((t) => {
      budget = Math.min(14, Math.max(4, (t - lastFrame) * 0.25));
      lastFrame = t;
      setTimeout(fn, 0);
    });
  } else setTimeout(fn, 16);
};

export function yieldTurn(): Promise<void> {
  return new Promise((resolve) => {
    waiting.push(resolve);
    if (running) return;
    running = true;
    lastFrame = performance.now();
    const start = (): void => {
      sliceStart = performance.now();
      step();
    };
    const step = (): void => {
      waiting.shift()?.();
      setTimeout(() => {
        if (waiting.length) {
          if (performance.now() - sliceStart < budget) step();
          else nextFrame(start);
        } else running = false;
      }, 0);
    };
    nextFrame(start);
  });
}

export function turnTaker(): () => Promise<void> | undefined {
  let last = -Infinity;
  return () =>
    performance.now() - last < budget
      ? undefined
      : yieldTurn().then(() => {
          last = performance.now();
        });
}
