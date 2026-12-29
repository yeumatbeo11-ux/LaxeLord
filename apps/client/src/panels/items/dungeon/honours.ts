import type { PartyScore } from "./run.js";

type ScoreField = "damage" | "healed" | "hits" | "souls" | "stops" | "raised" | "flames";

export const HONOURS: { key: string; of: ScoreField; icon: string; low?: boolean }[] = [
  { key: "mostDamage", of: "damage", icon: "strong" },
  { key: "mostHealing", of: "healed", icon: "mend" },
  { key: "fewestSigns", of: "hits", icon: "out", low: true },
  { key: "mostSouls", of: "souls", icon: "soul" },
  { key: "mostStops", of: "stops", icon: "pulse" },
  { key: "mostRaised", of: "raised", icon: "rise" },
  { key: "mostFlames", of: "flames", icon: "flame" },
];
const MOST_HONOURS = 2;

export interface Honour {
  key: string;
  icon: string;
  value: number | null;
}

export interface Shine {
  who: PartyScore;
  honours: Honour[];
  share: { of: "damage" | "healed"; percent: number } | null;
}

export function honours(party: PartyScore[]): Shine[] {
  const got = new Map<PartyScore, Honour[]>(party.map((who) => [who, []]));
  if (party.length > 1) {
    for (const { key, of, icon, low } of HONOURS) {
      const values = party.map((who) => who[of]).filter((value) => value >= 0);
      if (values.length < party.length) continue;
      const best = low ? Math.min(...values) : Math.max(...values);
      const winners = party.filter((who) => who[of] === best);
      if (!((!low && best === 0) || winners.length > Math.max(1, Math.floor(party.length / 3))))
        for (const who of winners) got.get(who)!.push({ key, icon, value: best });
    }
    if (party.some((who) => who.deaths > 0))
      for (const who of party) if (who.deaths === 0) got.get(who)!.push({ key: "neverFell", icon: "shield", value: null });
  }
  return party.map((who) => {
    const mine = got.get(who)!.slice(0, MOST_HONOURS);
    const share = (field: "damage" | "healed"): number => {
      const total = party.reduce((sum, other) => sum + Math.max(0, other[field]), 0);
      return total > 0 ? Math.round((Math.max(0, who[field]) * 100) / total) : 0;
    };
    const damage = share("damage");
    const healed = share("healed");
    const of = healed > damage ? "healed" : "damage";
    const percent = Math.max(damage, healed);
    return { who, honours: mine, share: mine.length === 0 && percent > 0 ? { of, percent } : null };
  });
}
