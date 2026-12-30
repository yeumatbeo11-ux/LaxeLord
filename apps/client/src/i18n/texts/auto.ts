import { namespace } from "../i18n.js";

export const AUTO_TEXTS = {
  actives: "Attack skills",
  activesHow: "Checked skills are cast while auto attack is on, the first one first.",
  buffs: "Buffs",
  buffsHow: "The game does not tell when a buff ends. Each checked one is cast again after the seconds you set.",
  noSkills: "You have not learned one yet.",
  earlier: "{skill}: cast earlier",
  later: "{skill}: cast later",
  again: "{skill}: seconds until it is cast again",
  seconds: "sec",
  loot: "Loot",
  lootOn: "Pick up loot between fights",
  lootWhat: "Pick up",
  lootGold: "Gold only",
  lootQuest: "Gold and quest items",
  lootAll: "Everything",
  lootWithin: "How far to walk for loot",
  potions: "Potions",
  hpBelow: "HP potion below % (0: never)",
  mpBelow: "MP potion below % (0: never)",
  targets: "Monsters",
  range: "How far to look for monsters",
};

export const autoText = namespace("auto", AUTO_TEXTS);
