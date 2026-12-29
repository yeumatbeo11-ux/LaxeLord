import type { Frame } from "@laxelore/protocol/framing.js";
import type { Item } from "./card/types.js";

export const ITEM_LINKS_MESSAGE = 48150;
const SPEAKER_AT = 4;
const JSON_AT = 12;
export const MAX_LINKS = 8;

export const validUint = (value: unknown, most = 4294967295): number | null =>
  typeof value == "number" && Number.isInteger(value) && value >= 0 && value <= most ? value : null;

export interface LinkedItem extends Item {
  kind: boolean;
}

export type ItemLinksMessage =
  | { t: "links"; most: number }
  | { t: "linkNo" }
  | { t: "items"; speaker: number; at: [number, number][]; items: LinkedItem[] };

export function parseLinkSpans(value: unknown): [number, number][] | null {
  if (!Array.isArray(value) || value.length > MAX_LINKS) return null;
  const spans = value.map((span: unknown) =>
    Array.isArray(span) && span.length === 2 && validUint(span[0], 5000) !== null && (validUint(span[1], 200) ?? 0) > 2
      ? ([span[0], span[1]] as [number, number])
      : null,
  );
  return spans.includes(null) ? null : (spans as [number, number][]);
}

export function parseLinkedItem(value: unknown): LinkedItem | null {
  if (typeof value != "object" || !value) return null;
  const raw = value as Record<string, unknown>;
  const id = validUint(raw.id);
  const count = validUint(raw.n);
  const durability = validUint(raw.dur);
  const intensify = validUint(raw.plus, 99);
  const quality = validUint(raw.q, 9);
  const options = raw.opt ?? [];
  const text = raw.by ?? "";
  return !id ||
    count === null ||
    durability === null ||
    intensify === null ||
    quality === null ||
    typeof text != "string" ||
    !Array.isArray(options) ||
    options.length > MAX_LINKS ||
    options.some((option) => validUint(option) === null)
    ? null
    : { id, count, durability, intensify, quality, options: options as number[], text: text.slice(0, 40), kind: raw.type === true };
}

export function parseItemLinksMessage({ id, body }: Frame): ItemLinksMessage | null {
  if (id !== 48150 || body.byteLength <= JSON_AT) return null;
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder().decode(body.subarray(JSON_AT)));
  } catch {
    return null;
  }
  if (typeof data != "object" || !data) return null;
  const message = data as Record<string, unknown>;
  if (message.t === "links") {
    const most = validUint(message.most, MAX_LINKS);
    return most ? { t: "links", most } : null;
  }
  if (message.t === "no") return { t: "linkNo" };
  if (message.t !== "items" || !Array.isArray(message.items)) return null;
  const at = parseLinkSpans(message.at);
  const items = message.items.map(parseLinkedItem);
  return !at || at.length !== items.length || items.includes(null)
    ? null
    : {
        t: "items",
        speaker: new DataView(body.buffer, body.byteOffset).getUint32(SPEAKER_AT, true),
        at,
        items: items as LinkedItem[],
      };
}

export function encodeItemLinksMessage(payload: object): Frame {
  const json = new TextEncoder().encode(JSON.stringify(payload));
  const body = new Uint8Array(JSON_AT + json.length);
  new DataView(body.buffer).setUint32(0, body.byteLength + 4, true);
  body.set(json, JSON_AT);
  return { id: ITEM_LINKS_MESSAGE, body };
}
