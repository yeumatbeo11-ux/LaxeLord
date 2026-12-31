import { DuelMessage, type DuelNews } from "@laxelore/protocol/duel.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import { jsonFrame } from "../../core/wire.js";

export { encodeDuelEnd as endFrame, encodeDuelInfo as infoFrame, encodeDuelStart as startFrame } from "@laxelore/protocol/duel.js";

export const newsFrame = (news: DuelNews): Frame => jsonFrame(DuelMessage.news, 0, news);
