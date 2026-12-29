import { currentLanguage, formatArgs, namespace } from "../../i18n/i18n.js";
import { setMarks } from "../../ui/invite-marks.js";
import { INVITE_TEXTS } from "../../i18n/texts/invites.js";
import { NOTICE_ID, type RawSink } from "@laxelore/protocol/notices.js";
import { TOGETHER_EFFECT, virtualEffect, type ShownEffect } from "./effects.js";

const HEADER = 12;
const asObject = (v: unknown): Record<string, unknown> =>
  typeof v == "object" && v && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const asText = (v: unknown): string => (typeof v == "string" ? v : "");
const asCount = (v: unknown): number => (typeof v == "number" && Number.isFinite(v) ? Math.max(0, Math.trunc(v)) : 0);

const RULES = ["maxFriends", "badgeLevel", "titleLevel", "badgeFriends", "silverFriends", "goldFriends", "glowFriends", "expPercent", "expUntilLevel"] as const;
const NEWS = ["joined", "badge", "recruiter", "company", "glow"] as const;

export interface InvitedFriend {
  name: string | null;
  level: number;
  step: number;
  state: "" | "checking" | "refused";
}

export interface InvitesMine {
  code: string;
  friends: InvitedFriend[];
  step: number;
  recruiter: boolean;
  goodCompany: boolean;
  glow: boolean;
  show: { badge: boolean; title: number; glow: boolean };
  invitedBy: string | null;
  rules: Record<(typeof RULES)[number], number>;
}

type InviteMessage =
  | { t: "marks"; all: boolean; list: [string, number, number, number][] }
  | { t: "invites"; mine: InvitesMine }
  | { t: "inviteNews"; what: (typeof NEWS)[number]; step: number; name: string }
  | { t: "together"; percent: number; names: string[] };

function decode(frame: Uint8Array): InviteMessage | null {
  let m: Record<string, unknown>;
  try {
    m = asObject(JSON.parse(new TextDecoder().decode(frame.subarray(HEADER))));
  } catch {
    return null;
  }
  switch (m.t) {
    case "marks":
      return {
        t: "marks",
        all: m.all === true,
        list: asList(m.list)
          .map(asList)
          .filter((e) => asText(e[0]) !== "")
          .map((e) => [asText(e[0]), Math.min(3, asCount(e[1])), Math.min(2, asCount(e[2])), asCount(e[3])]),
      };
    case "invites": {
      const show = asObject(m.show);
      const rules = asObject(m.rules);
      return {
        t: "invites",
        mine: {
          code: /^[A-Za-z0-9]{10}$/.test(asText(m.code)) ? asText(m.code) : "",
          friends: asList(m.friends)
            .map(asObject)
            .map((f) => ({
              name: asText(f.name) || null,
              level: asCount(f.level),
              step: asCount(f.step),
              state: f.state === "checking" || f.state === "refused" ? f.state : "",
            })),
          step: Math.min(3, asCount(m.step)),
          recruiter: m.recruiter === true,
          goodCompany: m.goodCompany === true,
          glow: m.glow === true,
          show: { badge: show.badge !== false, title: asCount(show.title), glow: show.glow !== false },
          invitedBy: asText(m.invitedBy) || null,
          rules: Object.fromEntries(RULES.map((k) => [k, asCount(rules[k])])) as InvitesMine["rules"],
        },
      };
    }
    case "inviteNews": {
      const what = NEWS.find((w) => w === m.what);
      return what ? { t: "inviteNews", what, step: asCount(m.step), name: asText(m.name) } : null;
    }
    case "together":
      return { t: "together", percent: asCount(m.percent), names: asList(m.names).map(asText).filter(Boolean) };
    default:
      return null;
  }
}

const { text: inviteTexts } = namespace("invites", INVITE_TEXTS);

export const inviteText = (key: keyof typeof INVITE_TEXTS, args: unknown[] = []): string => formatArgs(inviteTexts[key], ...args);

export const invitePercent = (percent: number): string =>
  new Intl.NumberFormat(currentLanguage().locale, { style: "percent" }).format(percent / 100);

let mine: InvitesMine | null = null;
let together: { percent: number; names: string[] } = { percent: 0, names: [] };
let sink: RawSink | null = null;
const listeners = new Set<(news?: string) => void>();

export const myInvites = (): InvitesMine | null => mine;
export const togetherBonus = (): { percent: number; names: string[] } => together;

export const togetherEffect = (partySize: number): ShownEffect | null =>
  together.percent > 0 && partySize > 0
    ? virtualEffect(TOGETHER_EFFECT, inviteText("together", [invitePercent(together.percent), together.names.join(", ")]))
    : null;

export function onInvites(listener: (news?: string) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

const tell = (news?: string): void => {
  for (const listener of [...listeners]) listener(news);
};

export function sendInviteOp(op: object): void {
  if (!sink || !mine) return;
  const json = new TextEncoder().encode(JSON.stringify(op));
  const frame = new Uint8Array(16 + json.length);
  const view = new DataView(frame.buffer);
  view.setUint32(0, NOTICE_ID, true);
  view.setUint32(4, frame.length, true);
  frame.set(json, 16);
  sink.sendRaw(frame);
}

export function resetInvites(): void {
  mine = null;
  together = { percent: 0, names: [] };
  setMarks([], true);
}

function newsText(news: Extract<InviteMessage, { t: "inviteNews" }>): string {
  if (news.what === "joined") return inviteText("joined", [news.name]);
  return inviteText("earnedNow", [
    news.what === "badge"
      ? inviteText(`badge${Math.min(3, Math.max(1, news.step))}` as "badge1")
      : news.what === "recruiter"
        ? inviteText("titleRecruiter")
        : news.what === "company"
          ? inviteText("titleCompany")
          : inviteText("glow"),
  ]);
}

export function receiveInvites(from: RawSink, frame: Uint8Array): boolean {
  const message = decode(frame);
  if (!message) return false;
  sink = from;
  if (message.t === "marks") setMarks(message.list, message.all);
  else if (message.t === "invites") {
    mine = message.mine;
    tell();
  } else if (message.t === "together") {
    together = message;
    tell();
  } else tell(newsText(message));
  return true;
}
