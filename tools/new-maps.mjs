// The 25 maps of levels 1 to 150, in order: one per 6 levels, from id 60003 up. Each row makes the ground of its map
// (tools/map-land.mjs) and its entry, gate and monsters (tools/make-world.mjs). See docs/MAPS-MONSTERS-ITEMS.md.

export const FIRST_MAP = 60003;
export const LEVELS_PER_MAP = 6;

/** grass: three kinds of ground cover that mix; fog as the client has it, 0 to 1; waves: the colour of the water. */
const LOOKS = {
  meadow: { grass: [[86, 122, 46], [128, 150, 62], [62, 98, 44]], soil: [150, 122, 82], sand: [184, 166, 118], rock: [118, 110, 98], bed: [44, 92, 104], waves: [46, 112, 128], noon: [0.62, 0.77, 0.93] },
  forest: { grass: [[58, 94, 42], [84, 116, 52], [40, 72, 38]], soil: [112, 90, 62], sand: [132, 120, 84], rock: [92, 92, 84], bed: [32, 70, 70], waves: [38, 92, 92], noon: [0.55, 0.7, 0.68] },
  autumn: { grass: [[168, 104, 44], [196, 142, 58], [134, 74, 40]], soil: [124, 92, 62], sand: [188, 162, 112], rock: [120, 104, 92], bed: [58, 84, 92], waves: [60, 104, 116], noon: [0.86, 0.76, 0.62] },
  beach: { grass: [[112, 140, 66], [150, 162, 84], [88, 122, 60]], soil: [206, 184, 132], sand: [226, 208, 158], rock: [150, 138, 120], bed: [66, 142, 150], waves: [60, 152, 164], noon: [0.66, 0.85, 0.95] },
  swamp: { grass: [[74, 86, 42], [98, 104, 52], [52, 66, 40]], soil: [88, 76, 54], sand: [98, 92, 62], rock: [84, 84, 72], bed: [46, 62, 40], waves: [64, 88, 52], noon: [0.56, 0.64, 0.5] },
  highland: { grass: [[104, 118, 64], [136, 138, 84], [82, 98, 60]], soil: [132, 116, 90], sand: [160, 150, 122], rock: [128, 124, 118], bed: [54, 88, 104], waves: [52, 104, 126], noon: [0.7, 0.78, 0.86] },
  desert: { grass: [[212, 178, 112], [228, 198, 134], [194, 156, 94]], soil: [180, 142, 88], sand: [232, 208, 152], rock: [168, 126, 82], bed: [74, 128, 122], waves: [64, 138, 136], noon: [0.93, 0.84, 0.66] },
  canyon: { grass: [[176, 106, 66], [200, 132, 84], [148, 82, 54]], soil: [156, 104, 72], sand: [206, 156, 112], rock: [146, 76, 52], bed: [84, 104, 96], waves: [80, 124, 116], noon: [0.92, 0.72, 0.56] },
  snow: { grass: [[222, 230, 238], [240, 244, 248], [196, 210, 224]], soil: [160, 158, 158], sand: [206, 216, 226], rock: [122, 130, 142], bed: [104, 150, 178], waves: [120, 168, 196], noon: [0.82, 0.89, 0.96] },
  lavender: { grass: [[126, 98, 160], [158, 126, 184], [96, 104, 88]], soil: [134, 110, 98], sand: [186, 168, 166], rock: [120, 110, 128], bed: [70, 88, 136], waves: [78, 108, 160], noon: [0.78, 0.72, 0.92] },
  ash: { grass: [[104, 98, 92], [128, 120, 110], [82, 78, 76]], soil: [92, 80, 72], sand: [140, 130, 118], rock: [72, 68, 68], bed: [64, 70, 72], waves: [84, 94, 98], noon: [0.66, 0.62, 0.6] },
  moonlit: { grass: [[46, 84, 96], [66, 112, 120], [36, 62, 86]], soil: [86, 86, 104], sand: [128, 140, 158], rock: [78, 86, 108], bed: [40, 70, 124], waves: [58, 104, 168], noon: [0.44, 0.58, 0.78] },
  obsidian: { grass: [[70, 68, 78], [92, 88, 98], [52, 50, 60]], soil: [88, 74, 70], sand: [112, 104, 108], rock: [44, 42, 52], bed: [40, 56, 72], waves: [56, 84, 104], noon: [0.5, 0.5, 0.58] },
  lava: { grass: [[86, 62, 54], [112, 78, 64], [62, 46, 44]], soil: [120, 78, 56], sand: [176, 84, 40], rock: [56, 44, 44], bed: [214, 84, 22], waves: [222, 92, 26], noon: [0.72, 0.46, 0.34] },
  crystal: { grass: [[92, 84, 148], [128, 112, 184], [70, 70, 122]], soil: [118, 106, 146], sand: [172, 164, 204], rock: [102, 88, 158], bed: [84, 92, 190], waves: [104, 116, 214], noon: [0.64, 0.6, 0.92] },
  shade: { grass: [[66, 50, 82], [88, 64, 104], [46, 38, 62]], soil: [78, 62, 78], sand: [116, 92, 124], rock: [50, 42, 64], bed: [72, 34, 104], waves: [98, 48, 134], noon: [0.42, 0.34, 0.54] },
  summit: { grass: [[206, 214, 226], [232, 236, 242], [150, 158, 172]], soil: [138, 138, 146], sand: [188, 196, 208], rock: [98, 104, 120], bed: [92, 138, 182], waves: [108, 158, 204], noon: [0.72, 0.84, 1] },
};

/**
 * turn: quarter turns of the whole map, so that its gate is in the west (0), south (1), east (2) or north (3).
 * sky: the original map whose sky it borrows; only 40002, 40003 and 40006 have a night that is in gamedata. hills: height of the rolling ground, in cells. ponds: how many, from small to large.
 * crags: how many steep rocks stand around. river: across the middle, with two fords. dunes: long waves instead of round hills.
 * shore: the east side is sea.
 */
const ROWS = [
  { name: "Greenhollow Meadow", look: "meadow", turn: 0, sky: 40006, hills: 1.6, ponds: [6, 9], crags: 4 },
  { name: "Bramblewood Glade", look: "forest", turn: 1, sky: 40002, hills: 2.4, ponds: [8], crags: 9 },
  { name: "Copperleaf Vale", look: "autumn", turn: 2, sky: 40006, hills: 2, ponds: [], crags: 5, river: true },
  { name: "Saltwind Shore", look: "beach", turn: 0, sky: 40002, hills: 1.4, ponds: [5], crags: 5, shore: true },
  { name: "Reedmarsh Fen", look: "swamp", turn: 3, sky: 40003, hills: 1, ponds: [4, 5, 6, 7, 5, 4, 6], crags: 2 },
  { name: "Stonebrook Highlands", look: "highland", turn: 1, sky: 40002, hills: 3.4, ponds: [], crags: 12, river: true },
  { name: "Ambersand Dunes", look: "desert", turn: 2, sky: 40006, hills: 2.6, ponds: [], crags: 6, dunes: true },
  { name: "Mossveil Basin", look: "forest", turn: 3, sky: 40003, hills: 2, ponds: [13], crags: 6 },
  { name: "Redrock Canyon", look: "canyon", turn: 0, sky: 40006, hills: 1.6, ponds: [], crags: 20 },
  { name: "Frostmelt Tundra", look: "snow", turn: 1, sky: 40002, hills: 2, ponds: [9, 6, 5], crags: 5 },
  { name: "Lavender Steppe", look: "lavender", turn: 2, sky: 40002, hills: 2.2, ponds: [7], crags: 3, dunes: true },
  { name: "Ashen Foothills", look: "ash", turn: 3, sky: 40003, hills: 3.2, ponds: [5], crags: 12 },
  { name: "Moonpetal Grove", look: "moonlit", turn: 0, sky: 40003, hills: 2, ponds: [7, 10], crags: 6 },
  { name: "Sunscorch Oasis", look: "desert", turn: 1, sky: 40006, hills: 2, ponds: [12, 5], crags: 7, dunes: true },
  { name: "Thornmire Bog", look: "swamp", turn: 2, sky: 40003, hills: 1.2, ponds: [7, 5, 8, 4, 6], crags: 8 },
  { name: "Glacierhorn Pass", look: "snow", turn: 3, sky: 40002, hills: 2.4, ponds: [], crags: 14, river: true },
  { name: "Goldenfall Ridge", look: "autumn", turn: 0, sky: 40002, hills: 3.6, ponds: [6], crags: 12 },
  { name: "Obsidian Flats", look: "obsidian", turn: 1, sky: 40003, hills: 1, ponds: [4, 6], crags: 16 },
  { name: "Coral Lagoon", look: "beach", turn: 2, sky: 40002, hills: 1.4, ponds: [10, 6], crags: 6, shore: true },
  { name: "Whispering Barrens", look: "canyon", turn: 3, sky: 40003, hills: 2.4, ponds: [], crags: 8, dunes: true },
  { name: "Emberflow Crater", look: "lava", turn: 0, sky: 40003, hills: 2.2, ponds: [7, 5], crags: 10, river: true },
  { name: "Starfall Plateau", look: "crystal", turn: 1, sky: 40003, hills: 2, ponds: [8, 5], crags: 14 },
  { name: "Rimeguard Reach", look: "snow", turn: 2, sky: 40003, hills: 2.4, ponds: [6, 5], crags: 18, shore: true },
  { name: "Voidshade Hollow", look: "shade", turn: 3, sky: 40003, hills: 2.2, ponds: [6, 8, 5], crags: 12 },
  { name: "Worldspine Summit", look: "summit", turn: 0, sky: 40002, hills: 3.8, ponds: [9], crags: 20 },
];

/** With `levels`, and a `seed` that makes its random numbers its own. */
export const NEW_MAPS = ROWS.map((row, i) => ({
  ...row,
  id: FIRST_MAP + i,
  seed: i + 1,
  colours: LOOKS[row.look],
  levels: [i * LEVELS_PER_MAP + 1, (i + 1) * LEVELS_PER_MAP],
}));
