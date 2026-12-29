import { dateTime, formatArgs, namespace } from "../../i18n/i18n.js";
import { el, button } from "../../ui/dom.js";
import { plate } from "../../ui/widgets.js";
import { setStaff } from "../../ui/staff-list.js";
import { sendReport, decodeNotice, decodeStaffList, type Notice, type RawSink } from "@laxelore/protocol/notices.js";
import { receiveInvites } from "./invites.js";

export interface NoticeSession extends RawSink {
  onNotice(listener: (body: Uint8Array) => void): () => void;
}

const text = namespace("moderation", {
  ok: "OK",
  cancel: "Cancel",
  send: "Send report",
  reportTitle: "Report {0}",
  reportAsk: "What happened? What this player said in chat is sent along.",
  reportHint: "Example: insults other players in chat",
  reason: "Reason: ",
  until: "Until: ",
  forGood: "For good",
  appeal: "You think this is a mistake? Write to {0}",
  banTitle: "Your account is closed",
  kickTitle: "You were disconnected",
  muteTitle: "You cannot chat",
  unmuteTitle: "You can chat again",
  warningTitle: "Warning",
  renameTitle: "Your character has a new name",
  ban: "You cannot play with this account.",
  kick: "A game master ended your connection. You can log in again.",
  mute: "A game master turned off chat for you. You can still play.",
  unmute: "Please keep to the rules.",
  warning: "A game master gave you a warning. After more warnings your account can be closed.",
  rename: "Your old name was not allowed. Your character is now called {0}. Log in again to play.",
}).text;

const REPORT_MAX = 300;
let watched: { session: NoticeSession; root: HTMLElement } | null = null;
let open: { el: HTMLElement; kind: "notice" | "report" } | null = null;
let focusTrap = new AbortController();
let lastMute = "";

export function watchServerNotices(session: NoticeSession, root: HTMLElement): void {
  watched = { session, root };
  session.onNotice((frame) => {
    const staff = decodeStaffList(frame);
    if (staff) {
      setStaff(staff);
      return;
    }
    if (receiveInvites(session, frame)) return;
    const notice = decodeNotice(frame);
    if (notice) showNotice(notice);
  });
}

function openDialog(kind: "notice" | "report", title: string, body: (Node | null)[], close: () => void): void {
  closeDialog();
  const box = el(
    "div",
    "lx-ui mod-ui",
    {},
    el(
      "div",
      "lx-shade mod-shade",
      { attrs: { role: "alertdialog", "aria-modal": "true", "aria-label": title } },
      el("div", "lx-panel lx-dialog mod-dialog", {}, plate(title), ...body),
    ),
  );
  for (const type of ["keydown", "keyup", "keypress"] as const) {
    box.addEventListener(type, (e) => {
      e.stopPropagation();
      if (type === "keydown" && e.key === "Escape") close();
    });
  }
  focusTrap = new AbortController();
  document.addEventListener(
    "focusin",
    (e) => {
      if (e.target instanceof Node && !box.contains(e.target)) box.querySelector<HTMLElement>("textarea, .is-main")?.focus();
    },
    { signal: focusTrap.signal },
  );
  open = { el: box, kind };
  watched!.root.append(box);
}

function closeDialog(): void {
  focusTrap.abort();
  open?.el.remove();
  open = null;
}

function showNotice(notice: Notice): void {
  if (!watched) return;
  const key = `${notice.reason}|${notice.until?.getTime() ?? ""}`;
  if (notice.t === "mute") {
    if (key === lastMute) return;
    lastMute = key;
  } else if (notice.t === "unmute") lastMute = "";
  const row = (label: string, value: string): HTMLElement => el("p", "mod-row", {}, el("b", "", {}, label), value);
  const ok = button(text.ok, "is-main", closeDialog);
  const lasting = notice.t === "ban" || notice.t === "mute";
  openDialog(
    "notice",
    text[`${notice.t}Title`],
    [
      el("p", "", {}, formatArgs(text[notice.t], notice.name)),
      notice.reason ? row(text.reason, notice.reason) : null,
      lasting ? row(text.until, notice.until ? dateTime(notice.until) : text.forGood) : null,
      notice.contact && notice.t !== "unmute" ? el("p", "mod-appeal", {}, formatArgs(text.appeal, notice.contact)) : null,
      el("div", "lx-row", {}, ok),
    ],
    closeDialog,
  );
  ok.focus();
}

export function openReport(name: string, said = "", custom?: { ask: string; send(text: string): void }): void {
  if (!watched || open?.kind === "notice") return;
  const { session } = watched;
  const field = el("textarea", "lx-input mod-text", {
    maxLength: REPORT_MAX,
    rows: 4,
    placeholder: custom ? "" : text.reportHint,
    value: said,
    attrs: { "aria-label": custom?.ask ?? text.reportAsk },
  });
  const send = button(text.send, "is-main", () => {
    if (custom) custom.send(field.value.trim());
    else sendReport(session, name, field.value.trim());
    closeDialog();
  });
  const check = (): void => {
    send.disabled = field.value.trim() === "";
  };
  field.addEventListener("input", check);
  check();
  openDialog(
    "report",
    formatArgs(text.reportTitle, name),
    [el("p", "", {}, custom?.ask ?? text.reportAsk), field, el("div", "lx-row", {}, button(text.cancel, "", closeDialog), send)],
    closeDialog,
  );
  field.focus();
}
