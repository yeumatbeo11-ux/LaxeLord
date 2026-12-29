import { TextCodec, defaultCodec } from "./text-codec.js";
import type { Vec3 } from "./reader.js";

const ADDR = 4;

export class Writer {
  readonly size: number;
  readonly encoding: TextCodec;
  readonly body: Uint8Array;
  private readonly view: DataView;

  constructor(size: number, encoding: TextCodec = defaultCodec) {
    this.size = size;
    this.encoding = encoding;
    this.body = new Uint8Array(size - ADDR);
    this.view = new DataView(this.body.buffer);
  }

  header(id: number): this {
    return this.u32(4, this.size).u32(8, id);
  }

  u8(a: number, v: number): this {
    this.view.setUint8(a - ADDR, v);
    return this;
  }
  u16(a: number, v: number): this {
    this.view.setUint16(a - ADDR, v, true);
    return this;
  }
  u32(a: number, v: number): this {
    this.view.setUint32(a - ADDR, v, true);
    return this;
  }
  f32(a: number, v: number): this {
    this.view.setFloat32(a - ADDR, v, true);
    return this;
  }

  position(a: number, v: Vec3): this {
    return this.f32(a, v.x).f32(a + 4, v.y).f32(a + 8, v.z);
  }

  text(a: number, max: number, str: string): this {
    this.body.set(this.encoding.encodeUpTo(str, max - 1), a - ADDR);
    return this;
  }

  bytes(a: number, buf: Uint8Array): this {
    this.body.set(buf, a - ADDR);
    return this;
  }
}
