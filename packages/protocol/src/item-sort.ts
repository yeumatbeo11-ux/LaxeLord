import type { Frame } from "./framing.js";

export const SORT_FRAME_ID = 48290;
export const SORT_JSON_OFFSET = 12;

export type SortReply = { t: "can" } | { t: "done" } | { t: "no"; why: string };

export function parseSortReply({ id, body }: Frame): SortReply | null {
  if (id !== 48290 || body.byteLength <= SORT_JSON_OFFSET) return null;
  try {
    const json = JSON.parse(new TextDecoder().decode(body.subarray(SORT_JSON_OFFSET))) as { t?: unknown; why?: unknown } | null;
    return json?.t === "can" || json?.t === "done"
      ? { t: json.t }
      : json?.t === "no"
        ? { t: "no", why: String(json.why) }
        : null;
  } catch {
    return null;
  }
}

export const sortFrame = (payload: object): Frame => {
  const json = new TextEncoder().encode(JSON.stringify(payload));
  const body = new Uint8Array(SORT_JSON_OFFSET + json.length);
  new DataView(body.buffer).setUint32(0, body.byteLength + 4, true);
  body.set(json, SORT_JSON_OFFSET);
  return { id: SORT_FRAME_ID, body };
};

export const sortReply = (reply: SortReply): Frame => sortFrame(reply);

export const sortHello = (): Frame => sortFrame({ op: "hello" });

export const sortRequest = (place: string): Frame => sortFrame({ op: "sort", place });
