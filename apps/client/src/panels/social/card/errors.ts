import { itemText, type ItemTextKey } from "./texts.js";

export const ITEM_ERRORS: Record<number, ItemTextKey> = {
  40: "eTooFar",
  54: "eGone",
  57: "eMoney",
  70: "eLevel",
  74: "eStrength",
  76: "eAgility",
  77: "eCondition",
  78: "eWisdom",
  79: "eIntelligence",
  100: "doesNotWork",
  101: "eNotInBag",
  103: "eCannotUse",
  105: "eMoney",
  123: "eNoRoom",
  125: "eNotNow",
  130: "eNoTrade",
  134: "eNoDrop",
  135: "eHeavy",
  138: "eEnhanceFailed",
  139: "eMaterials",
  140: "eStone",
  141: "eNothingToEnhance",
  142: "eNothingToEnhance",
  143: "eHighest",
  144: "eBroken",
  145: "eMoney",
  146: "eMaterials",
  202: "eNotNow",
  213: "eYouCannot",
  703: "eAmount",
  32513: "eFight",
};

export const SKILL_ERRORS: Record<number, ItemTextKey> = {
  24: "eClass",
  70: "eLevel",
  71: "cannotBeLearned",
  73: "eBookFull",
  201: "eAnotherFirst",
  204: "eMastered",
  205: "eSkillPoints",
  208: "eLearned",
};

export const itemErrorText = (code: number): string => itemText(ITEM_ERRORS[code] ?? "doesNotWork");

export const skillErrorText = (code: number): string => itemText(SKILL_ERRORS[code] ?? "cannotBeLearned");
