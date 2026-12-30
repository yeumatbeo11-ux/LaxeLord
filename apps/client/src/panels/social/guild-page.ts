import {
  GUILD_NOTICE_CHARS,
  GUILD_RANKS as RANKS,
  GUILD_RANK_NAME_CHARS,
  GUILD_TITLE_CHARS,
  GuildRight,
  hasRight,
  mayChange,
  rankOf,
  type GuildRanks,
  type GuildRightName,
} from "@laxelore/protocol/guild.js";
import { button, el } from "../../ui/dom.js";
import { formatArgs } from "../../i18n/i18n.js";
import { ListDrawer, nameForm, smallButton } from "../../hud/parts.js";
import type { Row, RowAction, RowHelpers, SocialContext } from "./social-context.js";
import type { Guild } from "./social-store.js";
import { formatHours, guildText, rankName } from "./texts.js";

export const keepKeys = (event: KeyboardEvent): void => {
  if (event.key === " " || event.key === "Tab") event.stopPropagation();
};

export const sameTrimmed = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

export interface GuildRows extends RowHelpers {
  build(rows: Row[]): Node[];
}

export class GuildPage {
  ctx: SocialContext;
  rows: GuildRows;
  #head = new ListDrawer(el("div", "sx-guild-head"));
  #list = new ListDrawer(el("div", "sx-list"));
  #foot = new ListDrawer(el("div", "sx-foot"));
  el = el("div", "gu-page", { hidden: true }, el("div", "gu-scroll", {}, this.#head.el, this.#list.el), this.#foot.el);
  #ranks = new ListDrawer(el("div", "gu-ranks"));
  #editing = 0;
  #rank = 0;
  #openName = "";

  constructor(ctx: SocialContext, rows: GuildRows) {
    this.ctx = ctx;
    this.rows = rows;
  }

  forget(): void {
    this.#editing = 0;
  }

  draw(guild: Guild, ranks: GuildRanks): void {
    const { model } = this.ctx;
    const { text } = model;
    const myKey = model.me?.key ?? 0;
    const myRank = rankOf(ranks, myKey);
    const mayNotice = hasRight(ranks, myKey, "notices");
    const master = guild.members.find((member) => rankOf(ranks, member.key) === 0);
    if (!mayNotice) this.#editing = 0;
    this.#head.draw([guild.name, master?.name, ranks.notices, mayNotice, this.#editing], () => [
      el(
        "div",
        "gu-name",
        {},
        el("div", "sx-guild-name", {}, guild.name),
        el("span", "", {}, guildText("ledBy", master?.name ?? "")),
      ),
      ...ranks.notices.map((notice, index) =>
        this.#editing === index + 1
          ? this.#noticeForm(index + 1, notice)
          : notice || mayNotice
            ? el(
                "div",
                "sx-notice",
                {},
                el("span", notice ? "" : "gu-empty", {}, notice || `${guildText("notice", index + 1)}: ${guildText("empty")}`),
                mayNotice &&
                  this.#labelled(
                    smallButton(text.editNotice, () => {
                      this.#editing = index + 1;
                      this.ctx.redraw();
                      this.#later(() => this.#head.el.querySelector("input")?.focus());
                    }),
                    `${text.editNotice}: ${guildText("notice", index + 1)}`,
                  ),
              )
            : null,
      ),
      ranks.notices.some(Boolean) || mayNotice ? null : el("p", "sx-notice", {}, el("span", "", {}, text.noNotice)),
    ]);
    const rows: Row[] = [...guild.members]
      .sort((a, b) => rankOf(ranks, a.key) - rankOf(ranks, b.key) || Number(b.online) - Number(a.online))
      .map((member) => {
        const isMe = member.key === myKey;
        const rank = rankOf(ranks, member.key);
        const actions: RowAction[] = [];
        if (!isMe && member.online) {
          actions.push(this.rows.whisper(member.name), [text.invite, () => void model.act("invite", member.name)]);
        }
        if (mayChange(ranks, myKey, member.key, "promoting") && rank - 1 > myRank) {
          actions.push([guildText("promote"), () => model.guildAsk({ op: "up", key: member.key })]);
        }
        if (mayChange(ranks, myKey, member.key, "demoting") && rank + 1 < RANKS) {
          actions.push([guildText("demote"), () => model.guildAsk({ op: "down", key: member.key })]);
        }
        const title = ranks.members.find((each) => each.key === member.key)?.title ?? "";
        if (isMe ? hasRight(ranks, myKey, "ownTitle") : mayChange(ranks, myKey, member.key, "titles")) {
          actions.push([guildText("title"), () => this.#askTitle(member.key, member.name, title)]);
        }
        if (myRank === 0 && !isMe) actions.push([guildText("handOver"), () => this.#askHandOver(member.key, member.name, ranks), true]);
        if (mayChange(ranks, myKey, member.key, "remove")) {
          actions.push([
            text.kick,
            () => this.ctx.confirm(formatArgs(text.guildKickAsk, member.name), text.kick, () => model.guildKick(member.name)),
            true,
          ]);
        }
        return {
          id: String(member.key),
          name: member.name,
          classId: member.classId,
          off: !member.online,
          leads: rank === 0,
          tag: title,
          actions,
          meta: [
            ...(isMe ? [text.you] : []),
            rankName(ranks, rank),
            formatArgs(text.level, member.level),
            member.online ? this.rows.place(member.mapId) : text.offline,
          ].join(" \xB7 "),
        };
      });
    this.#list.draw(this.rows.key(rows), () => [
      el("h2", "sx-title", {}, guildText("members", rows.length, ranks.max)),
      ...this.rows.build(rows),
    ]);
    const open = this.#list.el.querySelector(".is-open");
    const openName = open?.querySelector(".sx-row-name")?.textContent ?? "";
    if (openName && openName !== this.#openName) open!.scrollIntoView({ block: "nearest" });
    this.#openName = openName;
    this.#foot.draw([myRank, hasRight(ranks, myKey, "invite"), guild.name, ranks.leave, ranks.disband], () => [
      hasRight(ranks, myKey, "invite")
        ? nameForm(text.inviteByName, text.invite, 19, (name) => model.act("guildInvite", name))
        : null,
      el(
        "div",
        "gu-buttons",
        {},
        smallButton(guildText("ranks"), () => this.#openRanks()),
        myRank === 0
          ? smallButton(text.disbandGuild, () => this.#askDisband(guild, ranks), "is-danger")
          : smallButton(text.leaveGuild, () => this.#askLeave(guild, ranks), "is-danger"),
      ),
    ]);
    if (this.#ranks.el.isConnected) this.#drawRanks(ranks);
  }

  #later(run: () => void): void {
    setTimeout(run);
  }

  #labelled(node: HTMLButtonElement, label: string): HTMLButtonElement {
    node.setAttribute("aria-label", label);
    return node;
  }

  #noticeForm(n: number, notice: string): HTMLFormElement {
    const { model } = this.ctx;
    const form = nameForm(guildText("notice", n), model.text.save, GUILD_NOTICE_CHARS, (value) => {
      if (value.trim() !== notice) model.guildAsk({ op: "notice", n, text: value.trim() });
      this.#editing = 0;
      this.ctx.redraw();
      return true;
    });
    form.querySelector("input")!.value = notice;
    return form;
  }

  #ask(
    title: string,
    lines: string[],
    label: string,
    value: string,
    maxLength: number,
    confirmWith: string | null,
    action: string,
    done: (value: string) => void,
  ): void {
    const { dialog, model } = this.ctx;
    const danger = confirmWith !== null;
    const input = el("input", "lx-input", {
      type: "text",
      value,
      maxLength,
      autocomplete: "off",
      spellcheck: false,
      enterKeyHint: "done",
    });
    const submit = el("button", `lx-btn ${danger ? "is-danger" : "is-main"}`, { type: "submit", disabled: danger }, action);
    if (confirmWith !== null) {
      input.oninput = () => {
        submit.disabled = !sameTrimmed(input.value, confirmWith);
      };
    }
    const form = el(
      "form",
      "gu-ask",
      {},
      ...lines.map((line) => el("p", "", {}, line)),
      el("label", "lx-field", {}, el("span", "", {}, label), input),
      el("div", "lx-row", {}, submit, button(model.text.cancel, "", () => dialog.close())),
    );
    form.onkeydown = keepKeys;
    form.onsubmit = (event) => {
      event.preventDefault();
      if (confirmWith === null || sameTrimmed(input.value, confirmWith)) {
        dialog.close();
        done(input.value.trim());
      }
    };
    dialog.open(title, form);
    input.focus();
    input.select();
  }

  #wait(hours: number): string[] {
    return hours > 0 ? [guildText("wait", formatHours(hours))] : [];
  }

  #askTitle(key: number, name: string, title: string): void {
    this.#ask(guildText("title"), [], guildText("titleOf", name), title, GUILD_TITLE_CHARS, null, this.ctx.model.text.save, (text) =>
      this.ctx.model.guildAsk({ op: "title", key, text }),
    );
    this.#titleRule();
  }

  #titleRule(): void {
    document.querySelector(".gu-ask .lx-field")?.append(el("small", "", {}, guildText("titleRule", GUILD_TITLE_CHARS)));
  }

  #askHandOver(key: number, name: string, ranks: GuildRanks): void {
    this.#ask(
      guildText("handOver"),
      [guildText("handOverAsk", name, rankName(ranks, 1))],
      guildText("newMaster"),
      "",
      19,
      name,
      guildText("handOver"),
      (text) => this.ctx.model.guildAsk({ op: "master", key, text }),
    );
  }

  #askDisband(guild: Guild, ranks: GuildRanks): void {
    const { text } = this.ctx.model;
    this.#ask(
      text.disbandGuild,
      [guildText("disbandAsk", guild.name), ...this.#wait(ranks.disband)],
      text.guildName,
      "",
      200,
      guild.name,
      text.disbandGuild,
      () => this.ctx.model.leaveGuild(),
    );
  }

  #askLeave(guild: Guild, ranks: GuildRanks): void {
    const { text } = this.ctx.model;
    this.ctx.confirm(
      [formatArgs(text.leaveGuildAsk, guild.name), ...this.#wait(ranks.leave)].join(" "),
      text.leaveGuild,
      // Leaving as the master disbands: who got the guild handed over while this was open has not agreed to that.
      () => this.ctx.model.guild?.master || this.ctx.model.leaveGuild(),
    );
  }

  #openRanks(): void {
    const { model, dialog } = this.ctx;
    if (!model.ranks) return;
    this.#rank = rankOf(model.ranks, model.me?.key ?? 0);
    this.#drawRanks(model.ranks);
    const foot = el("div", "lx-row", {}, button(model.text.close, "", () => dialog.close()));
    this.#ranks.el.onkeydown = foot.onkeydown = keepKeys;
    dialog.open(guildText("ranks"), this.#ranks.el, foot);
    this.#ranks.el.querySelector<HTMLElement>("[aria-checked=true]")?.focus();
  }

  #drawRanks(ranks: GuildRanks): void {
    const { model } = this.ctx;
    const iAmMaster = rankOf(ranks, model.me?.key ?? 0) === 0;
    const rank = this.#rank;
    const focused = document.activeElement?.id;
    this.#ranks.draw([ranks.names, ranks.rights, iAmMaster, rank], () => {
      const pick = (next: number): void => {
        this.#rank = next;
        if (model.ranks) this.#drawRanks(model.ranks);
        document.getElementById(`gu-rank-${next}`)?.focus();
      };
      const list = el(
        "div",
        "gu-list",
        { attrs: { role: "radiogroup", "aria-label": guildText("ranks") } },
        ...Array.from({ length: RANKS }, (_, index) =>
          el(
            "button",
            "lx-choice",
            {
              type: "button",
              id: `gu-rank-${index}`,
              tabIndex: index === rank ? 0 : -1,
              onclick: () => pick(index),
              attrs: { role: "radio", "aria-checked": String(index === rank) },
            },
            rankName(ranks, index),
          ),
        ),
      );
      list.onkeydown = (event) => {
        const step = ({ ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 } as Record<string, number>)[event.key];
        if (step) {
          event.preventDefault();
          event.stopPropagation();
          pick((rank + step + RANKS) % RANKS);
        }
      };
      const rights = (Object.keys(GuildRight) as GuildRightName[]).map((right) => {
        const box = el("input", "", {
          type: "checkbox",
          id: `gu-right-${right}`,
          checked: (ranks.rights[rank]! & GuildRight[right]) !== 0,
          disabled: !iAmMaster || rank === 0,
        });
        box.onchange = () => model.guildAsk({ op: "rights", rank, rights: (model.ranks?.rights[rank] ?? 0) ^ GuildRight[right] });
        return el("label", "gu-right", {}, box, el("span", "", {}, guildText(right)));
      });
      const nameField = iAmMaster
        ? nameForm(guildText("rankName"), model.text.save, GUILD_RANK_NAME_CHARS, (value) => (model.guildAsk({ op: "name", rank, text: value.trim() }), false))
        : null;
      if (nameField) nameField.querySelector("input")!.value = rankName(ranks, rank);
      return [
        list,
        el(
          "div",
          "gu-rights",
          {},
          nameField,
          ...rights,
          el("p", "", {}, guildText(rank === 0 ? "masterAll" : iAmMaster ? "lower" : "masterOnly")),
        ),
      ];
    });
    if (focused?.startsWith("gu-") && document.activeElement?.id !== focused) document.getElementById(focused)?.focus();
  }
}
