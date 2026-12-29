import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter, type Texture } from "three";
import type { Picture } from "../assets/textures.js";

export const ATLAS = { w: 896, h: 512 };
const EDGE = 4;

interface Tile {
  x: number;
  y: number;
  w: number;
  h: number;
  edgeX: number;
  edgeY: number;
}

const tile = (x: number, y: number, w: number, h: number, edgeX = EDGE, edgeY = EDGE): Tile => ({ x, y, w, h, edgeX, edgeY });

export const TILES: Record<string, Tile> = {
  body: tile(0, 0, 512, 256),
  head: tile(512, 0, 256, 256),
  gloves: tile(768, 0, 128, 256),
  cape: tile(0, 256, 128, 256),
  main: tile(128, 256, 128, 256),
  off: tile(256, 256, 128, 256),
  hair: tile(384, 256, 256, 256),
  boots: tile(640, 256, 128, 256),
  face: tile(768, 256, 128, 128),
  eye: tile(768, 384, 128, 64, 32, 16),
};

export const isTurned = (name: string, width: number, height: number): boolean => {
  const place = TILES[name]!;
  const ratio = (place.w - 2 * place.edgeX) / (place.h - 2 * place.edgeY);
  return width !== height && ratio !== 1 && width > height != ratio > 1;
};

export function atlasUv(name: string, turned: boolean, u: number, v: number, out: number[]): void {
  const place = TILES[name]!;
  const width = place.w - 2 * place.edgeX;
  const height = place.h - 2 * place.edgeY;
  const across = turned ? v : u;
  const down = turned ? u : v;
  const marginU = place.edgeX / width;
  const marginV = place.edgeY / height;
  out[0] = (place.x + place.edgeX + Math.min(1 + marginU, Math.max(-marginU, across)) * width) / ATLAS.w;
  out[1] = (place.y + place.edgeY + Math.min(1 + marginV, Math.max(-marginV, down)) * height) / ATLAS.h;
}

export interface PaintTile {
  tile: string;
  picture: Picture;
  tint: number;
}

export type PaintSheet = (tiles: PaintTile[], scale: number, anisotropy: number) => { texture: Texture; bytes: number };

export const paintSheet: PaintSheet = (tiles, scale, anisotropy) => {
  const canvas = document.createElement("canvas");
  canvas.width = ATLAS.w * scale;
  canvas.height = ATLAS.h * scale;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.imageSmoothingQuality = "high";
  for (const { tile: name, picture, tint } of tiles) {
    const place = TILES[name]!;
    const width = place.w - 2 * place.edgeX;
    const height = place.h - 2 * place.edgeY;
    const turned = isTurned(name, picture.width, picture.height);
    context.save();
    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.beginPath();
    context.rect(place.x, place.y, place.w, place.h);
    context.clip();
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const x = place.x + place.edgeX + i * width;
        const y = place.y + place.edgeY + j * height;
        if (turned) {
          context.setTransform(0, scale, scale, 0, x * scale, y * scale);
          context.drawImage(picture.image, 0, 0, height, width);
        } else {
          context.setTransform(scale, 0, 0, scale, x * scale, y * scale);
          context.drawImage(picture.image, 0, 0, width, height);
        }
      }
    }
    if (tint < 1) {
      context.setTransform(scale, 0, 0, scale, 0, 0);
      context.globalCompositeOperation = "source-atop";
      context.fillStyle = `rgba(0,0,0,${1 - tint})`;
      context.fillRect(place.x, place.y, place.w, place.h);
    }
    context.restore();
  }
  const texture = new CanvasTexture(canvas);
  texture.flipY = false;
  texture.colorSpace = "";
  texture.premultiplyAlpha = true;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.anisotropy = anisotropy;
  return { texture, bytes: Math.round((canvas.width * canvas.height * 4 * 4) / 3) };
};
