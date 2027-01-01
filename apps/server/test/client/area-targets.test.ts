import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_AREA_TARGETS } from "@laxelore/protocol/combat-rules.js";

// Not literals: the client's files need DOM types, which the server is checked without.
const attacks: string = "../../../client/src/game/sim/attacks.js";
const entity: string = "../../../client/src/game/sim/entity.js";
interface Body {
  id: number;
  place(x: number, y: number): void;
}
const { Attacks } = (await import(attacks)) as { Attacks: new (world: unknown, me: Body) => { around(radius: number, chosen: Body): Body[] } };
const { Entity } = (await import(entity)) as { Entity: new (id: number, kind: string) => Body };

const at = (id: number, x: number): Body => {
  const e = new Entity(id, "monster");
  e.place(x, 0);
  return e;
};

test("an area skill picks no more than the server takes: the chosen one, then the nearest", () => {
  const me = at(1, 0);
  const monsters = Array.from({ length: 12 }, (_, i) => at(100 + i, 10 * (i + 1)));
  const around = (chosen: Body, radius = 1000) => new Attacks({ monsters: () => monsters }, me).around(radius, chosen).map((e) => e.id);
  assert.equal(MAX_AREA_TARGETS, 8);
  assert.deepEqual(around(me), [100, 101, 102, 103, 104, 105, 106, 107]);
  assert.deepEqual(around(monsters[11]!), [111, 100, 101, 102, 103, 104, 105, 106]);
  assert.deepEqual(around(me, 25), [100, 101]);
});
