import type { Sim, SelfState } from "../game/sim/sim.js";
import type { GameData, Skill } from "../data/game-data.js";
import type { HudState, QuickSlotView } from "../ui/hud.js";

const QUICK_SLOTS = 10;

export function quickSkills(self: Pick<SelfState, "skillBook" | "quick">, data: Pick<GameData, "skill">): (Skill | null)[] {
  const learned = new Map<number, Skill>();
  for (const code of self.skillBook) {
    const skill = code === 0 ? undefined : data.skill(code);
    if (skill && !skill.passive) learned.set(Math.floor(code / 10), skill);
  }
  const bar: (Skill | null)[] = Array.from({ length: QUICK_SLOTS }, () => null);
  for (const entry of self.quick) {
    if (entry.type !== "skill" || entry.slot >= QUICK_SLOTS) continue;
    const base = Math.floor(entry.id / 10);
    const skill = learned.get(base);
    if (skill) {
      bar[entry.slot] = skill;
      learned.delete(base);
    }
  }
  for (const skill of learned.values()) {
    const free = bar.indexOf(null);
    if (free < 0) break;
    bar[free] = skill;
  }
  return bar;
}

export function hudState(
  sim: Sim,
  data: GameData,
  assets: { icon(kind: string, id: number): QuickSlotView["icon"] | undefined },
): HudState | null {
  const { self } = sim;
  if (!self) return null;
  const { blocks } = self;
  const from = data.expForLevel(blocks.level);
  const to = data.expForLevel(blocks.level + 1);
  const target = self.targetId === null ? undefined : sim.entity(self.targetId);
  return {
    name: self.name,
    classId: blocks.classId,
    level: blocks.level,
    hp: blocks.curHp,
    maxHp: blocks.maxHp,
    mp: blocks.curMp,
    maxMp: blocks.maxMp,
    expFraction: Number.isFinite(to) && to > from ? Math.min(1, Math.max(0, (blocks.exp - from) / (to - from))) : 0,
    target: target ? { name: target.name, level: target.level, hp: target.hp, maxHp: target.maxHp, player: target.kind === "player" } : null,
    quick: quickSkills(self, data).map(
      (skill) =>
        skill && {
          code: skill.code,
          name: skill.name,
          icon: assets.icon("skill", skill.baseId) ?? null,
          usable: blocks.curMp >= skill.costMp,
          cooldownFraction:
            skill.cooldownMs > 0 ? Math.min(1, Math.max(0, ((self.cooldownEndsMs.get(skill.code) ?? 0) - sim.timeMs) / skill.cooldownMs)) : 0,
        },
    ),
    dead: sim.entity(self.id)?.dead ?? false,
  };
}
