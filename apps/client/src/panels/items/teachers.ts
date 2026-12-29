import { dataText } from "../../i18n/i18n.js";
import { decodeNpcPlace, ItemMessage } from "@laxelore/protocol/item-codec.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import { Reader, type Vec3 } from "@laxelore/protocol/reader.js";
import { baseClass } from "../social/card/item-rules.js";
import { itemText } from "../social/card/texts.js";

export const TEACHER_RULES_FRAME_ID = 310009;
const TILE = 25;
const TILE_MARGIN = 20;
export const TEACHER_TIES = ["skills", "recipes", "make", "enhance"] as const;
export type TeacherTie = (typeof TEACHER_TIES)[number];

const ENHANCER = 41150;
const CRAFTSMAN = 41160;
const SKILL_MASTERS = 41210;
const MIODEN = 40006;

export const TEACHER_NPCS: Record<number, [string, string]> = {
  [ENHANCER]: ["Crist", "Item Enhancer"],
  [CRAFTSMAN]: ["Dashima", "Craftsman"],
  41211: ["Krion", "Fighter Skill Master"],
  41212: ["Imoshif", "Mechanician Skill Master"],
  41213: ["Shurain", "Blade Runner Skill Master"],
  41214: ["Ashanti", "Ranger Skill Master"],
  41215: ["Jerome", "Knight Skill Master"],
  41216: ["Naomi", "Atalanta Skill Master"],
  41217: ["Zikrion", "Magician Skill Master"],
  41218: ["Flora", "Priest Skill Master"],
};

export const TEACHER_LINE_KEYS = {
  skills: "teachesSkills",
  recipes: "teachesRecipes",
  make: "makesNear",
  enhance: "enhancesNear",
} as const;

export class Teachers {
  classId: () => number;
  position: () => { x: number; y: number } | null;
  #tied: Partial<Record<TeacherTie, boolean>> = {};
  #reach = 0;
  #npcs = new Map<number, { who: number; at: Vec3 }>();

  constructor(classId: () => number, position: () => { x: number; y: number } | null) {
    this.classId = classId;
    this.position = position;
  }

  receive(frame: Frame): void {
    const r = new Reader(frame);
    if (frame.id === ItemMessage.npcAppears || frame.id === ItemMessage.npcStands) {
      const { objectId, templateId, position } = decodeNpcPlace(r);
      if (templateId in TEACHER_NPCS) this.#npcs.set(objectId, { who: templateId, at: position });
    } else if (frame.id === ItemMessage.objectGone) this.#npcs.delete(r.u32(16));
    else if (frame.id === TEACHER_RULES_FRAME_ID) this.#rules(r);
  }

  #rules(r: Reader): void {
    try {
      const { at } = JSON.parse(new TextDecoder().decode(r.frame.body.subarray(12))) as {
        at?: Partial<Record<TeacherTie, unknown>> & { tiles?: number };
      };
      this.#tied = Object.fromEntries(TEACHER_TIES.map((tie) => [tie, at?.[tie] === true]));
      this.#reach = (at?.tiles ?? 12) * TILE - TILE_MARGIN;
    } catch {
    }
  }

  leave(): void {
    this.#npcs.clear();
  }

  tied(tie: TeacherTie): boolean {
    return this.#tied[tie] === true;
  }

  who(tie: TeacherTie): number {
    return tie === "skills" ? SKILL_MASTERS + baseClass(this.classId()) : tie === "enhance" ? ENHANCER : CRAFTSMAN;
  }

  near(tie: TeacherTie): boolean {
    if (!this.tied(tie)) return true;
    const me = this.position();
    const who = this.who(tie);
    return (
      !me ||
      [...this.#npcs.values()].some((npc) => npc.who === who && Math.hypot(npc.at.x - me.x, npc.at.y - me.y) <= this.#reach)
    );
  }

  get state(): string {
    return TEACHER_TIES.map((tie) => (this.near(tie) ? "1" : "0")).join("");
  }

  line(tie: TeacherTie): string {
    const who = this.who(tie);
    const [name, title] = TEACHER_NPCS[who]!;
    return itemText(TEACHER_LINE_KEYS[tie], {
      name: dataText(`npc.${who}.name`, name),
      title: dataText(`npc.${who}.title`, title),
      map: dataText(`map.${MIODEN}`, "Mioden"),
    });
  }
}
