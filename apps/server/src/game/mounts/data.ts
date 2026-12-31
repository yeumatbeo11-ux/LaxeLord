export interface Mount {
  /** The monster template it looks like. */
  id: number;
  /** Used to get on and off. The client's texts name these ("mount.<item>.name"); its item table still calls them vouchers. */
  item: number;
  name: string;
  text: string;
  /** How much faster than on foot, as in the client's data/mounts.ts. */
  percent: number;
}

const RIDE = "Use it to ride, use it again to get off.";

export const MOUNTS: readonly Mount[] = [
  { id: 10090, item: 5142302, name: "Wolf", text: `A wolf of your own. ${RIDE}`, percent: 20 },
  { id: 10091, item: 5142303, name: "Hell Wolf", text: `A hell wolf of your own. ${RIDE}`, percent: 20 },
  { id: 10120, item: 5142101, name: "Jungle Tiger", text: `A tiger of your own. ${RIDE}`, percent: 30 },
  { id: 10121, item: 5142102, name: "Dark Tiger", text: `A tiger of your own. ${RIDE}`, percent: 40 },
];

export const CAST_MS = 3000;
/** After an attack or a hit, no getting on for this long. */
export const FIGHT_MS = 5000;
/** The maps named "Dungeon". Duels have no server part yet; they must end the ride when they get one. */
export const NO_RIDING: ReadonlySet<number> = new Set([40004, 40005, 50003, 50004]);
