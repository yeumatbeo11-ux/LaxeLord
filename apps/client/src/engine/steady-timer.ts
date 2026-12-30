let worker: Worker | null | undefined;
let lastId = 0;
const waiting = new Map<number, () => void>();

function startWorker(): Worker | null {
  try {
    const created = new Worker(new URL("./steady-worker.ts", import.meta.url), { type: "module" });
    created.onmessage = ({ data: id }: MessageEvent<number>) => {
      const fn = waiting.get(id);
      waiting.delete(id);
      fn?.();
    };
    created.onerror = (event) => {
      event.preventDefault();
      worker = null;
      created.terminate();
      const left = [...waiting.values()];
      waiting.clear();
      for (const fn of left) setTimeout(fn, 0);
    };
    return created;
  } catch {
    return null;
  }
}

/** setTimeout for a hidden page: browsers slow the page's own timers to one a second, later one a minute, but not a worker's. */
export function steadyTimeout(fn: () => void, ms: number): void {
  if (worker === undefined) worker = startWorker();
  if (!worker) {
    setTimeout(fn, ms);
    return;
  }
  waiting.set(++lastId, fn);
  worker.postMessage({ id: lastId, ms });
}
