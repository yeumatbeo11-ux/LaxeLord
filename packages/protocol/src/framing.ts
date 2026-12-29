const HEADER = 3;
const MAX_FRAME = 60_000;

export class FramingError extends Error {
  override name = "FramingError";
}

export function checksum(bytes: Uint8Array): number {
  let x = 0;
  for (const b of bytes) x ^= b;
  return x;
}

export interface Frame {
  id: number;
  body: Uint8Array;
}

export function encodeFrame(id: number, body: Uint8Array = new Uint8Array()): Uint8Array {
  const inner = 4 + body.length;
  if (inner > MAX_FRAME) throw new FramingError(`message ${id} is too big (${inner} bytes)`);
  const frame = new Uint8Array(HEADER + inner);
  const view = new DataView(frame.buffer);
  view.setUint16(0, HEADER + inner, true);
  view.setUint32(HEADER, id, true);
  frame.set(body, 7);
  frame[2] = checksum(frame.subarray(HEADER));
  return frame;
}

export class FrameDecoder {
  private rest = new Uint8Array();
  checksumErrors = 0;

  get buffered(): number {
    return this.rest.length;
  }

  push(chunk: Uint8Array): Frame[] {
    let buf = chunk;
    if (this.rest.length > 0) {
      buf = new Uint8Array(this.rest.length + chunk.length);
      buf.set(this.rest);
      buf.set(chunk, this.rest.length);
    }

    const frames: Frame[] = [];
    let pos = 0;
    while (buf.length - pos >= HEADER) {
      const len = buf[pos]! | (buf[pos + 1]! << 8);
      if (len <= HEADER || len - HEADER > MAX_FRAME) {
        throw new FramingError(`impossible frame length ${len}`);
      }
      if (buf.length - pos < len) break;

      const inner = buf.subarray(pos + HEADER, pos + len);
      if (checksum(inner) !== buf[pos + 2]) this.checksumErrors++;

      const idLen = Math.min(4, inner.length);
      let id = 0;
      for (let i = idLen - 1; i >= 0; i--) id = id * 256 + inner[i]!;
      frames.push({ id, body: inner.subarray(idLen) });
      pos += len;
    }

    this.rest = buf.slice(pos);
    return frames;
  }
}
