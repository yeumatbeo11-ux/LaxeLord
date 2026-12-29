import { closeButton, el } from "../../ui/dom.js";
import { formatArgs } from "../../i18n/i18n.js";
import { openReport } from "../../app/server/moderation.js";
import { nameParts } from "../../ui/name-tags.js";
import { nameTitle } from "../../ui/name-title.js";
import { classEmblem, ListDrawer } from "../../hud/parts.js";
import { enemies } from "./enemies.js";
import type { SocialContext } from "./social-context.js";
import type { SocialAction } from "./social-store.js";

type Choice = [string, () => void, boolean];

export class PlayerCard {
  ctx: SocialContext;
  #list = new ListDrawer(el("section", "sx-card sx-player", { hidden: true }));
  #name = "";

  constructor(ctx: SocialContext) {
    this.ctx = ctx;
  }

  get el(): HTMLElement {
    return this.#list.el;
  }

  get isOpen(): boolean {
    return this.#name !== "";
  }

  open(name: string): void {
    this.#name = name;
    this.draw();
  }

  close(): void {
    this.#name = "";
    this.draw();
  }

  draw(): void {
    const { model, openChat } = this.ctx;
    const { text } = model;
    const name = this.#name;
    const found = model.find(name);
    this.el.hidden = name === "";
    if (!name) return;
    const near = [...model.players.values()].some((player) => player.name === name);
    const friend = model.friends.find((each) => each.name === name);
    const blocked = model.blocked.find((each) => each.name === name);
    const act = (action: SocialAction) => (): void => {
      if (model.act(action, name)) this.close();
    };
    const then = (run: () => void) => (): void => {
      run();
      this.close();
    };
    const choices: Choice[] = [
      [text.invite, act("invite"), model.problem("invite", name) !== null],
      ...(near
        ? ([
            [text.trade, act("trade"), model.problem("trade", name) !== null],
            [text.duel, act("duel"), model.problem("duel", name) !== null],
          ] as Choice[])
        : []),
      ...[...model.players.values()]
        .filter((player) => player.name === name)
        .slice(0, 1)
        .map((player): Choice => [text.follow, then(() => this.ctx.follow(player.objectId)), false]),
      [
        text.whisper,
        then(() => {
          model.whisper(name);
          openChat();
        }),
        false,
      ],
      friend
        ? [text.removeFriend, then(() => model.removeFriend(friend)), false]
        : [text.addFriend, act("friend"), model.problem("friend", name) !== null],
      ...(model.mayInviteToGuild && !model.guild?.members.some((member) => member.name === name)
        ? ([[text.guildInvite, act("guildInvite"), model.problem("guildInvite", name) !== null]] as Choice[])
        : []),
      blocked ? [text.unblock, then(() => model.unblock(blocked)), false] : [text.block, act("block"), false],
      ...enemies.choices(name).map(([label, run]): Choice => [label, then(run), false]),
      [text.report, then(() => openReport(name)), false],
    ];
    this.#list.draw([name, found?.level, found?.classId, choices.map(([label, , off]) => [label, off])], () => {
      this.el.setAttribute("aria-label", name);
      const title = nameTitle(found?.objectId, name)?.text;
      return [
        el(
          "div",
          "sx-player-head",
          {},
          classEmblem(found?.classId ?? 0),
          el("strong", "", {}, ...nameParts(name, name)),
          title ? el("span", "iv-title", {}, title) : null,
          found?.level ? el("span", "", {}, formatArgs(text.level, found.level)) : null,
          closeButton("sx-close", text.close, () => this.close()),
        ),
        el(
          "div",
          "sx-player-actions",
          {},
          ...choices.map(([label, onclick, off]) =>
            el("button", off ? "sx-choice is-off" : "sx-choice", { type: "button", onclick }, label),
          ),
        ),
      ];
    });
  }
}
