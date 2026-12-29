import { currentLanguage, namespace, number } from "../../i18n/i18n.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { clearRanks, fighterTexts, RANK_STEPS, rankStep, rankTitle, setRank, showRanks } from "../../hud/ranks.js";
import { el, setText } from "../../ui/dom.js";

const RANK_FRAME_IDS = [33501, 33507];
const DUEL_JSON_OFFSET = 12;
const count = (value: unknown): number =>
  typeof value == "number" && Number.isSafeInteger(value) ? Math.max(0, value) : 0;

export interface DuelStats {
  t: "record";
  winner: number;
  battle: number;
  wins: number;
  losses: number;
}
export type DuelFrame = DuelStats | { t: "rank"; id: number; winner: number };

export function parseDuelFrame({ id, body }: Frame): DuelFrame | null {
  if (RANK_FRAME_IDS.includes(id)) {
    const r = new Reader({ id, body });
    return { t: "rank", id: r.u32(60), winner: Math.max(0, r.i32(960)) };
  }
  if (id !== 48325 || body.byteLength <= DUEL_JSON_OFFSET) return null;
  let json: Record<string, unknown> | null;
  try {
    json = JSON.parse(new TextDecoder().decode(body.subarray(DUEL_JSON_OFFSET))) as Record<string, unknown> | null;
  } catch {
    return null;
  }
  return json?.t === "record"
    ? {
        t: "record",
        winner: count(json.winner),
        battle: count(json.battle),
        wins: count(json.wins),
        losses: count(json.losses),
      }
    : json?.t === "rank"
      ? { t: "rank", id: count(json.id), winner: count(json.winner) }
      : null;
}

export const fightersText = namespace("fighters", fighterTexts);

export const formatPercent = (n: number): string =>
  new Intl.NumberFormat(currentLanguage().locale, { style: "percent" }).format(n);

export function duelOutcome(before: DuelStats, after: DuelStats): string | null {
  return after.wins > before.wins
    ? fightersText("won", { winner: number(after.winner - before.winner), battle: number(after.battle - before.battle) })
    : after.losses > before.losses && after.battle < before.battle
      ? fightersText("lost", { battle: number(before.battle - after.battle) })
      : null;
}

export function duelLines({ winner, battle, wins, losses }: DuelStats): { values: string[]; next: string } {
  const step = rankStep(winner);
  const next = RANK_STEPS[step];
  return {
    values: [
      number(winner),
      number(battle),
      fightersText("score", { wins: number(wins), losses: number(losses), rate: formatPercent(wins / Math.max(1, wins + losses)) }),
    ],
    next: next ? fightersText("next", { title: rankTitle(step + 1), n: number(next[0]) }) : fightersText("highest"),
  };
}

export interface DuelRecord {
  readonly own: DuelStats | null;
  begin(): void;
  receive(frame: Frame, myId: () => number | null): string | null;
  panel(): HTMLElement;
}

export const duelRecord: DuelRecord = new (class {
  #own: DuelStats | null = null;
  #panel: { el: HTMLElement; values: HTMLElement[]; next: HTMLElement } | null = null;

  get own(): DuelStats | null {
    return this.#own;
  }

  begin(): void {
    this.#own = null;
    clearRanks();
    if (this.#panel) this.#panel.el.hidden = true;
  }

  receive(frame: Frame, myId: () => number | null): string | null {
    const parsed = parseDuelFrame(frame);
    if (!parsed) return null;
    if (parsed.t === "rank") {
      setRank(parsed.id, parsed.winner);
      return null;
    }
    const outcome = this.#own && duelOutcome(this.#own, parsed);
    const me = myId();
    this.#own = parsed;
    if (me !== null) setRank(me, parsed.winner);
    showRanks(true);
    this.#draw();
    return outcome;
  }

  panel(): HTMLElement {
    const values = [el("b"), el("b"), el("b")];
    const next = el("p", "fg-next");
    const panel = el(
      "section",
      "fg-duels",
      { hidden: true, attrs: { "aria-label": fightersText("duels") } },
      ...(["winner", "battle", "record"] as const).map((key, i) =>
        el("div", "fg-line", {}, el("span", "", {}, fightersText(key)), values[i]),
      ),
      next,
    );
    this.#panel = { el: panel, values, next };
    this.#draw();
    return panel;
  }

  #draw(): void {
    if (!this.#own || !this.#panel) return;
    const { el: panel, values, next } = this.#panel;
    const lines = duelLines(this.#own);
    panel.hidden = false;
    values.forEach((value, i) => setText(value, lines.values[i]!));
    setText(next, lines.next);
  }
})();
