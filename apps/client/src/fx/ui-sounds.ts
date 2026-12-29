import '../data/emotes.js';
import { splitFrame } from '@laxelore/protocol/frames.js';
import { uiSoundOf } from '../assets/ui-sounds.js';

export const UI_SOUNDS = {
  click: 17001,
  window: 17011,
  money: 17030,
  skillOnBar: 17035,
  learned: 17043,
  statPoint: 17046,
  quest: 17056,
  lost: 17057,
  error: 17059,
  gaugeFull: 17065,
  gauge: 17066,
};

const WINDOWS = new Set(['character', 'skills', 'trade', 'shop', 'bag', 'map']);
const KEYS = new Set(['character', 'skills', 'party', 'friends', 'guild']);

const QUEST = 34017;
const BUY = 34019;
const MONEY = 34013;
const LEARN = 34015;
const STAT_POINT = 34027;
const QUICK_BAR = 34033;
const ITEM = 34034;
const REFUSED = 34036;
const GAUGE = 34051;
const ERROR = 9201;
const ITEM_ERROR = 305007;
const USE_SLOT = 305012;
const OK = 0;
const ITEM_USE = 2;
const ITEM_LOST = [18, 19];
const NOT_ITEM_A = 10;
const NOT_ITEM_B = 9;
const QUEST_TALK = 801;
const BUY_A = 1003;
const BUY_B = 1005;
const BUY_C = 1006;
const QUIET_REFUSAL = 132;
const GAUGE_STEP = 600;
const GAUGE_FULL = 5;
const ERROR_AT: Record<number, number> = { [QUEST]: 16, [REFUSED]: 24, 34044: 16, 34069: 16 };

interface Frame {
  id: number;
  body: Uint8Array;
}

interface RawSession {
  onRaw(listener: (bytes: Uint8Array) => void): unknown;
  sendRaw(bytes: Uint8Array): void;
  readonly openText: unknown;
  readonly chatChars: unknown;
}

export class UiSounds {
  o: { me: () => number | undefined; sound?: (id: number) => void };
  bag: (slot: number) => number | undefined = () => undefined;
  heard: (frame: Frame) => void = () => undefined;
  #on = false;
  #open = new Set<string>();
  #watch: MutationObserver | null = null;
  #gauge: number | null = null;
  #refused = false;
  #slots = new Map<number, number>();

  constructor(options: { me: () => number | undefined; sound?: (id: number) => void }) {
    this.o = options;
  }

  listen<T extends { session: RawSession }>(context: T): T {
    const { session } = context;
    session.onRaw((bytes) => this.received(splitFrame(bytes) as Frame));
    return Object.create(context, {
      session: {
        enumerable: true,
        value: {
          onRaw: (listener: (bytes: Uint8Array) => void) => session.onRaw(listener),
          sendRaw: (bytes: Uint8Array) => {
            const frame = splitFrame(bytes) as Frame;
            this.sent(frame);
            this.heard(frame);
            session.sendRaw(bytes);
          },
          get openText() {
            return session.openText;
          },
          get chatChars() {
            return session.chatChars;
          },
        },
      },
    });
  }

  mount(root: ParentNode): void {
    const shade = root.querySelector('.lx-menu')?.closest<HTMLElement>('.lx-shade');
    if (!shade) return;
    let hidden = shade.hidden;
    this.#watch?.disconnect();
    this.#watch = new MutationObserver(() => {
      if (shade.hidden !== hidden) {
        hidden = shade.hidden;
        this.#play(UI_SOUNDS.window);
      }
    });
    this.#watch.observe(shade, { attributes: true, attributeFilter: ['hidden'] });
  }

  show(on: boolean): void {
    this.#on = on;
  }

  end(): void {
    this.#gauge = null;
    this.#slots.clear();
  }

  windows(isOpen: (name: string) => boolean): void {
    const open = new Set([...WINDOWS].filter(isOpen));
    const same = open.size === this.#open.size && [...open].every((name) => this.#open.has(name));
    this.#open = open;
    if (!same) this.#play(UI_SOUNDS.window);
  }

  key(name: string): void {
    if (KEYS.has(name)) this.#play(UI_SOUNDS.click);
  }

  refused(): void {
    if (this.#refused) this.#refused = false;
    else this.#play(UI_SOUNDS.error);
  }

  sent(frame: Frame): void {
    const r = read(frame);
    switch (frame.id) {
      case ITEM: {
        const kind = r.u32(28);
        if (r.u16(16) === ITEM_USE && kind !== NOT_ITEM_A && kind !== NOT_ITEM_B) this.#item(r.u32(33));
        break;
      }
      case QUICK_BAR: {
        const page = r.u32(24);
        const value = r.u32(28);
        const kind = value >>> 30;
        if (page === 1 && kind === 2) this.#play(UI_SOUNDS.skillOnBar);
        else if (page <= 1 && kind === 1) this.#item(value & 16777215);
        break;
      }
      case USE_SLOT: {
        if (r.u32(4) !== 1) break;
        const slot = r.u8(10);
        const item = r.u32(13) > 0 ? this.bag(r.u16(8)) : this.#slots.get(slot);
        if (item === undefined) break;
        this.#slots.set(slot, item);
        this.#item(item);
        break;
      }
      case STAT_POINT:
        this.#play(UI_SOUNDS.statPoint);
        break;
      case QUEST:
        if (r.u32(20) === QUEST_TALK) this.#play(UI_SOUNDS.quest);
    }
  }

  received(frame: Frame): void {
    this.#refused = false;
    const { id } = frame;
    const r = read(frame);
    const me = this.o.me();
    const mine = me !== undefined && r.u32(8) === me;
    switch (id) {
      case MONEY:
        if (r.u32(16) === 0 && [1, 15].includes(r.u32(24))) this.#play(UI_SOUNDS.money);
        break;
      case LEARN:
        if (r.u32(16) === 0) this.#play(UI_SOUNDS.learned);
        break;
      case ITEM:
        if (mine && r.u16(18) === 0 && ITEM_LOST.includes(r.u16(16))) {
          this.#play(UI_SOUNDS.lost);
          this.#refused = true;
        }
        break;
      case GAUGE: {
        const level = Math.min(GAUGE_FULL, Math.floor(r.u32(16) / GAUGE_STEP));
        const was = this.#gauge;
        this.#gauge = level;
        if (was !== null && level > was) this.#play(level === GAUGE_FULL ? UI_SOUNDS.gaugeFull : UI_SOUNDS.gauge);
        break;
      }
      case ERROR:
      case ITEM_ERROR:
        this.#slots.clear();
        if (id === ERROR || r.u16(4) !== OK) this.#play(UI_SOUNDS.error);
        break;
      case BUY: {
        const kind = r.u32(88);
        const what = r.u32(20);
        if (r.u32(16) !== 0 && ((kind === 2 && [BUY_A, BUY_B, BUY_C].includes(what)) || (kind === 6 && what === BUY_B))) {
          this.#play(UI_SOUNDS.error);
        }
        break;
      }
      default: {
        const at = ERROR_AT[id];
        const code = at === undefined ? 0 : r.u32(at);
        if (mine && code !== 0 && (id !== REFUSED || code !== QUIET_REFUSAL)) this.#play(UI_SOUNDS.error);
      }
    }
  }

  #item(item: number): void {
    const sound = uiSoundOf(item);
    if (sound !== 0) this.#play(sound);
  }

  #play(id: number): void {
    if (this.#on) this.o.sound?.(id);
  }
}

function read({ body }: Frame): { u8(at: number): number; u16(at: number): number; u32(at: number): number } {
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const fits = (at: number, size: number): boolean => at >= 4 && at - 4 + size <= body.byteLength;
  return {
    u8: (at) => (fits(at, 1) ? view.getUint8(at - 4) : 0),
    u16: (at) => (fits(at, 2) ? view.getUint16(at - 4, true) : 0),
    u32: (at) => (fits(at, 4) ? view.getUint32(at - 4, true) : 0),
  };
}
