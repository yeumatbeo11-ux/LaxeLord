export type PcFile = [file: string, texture: string];

export interface PcSex {
  name: string;
  bare: Record<string, PcFile>;
  capes: Record<string, PcFile>;
  faces: Record<string, PcFile>;
  hair: Record<string, PcFile>;
  scale: Record<string, number>;
}

export interface PcItem {
  kind: string;
  twoHanded?: boolean;
  standIn?: number[];
  file?: PcFile;
  [sexName: string]: unknown;
}

export interface PcClip {
  pack: string;
  clip?: string | number;
  seconds: number[];
  loop: boolean;
  hitMs: number[];
}

export interface PcIndex {
  skeleton: string;
  bones: string[];
  sexes: Record<string, PcSex>;
  clips: Record<string, PcClip>;
  packs: Record<string, { man: string; woman: string; [name: string]: string }>;
  items: Record<string, PcItem>;
  sockets: { main: Record<string, [string, string]>; off: Record<string, [string, string]>; mainTwoHanded: Record<string, [string, string]> };
  attackRows: Record<string, Record<string, number> | undefined>;
  attacks: Record<string, number>;
  stances: Record<string, [number, number, number]>;
  eyes: Record<string, string>;
}

export interface PlayerLook {
  classId: number;
  sex: number;
  face: number;
  hair: number;
  colours?: { hair?: number; eyes?: number };
  bodySize?: number;
  equip: number[];
  weaponSet: number;
  costume?: number;
}

export interface ClipRef {
  sequence: number;
  clip: string;
  file: string;
  seconds: number;
  loop: boolean;
  hitMs: number[];
}

export interface AssemblyPart {
  slot: string;
  file: string;
  textures: { base: string; eye?: string };
}

export interface AssemblyAttachment {
  hand: "main" | "off";
  item: number;
  kind: string;
  file: string;
  textures: { base: string };
  bone: string;
  sheathedBone: string;
}

export interface AssemblyClips {
  idle: ClipRef;
  walk: ClipRef;
  run: ClipRef;
  idleLong: ClipRef[];
  appear: ClipRef | null;
  attack: ClipRef[];
  attackNear: ClipRef;
  attackCritical: ClipRef;
  hit: ClipRef;
  hitHeavy: ClipRef;
  die: ClipRef;
  dead: ClipRef;
  revive: ClipRef;
  pickup: ClipRef;
  sit: ClipRef;
  sitDown: ClipRef;
  sitGround: ClipRef;
  standUp: ClipRef;
  jump: ClipRef[];
}

export interface Assembly {
  skeleton: string;
  scale: number;
  stance: number;
  parts: AssemblyPart[];
  attachments: AssemblyAttachment[];
  clips: AssemblyClips;
  files: string[];
  later: string[];
  textures: string[];
  standIns: { item: number; shown: number }[];
}

export const classSlot = (classId: number): number => ((classId - 1) % 8) + 1;

export const isWeapon = (kind: string): boolean => !/^(body|gloves|boots|head|cape)$/.test(kind);

export function pick<T>(table: Record<string, T>, key: number | string | undefined, fallback: number | string): T {
  const found = table[String(key ?? fallback)] ?? table[String(fallback)];
  if (found === undefined) throw Error(`pc2 index: no entry ${fallback}`);
  return found;
}

export function clipOf(index: PcIndex, sex: number, sequence: number): ClipRef | null {
  const clip = index.clips[String(sequence)];
  if (!clip) return null;
  const pack = index.packs[clip.pack];
  return pack
    ? { sequence, clip: String(clip.clip ?? sequence), file: sex === 2 ? pack.woman : pack.man, seconds: clip.seconds[sex - 1] ?? 0, loop: clip.loop, hitMs: clip.hitMs }
    : null;
}

export function assemble(index: PcIndex, look: PlayerLook): Assembly {
  const sex = look.sex === 2 ? 2 : 1;
  const body = pick(index.sexes, sex, 1);
  const classId = Number.isInteger(look.classId) && look.classId >= 1 && look.classId <= 40 ? look.classId : 1;
  const needClip = (sequence: number): ClipRef => {
    const clip = clipOf(index, sex, sequence);
    if (!clip) throw Error(`pc2 index: no clip ${sequence}`);
    return clip;
  };
  const standIns: { item: number; shown: number }[] = [];
  const fileOf = (item: number, entry: PcItem): PcFile | undefined => {
    const shown = entry.standIn?.[sex - 1];
    if (shown) standIns.push({ item, shown });
    return entry.file ?? (entry[body.name] as PcFile | undefined);
  };
  const slots = new Map<string, PcFile>();
  for (const slot of ["body", "gloves", "boots"]) slots.set(slot, pick(body.bare, slot, slot));
  const cape = classId <= 16 ? body.capes[String(classSlot(classId))] : undefined;
  if (cape) slots.set("cape", cape);
  look.equip.forEach((id, slot) => {
    const entry = id ? index.items[String(id)] : undefined;
    if (!entry || isWeapon(entry.kind) || (slot >= 1 && slot <= 4)) return;
    const file = fileOf(id, entry);
    if (file) slots.set(entry.kind, file);
  });
  const face = pick(body.faces, look.face, 1);
  const hairStyle = look.hair >= 1 && look.hair <= 10 ? look.hair : 1;
  const hairColour = look.colours?.hair ?? 1;
  const hair = pick(body.hair, (hairStyle - 1) * 5 + (hairColour >= 1 && hairColour <= 5 ? hairColour : 1), 1);
  const parts: AssemblyPart[] = [
    { slot: "face", file: face[0], textures: { base: face[1], eye: pick(index.eyes, look.colours?.eyes, 1) } },
    { slot: "hair", file: hair[0], textures: { base: hair[1] } },
    ...[...slots].map(([slot, file]) => ({ slot, file: file[0], textures: { base: file[1] } })),
  ];
  const [mainId, offId] = look.weaponSet === 1 ? [look.equip[4], look.equip[3]] : [look.equip[2], look.equip[1]];
  const attachments: AssemblyAttachment[] = [];
  const attach = (hand: "main" | "off", id: number | undefined): PcItem | undefined => {
    const entry = id ? index.items[String(id)] : undefined;
    if (!id || !entry || !isWeapon(entry.kind)) return undefined;
    const socket = (hand === "off" ? index.sockets.off : entry.twoHanded ? { ...index.sockets.main, ...index.sockets.mainTwoHanded } : index.sockets.main)[entry.kind];
    const file = socket && fileOf(id, entry);
    if (file) {
      attachments.push({ hand, item: id, kind: entry.kind, file: file[0], textures: { base: file[1] }, bone: socket[0], sheathedBone: socket[1] });
      return entry;
    }
    return undefined;
  };
  const main = attach("main", mainId);
  const off = attach("off", offId);
  const SPECIAL_STANCES: Record<string, number> = { staff: 4, javelin: 5, bow: 6 };
  let stance = 0;
  if (main) {
    stance = SPECIAL_STANCES[main.kind] ?? (main.twoHanded ? 2 : 1);
    if (off && off.kind !== "shield") stance = 3;
  }
  const row = (main && index.attackRows[String(stance)]?.[main.kind]) ?? 1;
  const attackBase = pick(index.attacks, row, 1);
  const [idle, walk, run] = pick(index.stances, stance, 0);
  const longIdle = 1101 + 10 * classSlot(classId);
  const clips: AssemblyClips = {
    idle: needClip(idle),
    walk: needClip(walk),
    run: needClip(run),
    idleLong: [0, 1, 2].map((i) => clipOf(index, sex, longIdle + i)).filter((clip): clip is ClipRef => clip !== null),
    appear: clipOf(index, sex, longIdle),
    attack: [0, 1, 2, 3, 4, 5, 6].map((i) => needClip(attackBase + i)),
    attackNear: needClip(attackBase + 7),
    attackCritical: needClip(attackBase + 8),
    hit: needClip(5002),
    hitHeavy: needClip(5001),
    die: needClip(7),
    dead: needClip(8),
    revive: needClip(9),
    pickup: needClip(10),
    sit: needClip(1101),
    sitDown: needClip(3071),
    sitGround: needClip(3072),
    standUp: needClip(3073),
    jump: [needClip(36), needClip(37), needClip(38)],
  };
  const files = new Set([index.skeleton, ...parts.map((part) => part.file), ...attachments.map((item) => item.file), clips.idle.file]);
  const later = new Set([clips.hit.file, clips.attackNear.file]);
  for (const pack of [`class${classSlot(classId)}`, ...(classId > 8 ? [`class${classSlot(classId)}b`] : [])]) {
    const file = index.packs[pack]?.[body.name];
    if (file) later.add(file);
  }
  const textures = new Set([...parts, ...attachments].flatMap((each) => Object.values(each.textures) as string[]));
  return {
    skeleton: index.skeleton,
    scale: body.scale[look.bodySize ?? (sex === 1 ? 1 : 3)] ?? 1,
    stance,
    parts,
    attachments,
    clips,
    files: [...files],
    later: [...later],
    textures: [...textures],
    standIns,
  };
}

const costumeFile = (folder: string, model: number, texture: number): PcFile => [`${folder}/${model}.glb`, String(texture)];

const COSTUMES: Record<number, { man: PcFile; woman: PcFile; weapons: Record<string, PcFile> }> = {
  3178001: {
    man: costumeFile("part", 21478011, 22478011),
    woman: costumeFile("part", 21478012, 22478012),
    weapons: {
      sword: costumeFile("weapon", 21111188, 22111188),
      sword2: costumeFile("weapon", 21111288, 22111288),
      bow: costumeFile("weapon", 21115288, 22115288),
      javelin: costumeFile("weapon", 21116188, 22116188),
    },
  },
};

export function applyCostume(assembly: Assembly, look: PlayerLook): Assembly {
  const costume = look.costume ? COSTUMES[look.costume] : undefined;
  if (!costume) return assembly;
  const body = look.sex === 2 ? costume.woman : costume.man;
  const attachments = assembly.attachments.flatMap((item) => {
    const file = costume.weapons[item.kind === "sword" && assembly.stance === 2 ? "sword2" : item.kind];
    return file ? [{ ...item, file: file[0], textures: { base: file[1] } }] : [];
  });
  const parts: AssemblyPart[] = [{ slot: "body", file: body[0], textures: { base: body[1] } }];
  const all = [...parts, ...attachments];
  return {
    ...assembly,
    parts,
    attachments,
    files: [...new Set([assembly.skeleton, ...all.map((each) => each.file), assembly.clips.idle.file])],
    textures: [...new Set(all.map((each) => each.textures.base))],
    standIns: [],
  };
}

const CLASS_ARMOUR = [1, 1, 2, 2, 1, 2, 3, 3];

export function plainLook(index: PcIndex, look: PlayerLook): PlayerLook {
  const slot = (((look.classId - 1) % 8) + 8) % 8 || 0;
  const armour = 21e5 + CLASS_ARMOUR[slot]! * 1e4 + 1;
  const [main, off] = look.weaponSet === 1 ? [look.equip[4], look.equip[3]] : [look.equip[2], look.equip[1]];
  const base = (id: number | undefined): number => {
    if (!id || !index.items[id]) return 0;
    const first = Math.floor(id / 1e3) * 1e3 + 1;
    return index.items[first] ? first : id;
  };
  return {
    classId: slot + 1,
    sex: look.sex,
    face: 1,
    hair: 1,
    colours: { hair: 1, eyes: 1 },
    equip: [0, base(off), base(main), 0, 0, armour + 1e3, 0, armour + 2e3, armour + 3e3, 0, 0, 0, 0],
  } as PlayerLook;
}
