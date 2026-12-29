export const NOTICE_ID = 48110;

export type NoticeKind = "ban" | "kick" | "mute" | "unmute" | "warning" | "rename";

const NOTICE_KINDS: NoticeKind[] = ["ban", "kick", "mute", "unmute", "warning", "rename"];

export interface Notice {
  t: NoticeKind;
  reason: string;
  until: Date | null;
  contact: string;
  name: string;
}

const asString = (v: unknown): string => (typeof v === "string" ? v : "");

export function decodeNotice(frame: Uint8Array): Notice | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(frame.subarray(12)));
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || !parsed) return null;

  const { t, reason, until, contact, name } = parsed as Record<string, unknown>;
  const kind = NOTICE_KINDS.find((k) => k === t);
  if (!kind) return null;

  const untilStr = asString(until);
  const untilDate = untilStr ? new Date(untilStr) : null;

  return {
    t: kind,
    reason: asString(reason),
    until: untilDate && !Number.isNaN(untilDate.getTime()) ? untilDate : null,
    contact: asString(contact),
    name: asString(name),
  };
}

export function decodeStaffList(frame: Uint8Array): string[] | null {
  try {
    const { t, names } = JSON.parse(new TextDecoder().decode(frame.subarray(12))) as {
      t: unknown;
      names: unknown;
    };
    return t === "staff" && Array.isArray(names)
      ? (names as unknown[]).filter((n): n is string => typeof n === "string" && n !== "")
      : null;
  } catch {
    return null;
  }
}

export interface RawSink {
  sendRaw(bytes: Uint8Array): void;
}

export function sendReport(sink: RawSink, name: string, reason: string): void {
  const payload = new TextEncoder().encode(JSON.stringify({ op: "report", name, reason }));
  const frame = new Uint8Array(16 + payload.length);
  const view = new DataView(frame.buffer);
  view.setUint32(0, NOTICE_ID, true);
  view.setUint32(4, frame.length, true);
  frame.set(payload, 16);
  sink.sendRaw(frame);
}
