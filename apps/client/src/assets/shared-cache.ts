export interface Shared<V> {
  value: Promise<V>;
  release(): void;
}

interface Entry<V> {
  refs: number;
  value: Promise<V>;
  ready: V | undefined;
  timer: ReturnType<typeof setTimeout> | undefined;
  drop: boolean;
}

export class SharedCache<K, V> {
  load: (key: K) => Promise<V>;
  free: (value: V) => void;
  keepMs: number;
  entries = new Map<K, Entry<V>>();

  constructor(load: (key: K) => Promise<V>, free: (value: V) => void, keepMs = 0) {
    this.load = load;
    this.free = free;
    this.keepMs = keepMs;
  }

  acquire(key: K): Shared<V> {
    const entry = this.entries.get(key) ?? this.start(key);
    clearTimeout(entry.timer);
    entry.drop = false;
    entry.refs++;
    let held = true;
    return {
      value: entry.value,
      release: () => {
        if (held) {
          held = false;
          if (--entry.refs === 0) this.unused(key, entry);
        }
      },
    };
  }

  *values(): Generator<V> {
    for (const entry of this.entries.values()) if (entry.ready) yield entry.ready;
  }

  dropUnused(): void {
    for (const [key, entry] of [...this.entries]) {
      if (entry.refs > 0) continue;
      clearTimeout(entry.timer);
      entry.drop = true;
      this.unused(key, entry);
    }
  }

  private start(key: K): Entry<V> {
    const entry: Entry<V> = { refs: 0, value: this.load(key), ready: undefined, timer: undefined, drop: false };
    this.entries.set(key, entry);
    entry.value.then(
      (value) => {
        entry.ready = value;
        if (entry.refs === 0) this.unused(key, entry);
      },
      () => this.entries.delete(key),
    );
    return entry;
  }

  private unused(key: K, entry: Entry<V>): void {
    const ready = entry.ready;
    if (!ready) return;
    const drop = () => {
      this.entries.delete(key);
      this.free(ready);
    };
    if (this.keepMs <= 0 || entry.drop) drop();
    else entry.timer = setTimeout(drop, this.keepMs);
  }
}
