import { ownMonster, ownVoice, soundAlike } from '../data/own.js';
import { FxPack } from './fx-pack.js';
import type { FxKinds, MonsterSound } from './fx.js';
import type { FxScene, FxSound, FxWorld, Quality } from './types.js';

const NAME_PARTS = {
  ogg: { 1: [0, 2706], 3: [2706, 2979], 13: [5685, 2565], 15: [8250, 2648], 85: [10898, 7449], 179: [18347, 1696] },
  m4a: { 1: [0, 4460], 3: [4460, 6806], 13: [11266, 4431], 15: [15697, 4541], 85: [20238, 12005], 179: [32243, 3273] },
};
const SCAN_S = 0.25;
const RETRY_S = 5;
const NEAR = 1500;
const BUDGETS: Record<Quality, { particles: number; vertices: number; density: number; instances: number }> = {
  phone: { particles: 140, vertices: 2e3, density: 0.6, instances: 8 },
  tablet: { particles: 220, vertices: 3e3, density: 0.8, instances: 10 },
  desktop: { particles: 400, vertices: 5e3, density: 1, instances: 16 },
};
const CALM_DENSITY = 0.3;

interface MonsterKind extends MonsterSound {
  voice: number;
  fx: number[];
}

interface MonsterTable {
  kinds: MonsterKind[];
  templates: Record<string, number>;
  voices: Record<number, unknown>;
}

function eitherVoice(kind: MonsterKind): MonsterKind {
  const death = kind.anims[10]?.snd?.[0];
  const hit = kind.anims[11];
  return {
    ...kind,
    either: true,
    anims: {
      ...kind.anims,
      ...(death &&
        hit?.snd && {
          11: {
            ...hit,
            snd: hit.snd.map((line) =>
              line[6] ? line : [line[0], line[1], line[2], line[3], line[4], line[5], death[5], line[7]],
            ),
          },
        }),
    },
  } as MonsterKind;
}

export interface MonsterFx {
  frame(dt: number): void;
  tune(quality: Quality): void;
  info(): { table: boolean; effects: string[]; voices: number[] };
  dispose(): void;
}

export function createMonsterFx({
  scene,
  world,
  kinds,
  sound,
  folder = '/assets/monsterfx/',
  calm = () => false,
}: {
  scene: FxScene;
  world: FxWorld;
  kinds: FxKinds;
  sound: FxSound;
  folder?: string;
  calm?: () => boolean;
}): MonsterFx {
  const packs = new Map<number, FxPack | null>();
  const voices = new Set<number>();
  const done = new Set<number>();
  const retryAt = new Map<number, number>();
  const more = sound.more as ((name: string, parts: unknown) => void) | undefined;
  let table: MonsterTable | null = null;
  let tableRetry = -Infinity;
  let clock = 0;
  let nextScan = 0;
  let disposed = false;
  let quality = scene.quality;
  let still = calm();
  more?.(`${folder}names`, NAME_PARTS);

  function loadTable(): void {
    if (tableRetry > clock) return;
    tableRetry = Infinity;
    fetch(`${folder}table.json`)
      .then((response) => {
        if (!response.ok) throw Error(`table.json: ${response.status}`);
        return response.json();
      })
      .then((json) => {
        table = json;
      })
      .catch((error) => {
        console.warn('monsterfx', error);
        tableRetry = clock + RETRY_S;
      });
  }

  function want(id: number): boolean {
    if (packs.has(id)) return true;
    if ((retryAt.get(id) ?? 0) > clock) return false;
    packs.set(id, null);
    FxPack.load(`fx${id}`, folder, kinds.anchor, BUDGETS[scene.quality])
      .then((p) => {
        if (disposed) p.dispose(scene);
        else {
          packs.set(id, p);
          tune(p);
          scene.add(p.batch.mesh);
          kinds.add(p);
        }
      })
      .catch((error) => {
        console.warn(`monsterfx: ${id}`, error);
        packs.delete(id);
        retryAt.set(id, clock + RETRY_S);
      });
    return true;
  }

  const tune = (p: FxPack): void => {
    p.player.density = BUDGETS[quality].density * (still ? CALM_DENSITY : 1);
  };
  const retune = (): void => {
    for (const p of packs.values()) if (p) tune(p);
  };

  function meet(templateId: number): void {
    const own = ownVoice(templateId) as MonsterSound | null | undefined;
    if (own === null) return;
    if (own && !kinds.knows(templateId)) kinds.learn([templateId], own);
    const kind = table!.kinds[table!.templates[soundAlike(templateId)] ?? -1];
    if (!kind) {
      done.add(templateId);
      return;
    }
    if (!own && ownMonster(templateId)) kinds.learn([templateId], eitherVoice(kind));
    else if (!own && !kinds.knows(templateId)) {
      kinds.learn(
        [
          templateId,
          ...Object.keys(table!.templates)
            .filter((key) => table!.templates[key] === table!.templates[soundAlike(templateId)])
            .map(Number),
        ],
        kind,
      );
    }
    if (kind.voice >= 0 && !voices.has(kind.voice)) {
      voices.add(kind.voice);
      more?.(`${folder}voice${kind.voice}`, table!.voices[kind.voice]);
    }
    if (kind.fx.map(want).every(Boolean) && kind.fx.every((id) => packs.get(id))) done.add(templateId);
  }

  function scan(): void {
    let at: { x: number; y: number } | null = null;
    for (const entity of world.entities()) if (entity.isSelf) at = entity.pos as { x: number; y: number };
    if (!at) return;
    for (const entity of world.entities()) {
      const id = entity.kind === 'monster' ? entity.templateId : (entity.form ?? 0);
      const pos = entity.pos as { x: number; y: number };
      if (id === 0 || done.has(id) || Math.hypot(pos.x - at.x, pos.y - at.y) > NEAR) continue;
      if (table) meet(id);
      else if (!kinds.knows(id)) loadTable();
    }
  }

  return {
    frame(dt) {
      if ((clock += dt) < nextScan) return;
      nextScan = clock + SCAN_S;
      if (still !== calm()) {
        still = !still;
        retune();
      }
      scan();
    },
    tune(next) {
      quality = next;
      retune();
    },
    info: () => ({
      table: table !== null,
      effects: [...packs].filter(([, p]) => p).map(([id]) => `fx${id}`),
      voices: [...voices],
    }),
    dispose() {
      disposed = true;
      for (const p of packs.values()) p?.dispose(scene);
      packs.clear();
    },
  };
}
