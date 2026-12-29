import type { Frame } from "./framing.js";
import { TextCodec, defaultCodec } from "./text-codec.js";

const ADDR = 4;

export const UTF8_BOM = Uint8Array.of(0xef, 0xbb, 0xbf);

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export class Reader {
  readonly frame: Frame;
  readonly encoding: TextCodec;
  private readonly view: DataView;

  constructor(frame: Frame, encoding: TextCodec = defaultCodec) {
    this.frame = frame;
    this.encoding = encoding;
    this.view = new DataView(frame.body.buffer, frame.body.byteOffset, frame.body.byteLength);
  }

  get size(): number {
    return this.frame.body.length + ADDR;
  }

  u8(a: number): number {
    return this.view.getUint8(a - ADDR);
  }
  u16(a: number): number {
    return this.view.getUint16(a - ADDR, true);
  }
  i16(a: number): number {
    return this.view.getInt16(a - ADDR, true);
  }
  u32(a: number): number {
    return this.view.getUint32(a - ADDR, true);
  }
  i32(a: number): number {
    return this.view.getInt32(a - ADDR, true);
  }
  i64(a: number): number {
    return Number(this.view.getBigInt64(a - ADDR, true));
  }
  f32(a: number): number {
    return this.view.getFloat32(a - ADDR, true);
  }

  bytes(a: number, len: number): Uint8Array {
    const n = a - ADDR;
    if (n < 0 || n + len > this.frame.body.length) {
      throw new RangeError(`bytes at 0x${a.toString(16)} (+${len}) outside the message`);
    }
    return this.frame.body.subarray(n, n + len);
  }

  text(a: number, len: number): string {
    const raw = this.bytes(a, len);
    const nul = raw.indexOf(0);
    return this.encoding.decode(nul < 0 ? raw : raw.subarray(0, nul));
  }

  freeText(a: number, len: number, n: number): string {
    if (UTF8_BOM.some((b, k) => this.frame.body[a - ADDR + k] !== b)) return this.text(a, len);
    const raw = this.bytes(a + UTF8_BOM.length, n - UTF8_BOM.length);
    const nul = raw.indexOf(0);
    return new TextDecoder().decode(nul < 0 ? raw : raw.subarray(0, nul));
  }

  position(a: number): Vec3 {
    return { x: this.f32(a), y: this.f32(a + 4), z: this.f32(a + 8) };
  }

  list<T>(a: number, count: number, stride: number, fn: (addr: number) => T): T[] {
    return Array.from({ length: count }, (_, i) => fn(a + i * stride));
  }
}
