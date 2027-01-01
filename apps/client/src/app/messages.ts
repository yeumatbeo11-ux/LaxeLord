import { namespace } from "../i18n/i18n.js";
import { APP_TEXTS } from "./texts.js";
import type { LoginError } from "../session/session.js";

export const appText = namespace("app", APP_TEXTS);
export const text = appText.text;

export const loadingLabel = (mapName: string | undefined): string => (mapName ? appText("loadingMap", { map: mapName }) : appText("loading"));
export const riseText = (name: string | undefined): string => (name ? appText("rise", { name }) : appText("riseSomebody"));
export const loginMessage = (error: LoginError): string => appText(error);

const CREATE_ERRORS: Record<number, keyof typeof APP_TEXTS> = {
  21: "nameNotAllowed",
  22: "nameNotAllowed",
  27: "nameTooLong",
  625: "nameTaken",
  626: "fiveCharacters",
};
export const createMessage = (code: number): string => {
  const key = CREATE_ERRORS[code];
  return key ? appText(key) : appText("createFailed", { code: String(code) });
};
/** The server answers a refused password with its login codes (apps/server/src/core/login.ts); 6 is SHOP_NOT_EMPTY (game/market/service.ts). */
const DELETE_ERRORS: Record<number, keyof typeof APP_TEXTS> = { 2: "badCredentials", 5: "tooMany", 6: "shopNotEmpty" };
export const deleteMessage = (code: number): string => {
  const key = DELETE_ERRORS[code];
  return key ? appText(key) : appText("deleteFailed", { code: String(code) });
};

const SYSTEM_TEXTS: Record<string, keyof typeof APP_TEXTS> = {
  targetInappropriate: "selectMonster",
  targetMissing: "targetGone",
  targetUnreachable: "noWay",
  notEnoughMp: "notEnoughMp",
  notEnoughHp: "notEnoughHp",
  notEnoughGauge: "notEnoughGauge",
  skillCooldown: "skillCooldown",
  wrongWeapon: "wrongWeapon",
  nobodyInReach: "nobodyInReach",
  deadPlayerFirst: "deadPlayerFirst",
  formNoSkills: "formNoSkills",
  skillRefused: "skillRefused",
  skillUnavailable: "skillUnavailable",
  cannotAct: "cannotAct",
};

export function systemMessage(key: string, args: string[] = []): string | undefined {
  const [skill = ""] = args;
  const name = key === "skillCooldown" && !skill ? "cooldown" : SYSTEM_TEXTS[key];
  return name && appText(name, { skill });
}
