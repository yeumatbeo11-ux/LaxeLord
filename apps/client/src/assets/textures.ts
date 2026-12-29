import { ClampToEdgeWrapping, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace, Texture } from "three";
import type { Fetcher } from "./fetcher.js";
import { SharedCache, type Shared } from "./shared-cache.js";

export interface Picture {
  image: ImageBitmap;
  width: number;
  height: number;
  close(): void;
}

export type DecodePicture = (bytes: ArrayBuffer, fit?: number) => Promise<Picture>;

const BITMAP_OPTIONS: ImageBitmapOptions = { premultiplyAlpha: "none", colorSpaceConversion: "none" };

async function decodeBitmap(bytes: ArrayBuffer, fit = 1): Promise<ImageBitmap> {
  const full = await createImageBitmap(new Blob([bytes], { type: "image/webp" }), BITMAP_OPTIONS);
  if (fit >= 1 || Math.max(full.width, full.height) < 1024) return full;
  const scaled = (side: number) => Math.max(4, Math.round((side * fit) / 4) * 4);
  try {
    return await createImageBitmap(full, { ...BITMAP_OPTIONS, resizeWidth: scaled(full.width), resizeHeight: scaled(full.height), resizeQuality: "high" });
  } finally {
    full.close();
  }
}

interface Pending {
  bytes: ArrayBuffer;
  fit: number;
  done: (image: ImageBitmap | Promise<ImageBitmap>) => void;
}

let worker: Worker | null | undefined;
let lastId = 0;
const pending = new Map<number, Pending>();

const decodeHere = ({ bytes, fit, done }: Pending): void => {
  done(decodeBitmap(bytes, fit));
};

function startWorker(): Worker | null {
  try {
    const created = new Worker(new URL("./decode-worker.ts", import.meta.url), { type: "module" });
    created.onmessage = ({ data: { id, image } }: MessageEvent<{ id: number; image?: ImageBitmap }>) => {
      const request = pending.get(id);
      pending.delete(id);
      if (request) {
        if (image) request.done(image);
        else decodeHere(request);
      } else image?.close();
    };
    created.onerror = (event) => {
      event.preventDefault();
      worker = null;
      created.terminate();
      const waiting = [...pending.values()];
      pending.clear();
      waiting.forEach(decodeHere);
    };
    return created;
  } catch {
    return null;
  }
}

function decodeInWorker(bytes: ArrayBuffer, fit: number): Promise<ImageBitmap> {
  worker ??= worker === undefined && typeof Worker < "u" ? startWorker() : null;
  const current = worker;
  return current
    ? new Promise((resolve) => {
        const id = ++lastId;
        pending.set(id, { bytes, fit, done: resolve });
        current.postMessage({ id, bytes, fit });
      })
    : decodeBitmap(bytes, fit);
}

export const decodePicture = async (bytes: ArrayBuffer, fit = 1): Promise<Picture> => {
  const image = await (fit < 1 ? decodeInWorker(bytes, fit) : decodeBitmap(bytes));
  return { image, width: image.width, height: image.height, close: () => image.close() };
};

const clones = new WeakMap<Texture, Set<Texture>>();

const setVersion = (texture: Texture, version: number): void => {
  (texture as { version: number }).version = version;
};

export function cloneTexture(texture: Texture): Texture {
  const copy = texture.clone();
  const set = clones.get(texture) ?? new Set<Texture>();
  clones.set(texture, set.add(copy));
  setVersion(copy, 1);
  copy.onUpdate = texture.onUpdate;
  copy.addEventListener("dispose", () => clones.get(texture)?.delete(copy));
  return copy;
}

export interface TextureEntry {
  texture: Texture;
  picture: Picture | null;
  bytes: number;
  url: string;
  fit: number;
  freed: boolean;
}

interface Decoded {
  picture: Picture;
  fit: number;
  bytes: number;
}

export interface TextureRequest {
  url: string;
  repeatU: boolean;
  repeatV: boolean;
  linear: boolean;
}

export class TextureCache {
  fetcher: Fetcher;
  decode: DecodePicture;
  limit: number;
  makeRoom: () => void;
  cache: SharedCache<string, TextureEntry>;
  fit = 1;
  address: (url: string) => string = (url) => url;
  total = 0;

  constructor(fetcher: Fetcher, decode: DecodePicture, anisotropy: number, keepMs: number, limit = Infinity, makeRoom: () => void = () => {}) {
    this.fetcher = fetcher;
    this.decode = decode;
    this.limit = limit;
    this.makeRoom = makeRoom;
    this.cache = new SharedCache<string, TextureEntry>(
      async (key) => {
        const request = JSON.parse(key) as TextureRequest;
        let { address } = this;
        let decoded = await this.withinLimit(request.url);
        while (address !== this.address) {
          this.total -= decoded.bytes;
          decoded.picture.close?.();
          ({ address } = this);
          decoded = await this.withinLimit(request.url);
        }
        const { picture, fit, bytes } = decoded;
        const texture = new Texture(picture.image);
        texture.name = request.url.slice(request.url.lastIndexOf("/") + 1);
        texture.flipY = false;
        texture.colorSpace = request.linear ? "" : SRGBColorSpace;
        texture.wrapS = request.repeatU ? RepeatWrapping : ClampToEdgeWrapping;
        texture.wrapT = request.repeatV ? RepeatWrapping : ClampToEdgeWrapping;
        texture.magFilter = LinearFilter;
        texture.minFilter = LinearMipmapLinearFilter;
        texture.anisotropy = anisotropy;
        const entry: TextureEntry = { texture, picture, bytes, url: request.url, fit, freed: false };
        texture.onUpdate = () => {
          entry.picture?.close?.();
          entry.picture = null;
        };
        texture.needsUpdate = true;
        return entry;
      },
      (entry) => {
        entry.freed = true;
        this.total -= entry.bytes;
        entry.texture.dispose();
        entry.picture?.close?.();
        entry.picture = null;
      },
      keepMs,
    );
  }

  acquire(request: TextureRequest): Shared<TextureEntry> {
    const { url, repeatU, repeatV, linear } = request;
    return this.cache.acquire(JSON.stringify({ url, repeatU, repeatV, linear }));
  }

  bytes(): number {
    return this.total;
  }

  async restore(): Promise<void> {
    const lost = [...this.cache.values()].filter((entry) => !entry.picture);
    for (const { texture } of lost) for (const each of [texture, ...(clones.get(texture) ?? [])]) setVersion(each, 0);
    await Promise.all(
      lost.map(async (entry) => {
        const picture = await this.decode(await this.fetcher.bytes(this.address(entry.url)), entry.fit);
        if (entry.freed || entry.picture) picture.close?.();
        else {
          entry.picture = picture;
          entry.texture.source.data = picture.image;
          for (const each of [entry.texture, ...(clones.get(entry.texture) ?? [])]) each.needsUpdate = true;
        }
      }),
    );
  }

  async change(address: (url: string) => string, limit: number, fit: number): Promise<void> {
    this.address = address;
    this.limit = limit;
    this.fit = fit;
    const queue = [...this.cache.values()].values();
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        for (const entry of queue) {
          if (entry.freed || address !== this.address) continue;
          this.total -= entry.bytes;
          entry.bytes = 0;
          const { picture, fit: got, bytes } = await this.withinLimit(entry.url);
          if (entry.freed || address !== this.address) {
            this.total -= bytes;
            picture.close?.();
          } else {
            this.replace(entry, picture);
            entry.bytes = bytes;
            entry.fit = got;
          }
        }
      }),
    );
  }

  private replace(entry: TextureEntry, picture: Picture): void {
    const all = [entry.texture, ...(clones.get(entry.texture) ?? [])];
    for (const each of all) each.dispose();
    clones.set(entry.texture, new Set(all.slice(1)));
    entry.picture?.close?.();
    entry.picture = picture;
    entry.texture.source.data = picture.image;
    for (const each of all) each.needsUpdate = true;
  }

  private async withinLimit(url: string): Promise<Decoded> {
    const raw = await this.fetcher.bytes(this.address(url));
    let { fit } = this;
    let picture = await this.decode(raw, fit);
    let bytes = gpuBytes(picture);
    if (this.total + bytes > this.limit) {
      this.makeRoom();
      if (this.total + bytes > this.limit && Math.max(picture.width, picture.height) >= 1024) {
        picture.close?.();
        picture = await this.decode(raw, (fit *= 0.5));
        bytes = gpuBytes(picture);
      }
    }
    this.total += bytes;
    return { picture, fit, bytes };
  }
}

const gpuBytes = (picture: { width: number; height: number }): number => Math.round((picture.width * picture.height * 4 * 4) / 3);
