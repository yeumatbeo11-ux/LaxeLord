export interface AmbientPlace {
  id: number;
  x: number;
  y: number;
  radius: number;
  least: number;
  round: [number, number];
}

export interface AmbientSet {
  map: number;
  file: string;
  parts: Record<string, Record<number, [number, number]>>;
  places: AmbientPlace[];
}

const STORM_FOREST: AmbientSet = {
  map: 50002,
  file: `storm-forest`,
  parts: {
    ogg: { 14101: [0, 48389], 14102: [48389, 45900] },
    m4a: { 14101: [0, 76193], 14102: [76193, 72123] },
  },
  places: [
    { id: 14101, x: 13925, y: 11100, radius: 12500, least: 0.5, round: [0.2, 10.2132] },
    { id: 14102, x: 13200, y: 11500, radius: 12500, least: 0.5, round: [0.2, 9.656] },
  ],
};

export default STORM_FOREST;
