import { el } from "../../ui/dom.js";
import { formatArgs, number } from "../../i18n/i18n.js";
import { invitePercent, inviteText, myInvites, sendInviteOp, type InvitesMine } from "../../app/server/invites.js";
import { medalSvg } from "../../ui/name-tags.js";
import { cryptbreakerTitle, refreshTitles } from "../../ui/name-title.js";
import { ListDrawer, smallButton } from "../../hud/parts.js";
import type { SocialContext } from "./social-context.js";

export class InvitePage {
  ctx: SocialContext;
  #list = new ListDrawer(el("div", "iv-page"));

  constructor(ctx: SocialContext) {
    this.ctx = ctx;
  }

  get el(): HTMLElement {
    return this.#list.el;
  }

  draw(): void {
    const mine = myInvites();
    this.#list.draw([mine, this.#cryptbreaker], () => (mine ? this.#build(mine) : []));
  }

  get #cryptbreaker(): boolean {
    const id = this.ctx.model.me?.objectId;
    return id !== undefined && cryptbreakerTitle(id) !== "";
  }

  #build(mine: InvitesMine): (Node | null)[] {
    const { rules } = mine;
    const title = (text: string): HTMLElement => el("h2", "sx-title", {}, text);
    return [
      mine.invitedBy ? el("p", "iv-soft", {}, inviteText("invitedBy", [mine.invitedBy])) : null,
      el(
        "p",
        "",
        {},
        inviteText("intro"),
        " ",
        rules.expPercent > 0 ? inviteText("bonus", [invitePercent(rules.expPercent), rules.expUntilLevel]) : "",
      ),
      mine.code ? this.#link(mine.code) : null,
      el("p", "iv-soft", {}, inviteText("linkShows")),
      title(inviteText("friends")),
      ...(mine.friends.length > 0
        ? mine.friends.map((friend) =>
            el(
              "div",
              "iv-row",
              {},
              el("b", "sx-row-name", {}, friend.name ?? "..."),
              el(
                "span",
                "iv-soft",
                {},
                [
                  friend.name ? formatArgs(this.ctx.model.text.level, friend.level) : "",
                  friend.state ? inviteText(friend.state) : "",
                ]
                  .filter(Boolean)
                  .join(" \xB7 "),
              ),
            ),
          )
        : [el("p", "iv-soft", {}, inviteText("none"))]),
      title(inviteText("goals")),
      ...this.#goals(mine),
      mine.step > 0 || mine.recruiter || mine.goodCompany || mine.glow ? title(inviteText("show")) : null,
      this.#show(mine),
    ];
  }

  #link(code: string): HTMLElement {
    const url = `${location.origin}/invite/${code}/`;
    const input: HTMLInputElement = el("input", "lx-input", {
      value: url,
      readOnly: true,
      onfocus: () => input.select(),
      attrs: { "aria-label": inviteText("yourLink") },
    });
    const status = el("p", "iv-soft", { attrs: { role: "status" } });
    const copy: HTMLButtonElement = smallButton(inviteText("copy"), () => {
      const copied = (): void => {
        copy.textContent = inviteText("copied");
      };
      const yourself = (): void => {
        input.select();
        status.textContent = inviteText("copyYourself");
      };
      if (navigator.clipboard) navigator.clipboard.writeText(url).then(copied, yourself);
      else yourself();
    });
    return el(
      "div",
      "iv-link",
      {},
      input,
      copy,
      typeof navigator.share == "function"
        ? smallButton(inviteText("share"), () => {
            navigator.share({ title: "LaxeLore", url }).catch(() => undefined);
          })
        : null,
      smallButton(inviteText("newLink"), () =>
        this.ctx.confirm(inviteText("newAsk"), inviteText("newLink"), () => sendInviteOp({ op: "inviteRenew" })),
      ),
      status,
    );
  }

  #goals({ rules, friends, step, recruiter, glow }: InvitesMine): HTMLElement[] {
    const reached = (needStep: number): number => friends.filter((friend) => !friend.state && friend.step >= needStep).length;
    const goal = (sign: Node, label: string, done: boolean, needStep: number, need: number): HTMLElement =>
      el(
        "div",
        done ? "iv-row is-done" : "iv-row",
        {},
        sign,
        el("b", "", {}, label),
        el(
          "span",
          "iv-soft",
          {},
          done
            ? inviteText("earned")
            : inviteText("goal", [
                number(Math.min(reached(needStep), need)),
                number(need),
                needStep === 1 ? rules.badgeLevel : rules.titleLevel,
              ]),
        ),
      );
    const star = (): HTMLElement => el("span", "iv-sign", { attrs: { "aria-hidden": "true" } }, "\u2726");
    return [
      goal(medalSvg(1), inviteText("badge1"), step >= 1, 1, rules.badgeFriends),
      goal(star(), inviteText("titleRecruiter"), recruiter, 2, 1),
      goal(medalSvg(2), inviteText("badge2"), step >= 2, 2, rules.silverFriends),
      ...(rules.glowFriends > 0 ? [goal(star(), inviteText("glow"), glow, 2, rules.glowFriends)] : []),
      goal(medalSvg(3), inviteText("badge3"), step >= 3, 2, rules.goldFriends),
    ];
  }

  #show({ step, recruiter, goodCompany, glow, show }: InvitesMine): HTMLElement | null {
    const choice = (label: string, checked: boolean, role: string, onclick: () => void): HTMLButtonElement =>
      el("button", "lx-choice", { type: "button", onclick, attrs: { role, "aria-checked": String(checked) } }, label);
    const cryptbreaker = this.#cryptbreaker;
    const current = cryptbreaker ? 0 : show.title === 1 ? 1 : show.title === 3 && goodCompany ? 3 : recruiter ? 2 : 3;
    const pick = (title: number) => (): void => {
      if (cryptbreaker) refreshTitles();
      sendInviteOp({ op: "inviteShow", title });
    };
    const choices = [
      ...(step > 0 ? [choice(inviteText("showBadge"), show.badge, "switch", () => sendInviteOp({ op: "inviteShow", badge: !show.badge }))] : []),
      ...(glow ? [choice(inviteText("showGlow"), show.glow, "switch", () => sendInviteOp({ op: "inviteShow", glow: !show.glow }))] : []),
      ...(recruiter || goodCompany ? [choice(inviteText("noTitle"), current === 1, "radio", pick(1))] : []),
      ...(recruiter ? [choice(inviteText("recruiter"), current === 2, "radio", pick(2))] : []),
      ...(goodCompany ? [choice(inviteText("company"), current === 3, "radio", pick(3))] : []),
    ];
    return choices.length > 0 ? el("div", "iv-show", {}, ...choices) : null;
  }
}
