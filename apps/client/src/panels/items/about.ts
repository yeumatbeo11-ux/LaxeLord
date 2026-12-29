import { attributeLines, derivedTip, type DerivedKey } from "../../ui/attributes.js";
import { statValues } from "../social/card/item-rules.js";
import { itemText, statNames, type ItemTextKey } from "../social/card/texts.js";
import type { ItemStore } from "./store.js";

export const TIP_ID = "it-tip";

export function aboutTip(store: ItemStore, what: number | string): HTMLElement[] | null {
  const { stats } = store;
  return stats
    ? typeof what == "number"
      ? attributeLines(what, statNames[what]!, stats.classId, { own: statValues(stats)[what]!, more: stats.bonus[what] ?? 0 })
      : derivedTip(
          what as DerivedKey,
          what === "carry" ? "" : itemText(what as ItemTextKey),
          statNames,
          what === "defence" ? stats.defense : what === "magicDefence" ? stats.magicDefense : 0,
        )
    : null;
}
