type Listener = (data: never) => void;

export class EventEmitter {
  private readonly listeners = new Map<string, Set<Listener>>();

  on(event: string, fn: (data: never) => void): () => void {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, (set = new Set()));
    set.add(fn as Listener);
    return () => void set.delete(fn as Listener);
  }

  once(event: string, fn: (data: never) => void): () => void {
    const off = this.on(event, (data) => {
      off();
      fn(data);
    });
    return off;
  }

  emit(event: string, data?: unknown): void {
    for (const fn of [...(this.listeners.get(event) ?? [])]) {
      try {
        (fn as (d: unknown) => void)(data);
      } catch (e) {
        queueMicrotask(() => {
          throw e;
        });
      }
    }
  }
}

export class ServerError extends Error {
  override name = "ServerError";
  readonly code: number;
  constructor(code: number, message?: string) {
    super(message ?? `error ${code}`);
    this.code = code;
  }
}

export class ConnectionError extends Error {
  override name = "ConnectionError";
}

export const LOGIN_ERRORS: Record<number, string> = {
  1: "wrong account name",
  2: "wrong password",
  3: "already connected",
  4: "blocked account",
  5: "blocked address",
  6: "state change failed",
  100: "login failed",
};

export const CHAR_CREATE_ERRORS: Record<number, string> = {
  21: "invalid name",
  22: "invalid name",
  27: "name too long",
  624: "character creation failed",
  625: "name already in use",
  626: "no more characters allowed",
};

export const LOGOUT_REASONS: Record<number, string> = {
  0: "unknown error",
  1: "saving failed",
  2: "another login for this account",
  3: "placement failed",
  4: "character select timeout",
  5: "in-game timeout",
  6: "too many errors",
  7: "authentication timeout",
};

const CLOSE_REASONS: Record<number, string> = {
  1000: "closed",
  1001: "the bridge is stopping",
  4408: "idle too long",
  4429: "too much traffic",
  4502: "the game server does not answer",
};

export interface Closed {
  code: number;
  reason: string;
  byUs: boolean;
}

export function describeClose(c: Closed): string {
  return c.reason || CLOSE_REASONS[c.code] || (c.code === 1006 ? "refused or lost" : `code ${c.code}`);
}
