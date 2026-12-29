import { splitFrame } from '@laxelore/protocol/frames.js';
import { Reader } from '@laxelore/protocol/reader.js';
import type { Quality } from '../fx/types.js';
import type { CampfireOptions, CampfireScene } from './campfire-scene.js';

const FIRE_NEW = 33516;
const FIRE_SEEN = 33517;
const FIRE_GONE = 33512;
const WARP = 34003;
const WARP_SAME_MAP = 2;
const ID_AT = 16;
const KIND_AT = 20;
const X_AT = 28;
const OWNER_MAX = 24;
const CAMPFIRE_KIND = 43001;
const RETRY_MS = 15e3;
const WARM_RANGE = 250;

export interface Campfire {
  t: 'fire';
  id: number;
  fresh: boolean;
  x: number;
  y: number;
  owner: string;
}

type CampfireMessage = Campfire | { t: 'gone'; id: number } | { t: 'warp'; id: number };

interface Frame {
  id: number;
  body: Uint8Array;
}

function decode(frame: Frame): CampfireMessage | null {
  const { id, body } = frame;
  if (id !== FIRE_NEW && id !== FIRE_SEEN && id !== FIRE_GONE && id !== WARP) return null;
  const reader = new Reader(frame as never);
  try {
    return id === FIRE_GONE
      ? { t: 'gone', id: reader.u32(ID_AT) }
      : id === WARP
        ? reader.u16(26) === WARP_SAME_MAP
          ? null
          : { t: 'warp', id: reader.u32(8) }
        : reader.u32(KIND_AT) === CAMPFIRE_KIND
          ? {
              t: 'fire',
              id: reader.u32(ID_AT),
              fresh: id === FIRE_NEW,
              x: reader.f32(X_AT),
              y: reader.f32(32),
              owner: ownerName(body.subarray(36)),
            }
          : null;
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

function ownerName(bytes: Uint8Array): string {
  const end = bytes.indexOf(0);
  return new TextDecoder()
    .decode(end < 0 ? bytes : bytes.subarray(0, end))
    .replace(/\p{Cc}/gu, '')
    .trim()
    .slice(0, OWNER_MAX);
}

export interface CampfiresInfo {
  fires: number;
  flames: number;
  particles: number;
  drawCalls: number;
  heard: number;
}

export interface Campfires {
  receive(bytes: Uint8Array): void;
  frame(dt: number): void;
  tune(quality: Quality): void;
  list(): IterableIterator<Campfire>;
  warms(at: { x: number; y: number }): boolean;
  onChange(listener: () => void): void;
  clear(): void;
  info(): CampfiresInfo;
  dispose(): void;
}

export function createCampfires(options: CampfireOptions): Campfires {
  const fires = new Map<number, Campfire>();
  const listeners = new Set<() => void>();
  let scene: CampfireScene | null = null;
  let retryAt = -Infinity;
  let disposed = false;
  let quality = options.scene.quality;
  const changed = (): void => {
    for (const listener of listeners) listener();
  };

  function load(): void {
    if (scene || retryAt > performance.now()) return;
    retryAt = Infinity;
    import('./campfire-scene.js')
      .then(({ loadFires }) => loadFires(options))
      .then((loaded) => {
        if (disposed) loaded.dispose();
        else {
          scene = loaded;
          scene.tune(quality);
          for (const fire of fires.values()) scene.light(fire);
        }
      })
      .catch((error) => {
        console.warn('no campfires', error);
        retryAt = performance.now() + RETRY_MS;
      });
  }

  function clear(): void {
    scene?.clear();
    if (fires.size) {
      fires.clear();
      changed();
    }
  }

  return {
    receive(bytes) {
      if (bytes.length < 4) return;
      const message = decode(splitFrame(bytes) as Frame);
      if (!message) return;
      if (message.t === 'warp') {
        for (const entity of options.world.entities()) {
          if (entity.isSelf && entity.id === message.id) {
            clear();
            return;
          }
        }
        return;
      }
      if (message.t === 'gone') {
        if (!fires.delete(message.id)) return;
        scene?.putOut(message.id);
      } else {
        fires.set(message.id, message);
        load();
        scene?.light(message);
      }
      changed();
    },
    frame(dt) {
      if (fires.size && !scene) load();
      scene?.frame(dt);
    },
    tune(next) {
      quality = next;
      scene?.tune(next);
    },
    list: () => fires.values(),
    warms: ({ x, y }) => {
      for (const fire of fires.values()) if (Math.hypot(fire.x - x, fire.y - y) <= WARM_RANGE) return true;
      return false;
    },
    onChange(listener) {
      listeners.add(listener);
    },
    clear,
    info: () => ({ fires: fires.size, ...(scene?.info() ?? { flames: 0, particles: 0, drawCalls: 0, heard: 0 }) }),
    dispose() {
      disposed = true;
      clear();
      scene?.dispose();
      scene = null;
    },
  };
}
