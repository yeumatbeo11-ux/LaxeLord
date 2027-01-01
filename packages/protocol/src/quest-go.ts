import type { Frame } from "./framing.js";
import { QUEST_GO } from "./ids.js";
import type { Reader } from "./reader.js";
import { Writer } from "./writer.js";

/** Asks to be taken to where that quest goes on. Names no place: the server finds it. */
export const encodeQuestGo = (questId: number): Frame => ({ id: QUEST_GO, body: new Writer(20).u32(4, 20).u32(16, questId).body });

export const decodeQuestGo = (r: Reader): number => r.u32(16);
