import { parseTerrain, type GridTerrain } from "../data/terrain.js";
import { History, monstersAt, toFlags, toSpawns, type Flag, type Spawns } from "./flags.js";

interface Monster {
  id: number;
  name: string;
  level: number;
}

interface MapInfo {
  rect: [x0: number, y0: number, x1: number, y1: number];
  /** The map whose ground this one has. */
  ground: number;
  npcs: [x: number, y: number][];
  gates: [x0: number, y0: number, x1: number, y1: number][];
  base: Spawns;
  spawns: Spawns;
  restartNeeded: boolean;
}

interface Open {
  id: number;
  info: MapInfo;
  history: History;
  picture: HTMLImageElement;
  terrain: GridTerrain | undefined;
}

const CELL = 25;
const HIT_PX = 10;
const NEW_RADIUS = 4;
const NAMES_FROM_SCALE = 4;
const TOKEN_KEY = "spawn-editor-token";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("view");
const g = canvas.getContext("2d")!;
const token = $<HTMLInputElement>("token");
const mapList = $<HTMLSelectElement>("map");
const monsterList = $<HTMLSelectElement>("monsters");
const search = $<HTMLInputElement>("search");
const fields = { x: $<HTMLInputElement>("x"), y: $<HTMLInputElement>("y"), radius: $<HTMLInputElement>("radius") };

let monsters = new Map<number, Monster>();
let open: Open | undefined;
let selected = -1;
let saving = false;
/** The selected flag while it is dragged; one step to undo when it is let go. */
let dragged: Flag | undefined;
const view = { x: 0, y: 0, scale: 1 };

function say(text: string, bad = false): void {
  $("message").textContent = text;
  $("message").classList.toggle("bad", bad);
}

async function api<T>(path: string, body?: object): Promise<T> {
  const res = await fetch(`/api/spawn-editor/${path}`, {
    method: body ? "PUT" : "GET",
    headers: { "x-editor-token": token.value },
    body: body && JSON.stringify(body),
    cache: "no-store",
  });
  const answer = (await res.json().catch(() => undefined)) as (T & { error?: string }) | undefined;
  if (res.ok && answer) return answer;
  throw Error(answer?.error ?? (res.status === 404 || res.status === 405 ? "The editor is off: set SPAWN_EDITOR_TOKEN and restart the server." : `The server does not answer (${res.status}).`));
}

const flags = (): readonly Flag[] => {
  const now = open?.history.now ?? [];
  return dragged ? now.with(selected, dragged) : now;
};
const nameOf = (id: number): string => {
  const m = monsters.get(id);
  return `${m?.name || "(no name)"} · level ${m?.level ?? "?"} · ${id}`;
};
const round = (v: number): number => Math.round(v * 100) / 100;
const sx = (x: number): number => (x - view.x) * view.scale + canvas.clientWidth / 2;
const sy = (y: number): number => (view.y - y) * view.scale + canvas.clientHeight / 2;
const at = (e: MouseEvent): { x: number; y: number } => ({
  x: (e.offsetX - canvas.clientWidth / 2) / view.scale + view.x,
  y: view.y - (e.offsetY - canvas.clientHeight / 2) / view.scale,
});
const onMap = ({ x, y }: { x: number; y: number }): boolean => {
  const [x0, y0, x1, y1] = open!.info.rect;
  return x >= Math.max(0, x0) && y >= Math.max(0, y0) && x <= x1 && y <= y1;
};

function draw(): void {
  const ratio = devicePixelRatio;
  canvas.width = canvas.clientWidth * ratio;
  canvas.height = canvas.clientHeight * ratio;
  if (!open) return;
  g.scale(ratio, ratio);
  const { info, picture, terrain } = open;
  const [x0, y0, x1, y1] = info.rect;
  if (picture.complete && picture.naturalWidth) g.drawImage(picture, sx(x0), sy(y1), (x1 - x0) * view.scale, (y1 - y0) * view.scale);
  g.strokeStyle = "#7f93ad";
  g.strokeRect(sx(x0), sy(y1), (x1 - x0) * view.scale, (y1 - y0) * view.scale);
  g.fillStyle = "#6fd3ff";
  for (const [x, y] of info.npcs) g.fillRect(sx(x) - 2, sy(y) - 2, 4, 4);
  g.fillStyle = "#c58bff";
  for (const [a, b, c, d] of info.gates) g.fillRect(sx(a), sy(d + 1), Math.max(4, (c - a + 1) * view.scale), Math.max(4, (d - b + 1) * view.scale));
  g.font = "12px system-ui, sans-serif";
  g.textAlign = "center";
  flags().forEach((f, i) => {
    const [px, py] = [sx(f.x), sy(f.y)];
    const off = terrain && !terrain.walkable(f.x * CELL, f.y * CELL);
    const colour = i === selected ? "#fff" : off ? "#ff4136" : `hsl(${(f.monster * 47) % 360} 90% 65%)`;
    g.beginPath();
    g.arc(px, py, f.radius * view.scale, 0, 2 * Math.PI);
    g.globalAlpha = 0.18;
    g.fillStyle = colour;
    g.fill();
    g.globalAlpha = 1;
    g.strokeStyle = colour;
    g.stroke();
    g.beginPath();
    g.moveTo(px, py);
    g.lineTo(px, py - 14);
    g.lineTo(px + 10, py - 10);
    g.lineTo(px, py - 6);
    g.fill();
    g.stroke();
    if (i !== selected && view.scale < NAMES_FROM_SCALE) return;
    const name = monsters.get(f.monster)?.name || String(f.monster);
    g.strokeStyle = "#000";
    g.lineWidth = 3;
    g.strokeText(name, px, py + 14);
    g.lineWidth = 1;
    g.fillText(name, px, py + 14);
  });
}

function show(): void {
  const flag = flags()[selected];
  const history = open?.history;
  $<HTMLFieldSetElement>("flag").disabled = !flag;
  $("name").textContent = flag ? nameOf(flag.monster) : "No flag selected";
  for (const key of ["x", "y", "radius"] as const) fields[key].value = flag ? String(flag[key]) : "";
  $("count").textContent = flag ? (flag.radius ? `${monstersAt(flag.radius)} monsters inside the circle` : "1 monster that stands still") : "";
  $<HTMLButtonElement>("undo").disabled = !history?.canUndo;
  $<HTMLButtonElement>("redo").disabled = !history?.canRedo;
  $<HTMLButtonElement>("save").disabled = saving || !history?.dirty;
  $<HTMLButtonElement>("original").disabled = !open;
  document.title = `${history?.dirty ? "* " : ""}LaxeLore spawn editor`;
  draw();
}

function edit(next: readonly Flag[], select = selected): void {
  open!.history.edit(next);
  selected = select;
  show();
}

function step(which: "undo" | "redo"): void {
  if (!open || dragged) return;
  const { length } = open.history.now;
  open.history[which]();
  // Its number means another flag once one was added or removed.
  if (open.history.now.length !== length) selected = -1;
  show();
}

function remove(): void {
  if (open?.history.now[selected] && !dragged) edit(open.history.now.toSpliced(selected, 1), -1);
}

async function save(): Promise<void> {
  // A number that is still being typed counts.
  (document.activeElement as HTMLElement | null)?.blur();
  if (!open || saving || !open.history.dirty) return;
  const { id, history } = open;
  const sent = history.now;
  saving = true;
  show();
  try {
    const { restartNeeded } = await api<{ restartNeeded: boolean }>(`maps/${id}`, toSpawns(sent));
    history.markSaved(sent);
    $("restart").hidden = !restartNeeded;
    say("Saved to custom-spawns.json.");
  } catch (error) {
    say(`Not saved. ${(error as Error).message}`, true);
  }
  saving = false;
  show();
}

async function loadGround(id: number): Promise<GridTerrain | undefined> {
  try {
    const manifest = (await (await fetch("/assets/maps2/manifest.merged.json")).json()) as { terrain: Record<string, string> };
    return await parseTerrain(new Uint8Array(await (await fetch(`/assets/${manifest.terrain[id]}`)).arrayBuffer()));
  } catch (error) {
    console.warn("no ground: places off it are not marked", error);
    return undefined;
  }
}

async function openMap(id: number): Promise<void> {
  try {
    const info = await api<MapInfo>(`maps/${id}`);
    // Another one was chosen meanwhile.
    if (Number(mapList.value) !== id) return;
    const picture = new Image();
    picture.onload = draw;
    picture.src = `/data/world/maps/${id}.webp`;
    const mine: Open = (open = { id, info, history: new History(toFlags(info.spawns)), picture, terrain: undefined });
    selected = -1;
    dragged = undefined;
    const [x0, y0, x1, y1] = info.rect;
    Object.assign(view, { x: (x0 + x1) / 2, y: (y0 + y1) / 2, scale: Math.min(canvas.clientWidth / (x1 - x0), canvas.clientHeight / (y1 - y0)) });
    $("restart").hidden = !info.restartNeeded;
    say(`${mine.history.now.length} flags.`);
    show();
    mine.terrain = await loadGround(info.ground);
    draw();
  } catch (error) {
    say((error as Error).message, true);
    // Still the map that is on the screen.
    mapList.value = open ? String(open.id) : "";
  }
}

function listMonsters(): void {
  const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
  const was = monsterList.value;
  const found = [...monsters.keys()].map((id) => [id, nameOf(id)] as const).filter(([, name]) => words.every((w) => name.toLowerCase().includes(w)));
  monsterList.replaceChildren(...found.map(([id, name]) => new Option(name, String(id))));
  monsterList.value = was;
  if (monsterList.selectedIndex < 0) monsterList.selectedIndex = 0;
}

$("open").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (open?.history.dirty && !confirm("Drop the changes that are not saved?")) return;
  try {
    const world = await api<{ maps: { id: number; name: string }[]; monsters: Monster[] }>("world");
    sessionStorage.setItem(TOKEN_KEY, token.value);
    monsters = new Map(world.monsters.map((m) => [m.id, m]));
    mapList.replaceChildren(...world.maps.map((m) => new Option(`${m.name} · ${m.id}`, String(m.id))));
    mapList.disabled = false;
    // Mioden, where everybody starts.
    mapList.value = String(open?.id ?? 40006);
    listMonsters();
    await openMap(Number(mapList.value));
  } catch (error) {
    say((error as Error).message, true);
  }
});

mapList.addEventListener("change", () => {
  if (open?.history.dirty && !confirm("Drop the changes that are not saved?")) mapList.value = String(open.id);
  else void openMap(Number(mapList.value));
});
search.addEventListener("input", listMonsters);
$("undo").addEventListener("click", () => step("undo"));
$("redo").addEventListener("click", () => step("redo"));
$("save").addEventListener("click", () => void save());
$("remove").addEventListener("click", remove);
$("original").addEventListener("click", () => edit(toFlags(open!.info.base), -1));

for (const key of ["x", "y", "radius"] as const) {
  fields[key].addEventListener("change", () => {
    const flag = open?.history.now[selected];
    const value = fields[key].valueAsNumber;
    const next = flag && { ...flag, [key]: value };
    if (next && fields[key].validity.valid && Number.isFinite(value) && onMap(next)) edit(open!.history.now.with(selected, next));
    // Back to what it was.
    else show();
  });
}

canvas.addEventListener("pointerdown", (e) => {
  if (!open || e.button !== 0) return;
  // A number still being typed belongs to the flag that was selected until now.
  (document.activeElement as HTMLElement | null)?.blur();
  const found = flags()
    .map((f, i) => ({ i, d: Math.hypot(sx(f.x) - e.offsetX, sy(f.y) - e.offsetY) }))
    .filter(({ d }) => d <= HIT_PX)
    .sort((a, b) => a.d - b.d)[0];
  selected = found?.i ?? -1;
  const flag = open.history.now[selected];
  const start = at(e);
  let moved = false;
  canvas.setPointerCapture(e.pointerId);
  const move = (m: PointerEvent): void => {
    if (!moved && Math.hypot(m.offsetX - e.offsetX, m.offsetY - e.offsetY) < 3) return;
    moved = true;
    const p = at(m);
    if (flag) {
      const next = { ...flag, x: round(flag.x + p.x - start.x), y: round(flag.y + p.y - start.y) };
      if (onMap(next)) dragged = next;
    } else {
      view.x += start.x - p.x;
      view.y += start.y - p.y;
    }
    show();
  };
  const stop = (up: PointerEvent): void => {
    for (const [type, fn] of [["pointermove", move], ["pointerup", stop], ["pointercancel", stop]] as const) canvas.removeEventListener(type, fn);
    const to = dragged;
    dragged = undefined;
    if (to && up.type === "pointerup") edit(open!.history.now.with(selected, to));
    else show();
  };
  for (const [type, fn] of [["pointermove", move], ["pointerup", stop], ["pointercancel", stop]] as const) canvas.addEventListener(type, fn);
  show();
});

canvas.addEventListener("dblclick", (e) => {
  const place = { x: Math.floor(at(e).x) + 0.5, y: Math.floor(at(e).y) + 0.5 };
  if (!open || selected >= 0 || !monsterList.value || !onMap(place)) return;
  const { now } = open.history;
  edit([...now, { monster: Number(monsterList.value), ...place, radius: NEW_RADIUS }], now.length);
});

canvas.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    if (!open || dragged) return;
    const before = at(e);
    view.scale = Math.min(40, Math.max(0.2, view.scale * Math.exp(-e.deltaY / 500)));
    const after = at(e);
    view.x += before.x - after.x;
    view.y += before.y - after.y;
    draw();
  },
  { passive: false },
);

addEventListener("keydown", (e) => {
  const key = e.key.toLowerCase();
  const typing = e.target instanceof HTMLInputElement;
  if ((e.ctrlKey || e.metaKey) && key === "s") {
    e.preventDefault();
    void save();
  } else if ((e.ctrlKey || e.metaKey) && (key === "z" || key === "y") && !typing) {
    e.preventDefault();
    step(key === "y" || e.shiftKey ? "redo" : "undo");
  } else if (key === "delete" && !typing) remove();
});
addEventListener("beforeunload", (e) => {
  if (open?.history.dirty) e.preventDefault();
});
new ResizeObserver(draw).observe(canvas);

token.value = sessionStorage.getItem(TOKEN_KEY) ?? "";
if (token.value) $<HTMLFormElement>("open").requestSubmit();
