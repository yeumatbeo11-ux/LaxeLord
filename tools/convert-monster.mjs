// Turns one source GLB into a monster the game client can load. Usage: tools/README.md
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Format, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTTextureWebP } from "@gltf-transform/extensions";
import { dedup, meshopt, prune, weld } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import sharp from "sharp";
import { topOfPose } from "./pose.mjs";

const TEXTURE_MAX = 512;
const STILL_TOLERANCE = 1e-4;
/** Sequence numbers the client plays: MONSTER_SEQ in apps/client/src/game/sim/anim.ts. */
const SEQUENCES = {
  1: { name: "idle", loop: true, from: "Idle1", needed: true },
  2: { name: "idle2", loop: true, from: "Idle2" },
  // No clip of its own by default: the client plays 8 when there is none (FALLBACK in engine/render/animator.ts).
  6: { name: "walk", loop: true },
  8: { name: "run", loop: true, from: "Run", needed: true },
  10: { name: "hit", loop: false },
  11: { name: "hit_critical", loop: false },
  13: { name: "attack", loop: false, from: "Attack1", needed: true },
  16: { name: "death", loop: false, from: "Death", needed: true },
};

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

/** Bones that hold still for a whole clip get that pose as their rest pose, and the clip needs no key frames for them. */
function dropStillChannels(doc) {
  const animations = doc.getRoot().listAnimations();
  const byTarget = new Map();
  for (const animation of animations) {
    for (const channel of animation.listChannels()) {
      const node = channel.getTargetNode();
      const path = channel.getTargetPath();
      if (!node || path === "weights") continue;
      const output = channel.getSampler().getOutput();
      const first = output.getElement(0, []);
      const isStill = (value) => value.every((v, i) => Math.abs(v - first[i]) <= STILL_TOLERANCE);
      let still = channel.getSampler().getInterpolation() !== "CUBICSPLINE";
      for (let i = 1; still && i < output.getCount(); i++) still = isStill(output.getElement(i, []));
      const targets = byTarget.get(node) ?? byTarget.set(node, new Map()).get(node);
      if (!targets.has(path)) targets.set(path, []);
      targets.get(path).push({ animation, channel, isStill: still ? isStill : null, first });
    }
  }
  const endOf = (channel) => channel.getSampler().getInput().getMax([])[0];
  for (const [node, targets] of byTarget) {
    for (const [path, uses] of targets) {
      const still = uses.filter((use) => use.isStill);
      const key = `${path[0].toUpperCase()}${path.slice(1)}`;
      // A clip without this channel already relies on the rest pose, so then it must stay as it is.
      if (still.length && uses.length === animations.length) {
        const sameAs = (use) => still.filter((other) => use.isStill(other.first)).length;
        node[`set${key}`](still.reduce((best, use) => (sameAs(use) > sameAs(best) ? use : best)).first);
      }
      for (const { animation, channel, isStill } of still) {
        // The last key frame of a clip is its length for the client.
        const keepsLength = animation.listChannels().some((other) => other !== channel && endOf(other) >= endOf(channel));
        if (!isStill(node[`get${key}`]()) || !keepsLength) continue;
        channel.getSampler().dispose();
        channel.dispose();
      }
    }
  }
}

/** Leaves out what is only the glTF default or notes from the source file; the client downloads the JSON uncompressed. */
function trimJson(json) {
  for (const accessor of json.accessors) {
    if (!accessor.normalized) delete accessor.normalized;
    if (!accessor.byteOffset) delete accessor.byteOffset;
  }
  for (const { samplers } of json.animations) for (const s of samplers) if (s.interpolation === "LINEAR") delete s.interpolation;
  for (const node of json.nodes) {
    delete node.extras;
    for (const key of ["translation", "rotation", "scale"]) if (node[key]) node[key] = node[key].map((v) => Number(v.toPrecision(7)));
  }
}

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    model: { type: "string" },
    height: { type: "string" },
    lower: { type: "string", default: "0" },
    clips: { type: "string", default: "" },
    hide: { type: "string", default: "" },
    hit: { type: "string", default: "400" },
    turn: { type: "string", default: "0" },
    gamedata: { type: "string", default: fileURLToPath(new URL("../gamedata", import.meta.url)) },
  },
});
const [source] = positionals;
const [modelId, height, lower, hitMs, turn] = [args.model, args.height, args.lower, args.hit, args.turn].map(Number);
if (!source || !Number.isInteger(modelId) || modelId <= 0 || !(height > 0) || !(lower >= 0) || !(hitMs >= 0) || !Number.isFinite(turn)) {
  fail("usage: node tools/convert-monster.mjs <source.glb> --model <id> --height <cells> [--lower <cells>] [--clips 8=Run@1.5,10=Hurt] [--hide <material>,...] [--hit <ms>] [--turn <degrees>] [--gamedata <dir>]");
}

/** Sequence -> { from: clip name in the source, seconds: new length or undefined }. */
const wanted = new Map(Object.entries(SEQUENCES).flatMap(([seq, s]) => (s.from ? [[Number(seq), { from: s.from }]] : [])));
for (const part of args.clips.split(",").filter(Boolean)) {
  const [, seq, from, seconds] = /^(\d+)=([^@]*)(?:@([\d.]+))?$/.exec(part.trim()) ?? [];
  if (!SEQUENCES[seq] || (seconds !== undefined && !(Number(seconds) > 0))) {
    fail(`--clips: "${part}" is not <sequence>=<clip>[@seconds] with a sequence of ${Object.keys(SEQUENCES).join(", ")}`);
  }
  if (from) wanted.set(Number(seq), { from, seconds: seconds && Number(seconds) });
  else wanted.delete(Number(seq));
}

const assets = join(args.gamedata, "assets");
const manifestFile = join(assets, "maps2", "manifest.merged.json");
if (!existsSync(manifestFile)) fail(`no ${manifestFile} (set --gamedata)`);
const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
const previous = manifest.actor.monster[modelId];
// Only entries written by this tool have convertedFrom; the original game's models must never be replaced.
if (previous && !previous.convertedFrom) fail(`model ${modelId} belongs to the original game data, choose another id`);

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ "meshopt.decoder": MeshoptDecoder, "meshopt.encoder": MeshoptEncoder });
const doc = await io.read(source);
const root = doc.getRoot();
const id = `mon_${modelId}`;

const found = new Map(root.listAnimations().map((a) => [a.getName(), a]));
const clips = [];
for (const [seq, { from, seconds }] of [...wanted].sort(([a], [b]) => a - b)) {
  const clip = found.get(from);
  const { name, loop, needed } = SEQUENCES[seq];
  if (!clip) {
    const message = `no clip "${from}" for ${seq} (${name}); the file has ${[...found.keys()].join(", ")}`;
    if (needed) fail(message);
    console.warn(`skipped: ${message}`);
    continue;
  }
  const length = Math.max(...clip.listSamplers().map((s) => s.getInput().getMax([])[0]));
  const rate = (seconds ?? length) / length;
  const copy = doc.createAnimation(String(seq));
  const times = new Map();
  for (const channel of clip.listChannels()) {
    const sampler = channel.getSampler();
    const input = sampler.getInput();
    if (!times.has(input)) times.set(input, rate === 1 ? input : input.clone().setArray(Float32Array.from(input.getArray(), (t) => t * rate)));
    const own = sampler.clone().setInput(times.get(input));
    copy.addSampler(own).addChannel(channel.clone().setSampler(own));
  }
  const duration = Number((length * rate).toFixed(4));
  clips.push({ name, src: from, duration, loop, sequence: seq, attackTimesMs: seq === 13 ? [hitMs] : [] });
}
// Disposing only the clip would leave its samplers, and they keep the unused key frames in the file.
for (const clip of found.values()) for (const part of [...clip.listChannels(), ...clip.listSamplers(), clip]) part.dispose();
for (const seq of [10, 11]) if (!wanted.has(seq)) console.log(`no clip for ${seq} (${SEQUENCES[seq].name}): the monster will not flinch`);

// Parts the source shows only for a moment, such as the blur of a blow.
for (const name of args.hide.split(",").filter(Boolean)) {
  const parts = root.listMeshes().flatMap((mesh) => mesh.listPrimitives()).filter((part) => part.getMaterial()?.getName() === name);
  if (!parts.length) fail(`--hide: no part has the material "${name}"; the file has ${root.listMaterials().map((m) => m.getName()).join(", ")}`);
  for (const part of parts) part.dispose();
}

// Textures go to files of their own: the client loads them by address and ignores pictures inside the GLB.
const pictures = [];
const pictureOf = new Map();
for (const material of root.listMaterials()) {
  const picture = material.getBaseColorTexture();
  if (picture && !pictureOf.has(picture)) {
    const name = pictures.length ? `${id}_${pictures.length}` : id;
    const webp = await sharp(picture.getImage()).resize(TEXTURE_MAX, TEXTURE_MAX, { fit: "inside", withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
    pictures.push({ name, webp });
    pictureOf.set(picture, doc.createTexture(name).setImage(webp).setMimeType("image/webp").setURI(`../tex/sd/${name}.webp`));
  }
  material
    .setBaseColorTexture(pictureOf.get(picture) ?? null)
    .setMetallicRoughnessTexture(null)
    .setNormalTexture(null)
    .setOcclusionTexture(null)
    .setEmissiveTexture(null)
    .setMetallicFactor(0)
    .setDoubleSided(true);
}
// Among them KHR_materials_unlit: the client lights every monster itself.
for (const extension of root.listExtensionsUsed()) extension.dispose();
doc.createExtension(EXTTextureWebP).setRequired(true);

const scene = root.getDefaultScene() ?? root.listScenes()[0];
const scale = (height + lower) / topOfPose(scene, root.listAnimations().find((a) => a.getName() === "1"));
if (!(scale > 0 && Number.isFinite(scale))) fail("the idle clip has nothing above the ground to measure");
const wrapper = doc.createNode(id).setTranslation([0, -lower, 0]).setScale([scale, scale, scale]).setRotation([0, Math.sin((turn * Math.PI) / 360), 0, Math.cos((turn * Math.PI) / 360)]);
for (const node of scene.listChildren()) wrapper.addChild(node);
scene.addChild(wrapper);

// No resample(): bones then stop sharing one list of key times per clip, and the file grows (Cho'Gath: 125 -> 143 KB).
await doc.transform(dropStillChannels, dedup(), weld(), prune(), meshopt({ encoder: MeshoptEncoder, level: "high" }));
for (const { sequence, duration } of clips) {
  const animation = root.listAnimations().find((a) => a.getName() === String(sequence));
  const end = Math.max(...animation.listSamplers().map((s) => s.getInput().getMax([])[0]));
  if (Math.abs(end - duration) > 0.001) fail(`clip ${sequence} would end at ${end} s instead of ${duration} s`);
}

const { json, resources } = await io.writeJSON(doc, { format: Format.GLTF, basename: id });
trimJson(json);
const binUri = json.buffers[0].uri;
delete json.buffers[0].uri;
const pad = (bytes, fill) => Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4, fill)]);
const chunk = (type, bytes) => {
  const head = Buffer.alloc(8);
  head.writeUInt32LE(bytes.length, 0);
  head.write(type, 4, "latin1");
  return [head, bytes];
};
const body = Buffer.concat([...chunk("JSON", pad(Buffer.from(JSON.stringify(json)), 0x20)), ...chunk("BIN\0", pad(Buffer.from(resources[binUri]), 0))]);
const head = Buffer.alloc(12);
head.write("glTF", 0, "latin1");
head.writeUInt32LE(2, 4);
head.writeUInt32LE(12 + body.length, 8);

const write = (file, data) => {
  mkdirSync(join(file, ".."), { recursive: true });
  // Renamed into place, so an interrupted run never leaves half a file.
  writeFileSync(`${file}.new`, data);
  renameSync(`${file}.new`, file);
};
const file = `maps2/actors/${id}.glb`;
write(join(assets, file), Buffer.concat([head, body]));
for (const { name, webp } of pictures) for (const variant of ["sd", "hd"]) write(join(assets, "maps2", "tex", variant, `${name}.webp`), webp);
manifest.actor.monster[modelId] = { file, name: basename(source, ".glb"), height, clips, convertedFrom: basename(source) };
write(manifestFile, JSON.stringify(manifest));

const kb = (n) => `${Math.round(n / 1024)} KB`;
const textures = pictures.reduce((n, p) => n + p.webp.length, 0);
console.log(`${previous ? "updated" : "added"} actor.monster.${modelId}, scale ${scale.toFixed(3)}, ${height} cells high`);
for (const c of clips) console.log(`  ${String(c.sequence).padStart(2)} ${c.name.padEnd(12)} ${c.src} ${c.duration} s`);
console.log(`${kb(statSync(source).size)} -> ${kb(12 + body.length)} model + ${kb(textures)} texture`);
