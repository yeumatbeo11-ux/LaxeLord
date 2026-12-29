import { namespace } from "../i18n/i18n.js";
import { markOf } from "./invite-marks.js";
import { INVITE_TEXTS } from "../i18n/texts/invites.js";

const inviteText = namespace("invites", INVITE_TEXTS);

export function inviteTitle(name: string): string {
  const { title } = markOf(name);
  return title === 1 ? inviteText("recruiter") : title === 2 ? inviteText("company") : "";
}
