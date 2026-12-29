const CARD_DELAY_MS = 300;
const CHEST_WAIT_MS = 8500;
const AFTER_CHEST_MS = 5500;
const RESULT_WAIT_MS = 12e3;
const SHUT_DELAY_MS = 1e3;

export function hideFirst(...elements: HTMLElement[]): boolean {
  const shown = elements.find((element) => !element.hidden);
  if (shown) shown.hidden = true;
  return shown !== void 0;
}

export const cardExpired = (now: number, until: number, focused: boolean, fighting: boolean): boolean =>
  now > until && (!focused || fighting || now > until + 12e3);

const PYRE_REACH = 50;
const PYRE_STOP = 18.75;

export function pyreReach(
  me: { x: number; y: number },
  pyre: { x: number; y: number },
  spot: { x: number; y: number; radius: number },
): boolean {
  const far = Math.hypot(pyre.x - me.x, pyre.y - me.y);
  const stop = far > PYRE_STOP ? 1 - PYRE_STOP / far : 0;
  return (
    far <= PYRE_REACH &&
    Math.hypot(me.x + (pyre.x - me.x) * stop - spot.x, me.y + (pyre.y - me.y) * stop - spot.y) <= spot.radius
  );
}

export interface CardChest {
  text: string;
  at: { x: number; y: number; up?: number };
}

interface QueuedCard {
  last: boolean;
  from: number;
  until: number;
  comes: number;
  shut: number;
  draw: () => void;
  chest: CardChest | null;
}

export class CardQueue {
  all: QueuedCard[] = [];
  held: CardChest | null = null;

  add(chest: CardChest | null, now: number, draw: () => void): void {
    this.all.push({
      last: !chest,
      from: now + CARD_DELAY_MS,
      until: now + CHEST_WAIT_MS,
      comes: now + RESULT_WAIT_MS,
      shut: 1 / 0,
      draw,
      chest,
    });
    this.all.sort((a, b) => Number(a.last) - Number(b.last));
  }

  frame(now: number, waits: boolean, shownAt: number | null, unopened: boolean | null = false): void {
    const [first] = this.all;
    if (first?.last && unopened) {
      first.shut = Math.min(first.shut, now);
      if (now < first.shut + 45e3) first.from = now + SHUT_DELAY_MS;
    }
    if (first?.last && unopened === null && now < first.comes) return;
    this.held = first && waits && now >= first.from && now < first.until ? first.chest : null;
    if (
      !first ||
      now < first.from ||
      (waits && now < first.until) ||
      (first.last && shownAt !== null && now < shownAt + AFTER_CHEST_MS)
    )
      return;
    this.all.shift();
    first.draw();
  }

  open(): void {
    if (!this.held) return;
    this.held = null;
    this.all.shift()!.draw();
  }

  drop(all: boolean): void {
    this.held = null;
    for (let i = this.all.length - 1; i >= 0; i--) if (all || this.all[i]!.last) this.all.splice(i, 1);
  }
}
