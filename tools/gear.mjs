// The gear of levels 50 to 150: one plain piece per kind and tier, its numbers carried on from the original pieces.
// Written into gamedata by tools/extend-gamedata.mjs. See docs/MAPS-MONSTERS-ITEMS.md.

export const TIERS = [
  [50, "Dawnsteel"],
  [60, "Stormforged"],
  [70, "Moonsilver"],
  [80, "Emberwrought"],
  [90, "Frostbound"],
  [100, "Sunforged"],
  [110, "Duskborn"],
  [120, "Starforged"],
  [130, "Wyrmforged"],
  [140, "Voidtouched"],
  [150, "Worldspine"],
];

/** By the first four digits of the item id, which client and server tell the kind and the hands from. */
export const KINDS = {
  1111: "Sword",
  1112: "Axe",
  1113: "Hammer",
  1114: "Claw",
  1121: "Greatsword",
  1122: "Great Axe",
  1123: "Great Hammer",
  1125: "Scythe",
  1131: "Spear",
  1142: "Bow",
  1161: "Staff",
  1191: "Shield",
  2111: "Plate Armor",
  2112: "Gauntlets",
  2113: "Greaves",
  2121: "Light Armor",
  2122: "Light Gloves",
  2123: "Light Boots",
  2131: "Robe",
  2132: "Cloth Gloves",
  2133: "Cloth Shoes",
  2180: "Helm",
  3110: "Sash",
  3120: "Ring",
  3130: "Necklace",
  3140: "Stone",
};

/** 1111905 is the sword of level 50, 1111915 that of level 150. No original piece has such an id. */
export const gearId = (kind, level) => Number(kind) * 1000 + 900 + level / 10;
export const isOurs = (id) => TIERS.some(([level]) => id % 1000 === 900 + level / 10) && Math.floor(id / 1000) in KINDS;

const ATTACKS = new Set([13120, 13130, 13140]);
/** Columns of a row of items.json. */
const COL = { id: 0, name: 1, text: 2, grade: 5, type: 6, durability: 9, price: 10, weight: 13, needs: 14, effects: 15, set: 16 };
const levelOf = (row) => row[COL.needs][1];

/** The polynomial of that degree closest to the points [x, y], as a function. */
export function fit(points, degree) {
  const n = degree + 1;
  const rows = Array.from({ length: n }, (_, i) => [
    ...Array.from({ length: n }, (_, j) => points.reduce((sum, [x]) => sum + x ** (i + j), 0)),
    points.reduce((sum, [x, y]) => sum + y * x ** i, 0),
  ]);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < n; k++) {
      if (k === i) continue;
      const f = rows[k][i] / rows[i][i];
      rows[k] = rows[k].map((v, j) => v - f * rows[i][j]);
    }
  }
  return (x) => rows.reduce((sum, row, i) => sum + (row[n] / row[i]) * x ** i, 0);
}

/** The new rows for items.json, each with the original piece whose icon and looks it borrows. */
export function makeGear(items) {
  return Object.entries(KINDS).flatMap(([kind, label]) => {
    const all = items.filter((row) => Math.floor(row[COL.id] / 1000) === Number(kind) && !isOurs(row[COL.id]) && row[COL.type] === 1 && levelOf(row) > 0);
    all.sort((a, b) => a[COL.grade] - b[COL.grade] || levelOf(a) - levelOf(b));
    const plain = all.filter((row) => row[COL.grade] === 0);
    const top = plain.at(-1);
    // A rare weapon of level 36 hits harder than a plain one of 50 would; of armour the plain pieces are the strongest.
    const rare = all.filter((row) => row[COL.grade] === 3);
    const best = rare.length ? rare : plain;
    const looks = all.slice(-TIERS.length);
    // A straight line, but never below the best there is.
    const along = (pick, rows = plain) => {
      const line = fit(rows.map((row) => [levelOf(row), pick(row)]), 1);
      return (level) => Math.max(pick(rows.at(-1)), Math.round(line(level)));
    };
    const [durability, price, weight] = [COL.durability, COL.price, COL.weight].map((column) => along((row) => row[column]));
    const effects = top[COL.effects].map(([id, how], i) => {
      if (!ATTACKS.has(id)) {
        const value = along((row) => row[COL.effects][i][2], best);
        return (level) => [id, how, value(level)];
      }
      // Attack grows faster than the level, as a monster's HP does. Some original pieces have a most below their least: left out.
      const sound = best.map((row) => [levelOf(row), ...row[COL.effects][i].slice(2)]).filter(([, least, most]) => least <= most);
      const middle = fit(sound.map(([level, least, most]) => [level, (least + most) / 2]), 2);
      const last = sound.slice(-3);
      const spread = last.reduce((sum, [, least, most]) => sum + (most - least) / (most + least), 0) / last.length;
      return (level) => [id, how, Math.round(middle(level) * (1 - spread)), Math.round(middle(level) * (1 + spread))];
    });
    return TIERS.map(([level, tier], i) => {
      const look = looks[Math.floor((i * looks.length) / TIERS.length)];
      const row = [...look];
      row[COL.id] = gearId(kind, level);
      row[COL.name] = `${tier} ${label}`;
      row[COL.text] = "";
      row[COL.grade] = 0;
      row[COL.durability] = durability(level);
      // To the hundred, as the original prices of such pieces.
      row[COL.price] = Math.round(price(level) / 100) * 100;
      row[COL.weight] = weight(level);
      row[COL.needs] = [top[COL.needs][0], level, 0, 0, 0, 0, 0];
      row[COL.effects] = effects.map((at) => at(level));
      row[COL.set] = 0;
      return { row, look: look[COL.id] };
    });
  });
}
