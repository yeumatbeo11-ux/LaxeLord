export const RIDE_MESSAGE = 310090;

export interface RideNow {
  heard<E>(entity: E): E | null | undefined;
  [hook: string]: any;
}

export interface RideState {
  now: RideNow | null;
  parts: unknown;
  mail: unknown[];
  receive: ((frame: { id: number; body: Uint8Array }) => void) | null;
  toggle: ((value: unknown) => void) | null;
  mine: ((itemId: number) => void) | null;
  told: ((text: unknown) => void) | null;
  trip: ((what: "new" | "arrives" | "leaves") => void) | null;
  hide: ((id: number) => boolean) | null;
}

export const rideState: RideState = {
  now: null,
  parts: null,
  mail: [],
  receive: null,
  toggle: null,
  mine: null,
  told: null,
  trip: null,
  hide: null,
};

export interface SimView {
  entities(): Iterable<unknown>;
  entity(id: number): unknown;
}

export function withRides<S extends SimView>(sim: S): S {
  return Object.create(sim, {
    entities: {
      value: function* () {
        for (const e of sim.entities()) yield rideState.now?.heard(e) ?? e;
      },
    },
    entity: {
      value: (id: number) => {
        const e = sim.entity(id);
        return e && (rideState.now?.heard(e) ?? e);
      },
    },
  }) as S;
}
