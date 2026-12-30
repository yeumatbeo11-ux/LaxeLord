import { closeButton, el, setText } from "../../ui/dom.js";
import { formatArgs } from "../../i18n/i18n.js";
import { invitePercent, inviteText, myInvites, sendInviteOp, togetherBonus } from "../../app/server/invites.js";
import { nameParts } from "../../ui/name-tags.js";
import { keyHint } from "../../input/key-labels.js";
import { classEmblem, ListDrawer, nameForm, smallButton } from "../../hud/parts.js";
import { EnemiesPage } from "./enemies-page.js";
import { cutName, letterCount } from "@laxelore/protocol/guild.js";
import { GuildPage } from "./guild-page.js";
import { InvitePage } from "./invite-page.js";
import { lootMode } from "./loot-mode.js";
import { lootModeChoice } from "./loot-mode-choice.js";
import { LootRule } from "./protocol.js";
import type { Row, RowAction, SocialContext } from "./social-context.js";
import { StatusSelect } from "./status-select.js";

const NOTICE_BYTES = 54;

export type CommunityTab = "party" | "friends" | "guild" | "invite";

export class CommunityPanel {
  ctx: SocialContext;
  el: HTMLElement;
  tab: CommunityTab = "party";
  #open = "";
  #editingNotice = false;
  #tabs: Record<CommunityTab, HTMLButtonElement>;
  #pages: Record<CommunityTab, HTMLElement>;
  #inviteForm: HTMLFormElement;
  #partyList = new ListDrawer(el("div", "sx-list"));
  #partyFoot = new ListDrawer(el("div", "sx-foot"));
  #friendList = new ListDrawer(el("div", "sx-list"));
  #enemiesPage: EnemiesPage;
  #status!: StatusSelect;
  #guildHead = new ListDrawer(el("div", "sx-guild-head"));
  #foundForm: HTMLElement;
  #guildError = el("p", "lx-error", { attrs: { role: "alert" } });
  #guildList = new ListDrawer(el("div", "sx-list"));
  #guildFoot = new ListDrawer(el("div", "sx-foot"));
  #guildPage: GuildPage;
  #invitePage: InvitePage;

  constructor(ctx: SocialContext) {
    this.ctx = ctx;
    const { model } = ctx;
    const { text } = model;
    this.#invitePage = new InvitePage(ctx);
    this.#guildPage = new GuildPage(ctx, {
      build: (rows) => this.#rows(rows),
      key: (rows) => this.#key(rows),
      whisper: (name) => this.#whisper(name),
      place: (mapId) => this.#place(mapId),
    });
    const tab = (name: CommunityTab, key: string): HTMLButtonElement =>
      el(
        "button",
        "sx-tab",
        { type: "button", onclick: () => this.show(name), attrs: { role: "tab" } },
        name === "invite" ? inviteText("tab") : text[name],
        key ? keyHint(name) : null,
      );
    this.#tabs = { party: tab("party", "P"), friends: tab("friends", "J"), guild: tab("guild", "G"), invite: tab("invite", "") };
    this.#tabs.invite.hidden = true;
    this.#inviteForm = nameForm(text.inviteByName, text.invite, 19, (name) => model.act("invite", name));
    this.#foundForm = el("div", "sx-guild-found", {}, el("p", "sx-empty", {}, text.noGuild), this.#guildFound(), this.#guildError);
    this.#enemiesPage = new EnemiesPage(
      ctx,
      {
        rows: (rows) => this.#rows(rows),
        key: (rows) => this.#key(rows),
        whisper: (name) => this.#whisper(name),
        place: (mapId) => this.#place(mapId),
      },
      [
        (this.#status = new StatusSelect(model)).el,
        nameForm(text.name, text.add, 19, (name) => model.act("friend", name)),
        this.#friendList.el,
      ],
    );
    this.#pages = {
      party: el("div", "sx-page", {}, this.#inviteForm, this.#partyList.el, this.#partyFoot.el),
      friends: el("div", "sx-page", {}, ...this.#enemiesPage.parts),
      guild: el("div", "sx-page", {}, this.#foundForm, this.#guildPage.el, this.#guildHead.el, this.#guildList.el, this.#guildFoot.el),
      invite: el("div", "sx-page", {}, this.#invitePage.el),
    };
    this.el = el(
      "section",
      "lx-panel sx-window sx-community",
      { hidden: true, attrs: { role: "dialog", "aria-label": text.community } },
      el(
        "div",
        "sx-head",
        {},
        el("div", "sx-tabs", { attrs: { role: "tablist" } }, ...Object.values(this.#tabs)),
        closeButton("sx-close", text.close, () => this.close()),
      ),
      ...Object.values(this.#pages),
    );
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  show(tab: CommunityTab): void {
    if (tab !== this.tab) this.#open = "";
    this.tab = tab;
    if (tab === "invite") sendInviteOp({ op: "invites" });
    this.el.hidden = false;
    this.draw();
  }

  toggle(tab: CommunityTab): void {
    if (this.isOpen && this.tab === tab) this.close();
    else this.show(tab);
  }

  close(): void {
    this.el.hidden = true;
    this.#open = "";
    this.#editingNotice = false;
    this.#guildPage.forget();
    if (this.el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  }

  draw(): void {
    if (!this.isOpen) return;
    const invites = myInvites() !== null;
    if (!invites && this.tab === "invite") this.tab = "friends";
    this.#tabs.invite.hidden = !invites;
    for (const tab of ["party", "friends", "guild", "invite"] as CommunityTab[]) {
      this.#pages[tab].hidden = tab !== this.tab;
      this.#tabs[tab].setAttribute("aria-selected", String(tab === this.tab));
    }
    if (this.tab === "party") this.#drawParty();
    else if (this.tab === "friends") this.#drawFriends();
    else if (this.tab === "guild") this.#drawGuild();
    else this.#invitePage.draw();
  }

  #rows(rows: Row[]): HTMLElement[] {
    return rows.map((row) => {
      const open = this.#open === row.id;
      const hasActions = row.actions.length > 0;
      const head = el(
        "button",
        "sx-row",
        {
          type: "button",
          disabled: !hasActions,
          onclick: () => {
            this.#open = open ? "" : row.id;
            this.ctx.redraw();
          },
          ...(hasActions && { attrs: { "aria-expanded": String(open) } }),
        },
        classEmblem(row.classId),
        el("span", "sx-row-name", {}, ...nameParts(row.name, row.name)),
        row.leads && el("span", "sx-star", { title: this.ctx.model.text.leader }),
        row.tag && el("span", "sx-row-tag", {}, row.tag),
        el("span", "sx-row-meta", {}, row.meta),
      );
      head.classList.toggle("is-off", row.off === true);
      return el(
        "div",
        open ? "sx-item is-open" : "sx-item",
        {},
        head,
        open &&
          el(
            "div",
            "sx-actions",
            {},
            ...row.actions.map(([label, run, danger]) =>
              smallButton(
                label,
                () => {
                  this.#open = "";
                  run();
                  this.ctx.redraw();
                },
                danger ? "is-danger" : "",
              ),
            ),
          ),
      );
    });
  }

  #key(rows: Row[]): unknown {
    return [this.#open, rows.map(({ actions, ...rest }) => [rest, actions.map(([label]) => label)])];
  }

  #whisper(name: string): RowAction {
    return [
      this.ctx.model.text.whisper,
      () => {
        this.ctx.model.whisper(name);
        this.close();
        this.ctx.openChat();
      },
    ];
  }

  #place(mapId: number): string {
    return mapId === 0 ? this.ctx.model.text.offline : this.ctx.mapName(mapId);
  }

  #drawParty(): void {
    const { model, selectTarget } = this.ctx;
    const { party, text, me } = model;
    this.#inviteForm.hidden = party !== null && !model.isLeader;
    const rows: Row[] =
      party && me
        ? [
            { id: "me", name: me.name, classId: me.classId, meta: text.you, leads: model.isLeader, actions: [] },
            ...party.members.map((member, index): Row => {
              const target = party.marks.get(member.objectId);
              const online = member.state !== "offline";
              const move = (label: string, step: number): RowAction => [
                label,
                () => {
                  model.moveMember(member, step);
                  this.#open = String(member.key);
                },
              ];
              return {
                id: String(member.key),
                name: member.name,
                classId: member.classId,
                off: member.state === "offline",
                leads: member.key === party.leaderKey,
                meta: [
                  formatArgs(text.level, member.level),
                  member.state === "alive"
                    ? formatArgs(text.hpOf, String(member.hp), String(member.maxHp))
                    : member.state === "dead"
                      ? text.dead
                      : text.offline,
                  this.#place(member.mapId),
                ].join(" \xB7 "),
                actions: [
                  ...(online ? [this.#whisper(member.name)] : []),
                  ...(target ? [[text.assist, () => selectTarget(target)] as RowAction] : []),
                  ...(index > 0 ? [move(text.moveUp, -1)] : []),
                  ...(index < party.members.length - 1 ? [move(text.moveDown, 1)] : []),
                  ...(model.isLeader && online ? [[text.makeLeader, () => model.makeLeader(member)] as RowAction] : []),
                  ...(model.isLeader ? [[text.kick, () => model.kick(member), true] as RowAction] : []),
                ],
              };
            }),
          ]
        : [];
    this.#partyList.draw(this.#key(rows), () => (rows.length > 0 ? this.#rows(rows) : [el("p", "sx-empty", {}, text.noParty)]));
    const together = togetherBonus();
    this.#partyFoot.draw([party?.loot, model.isLeader, party !== null, together, lootMode.now], () =>
      party === null
        ? []
        : [
            together.percent > 0
              ? el("p", "iv-together", {}, inviteText("together", [invitePercent(together.percent), together.names.join(", ")]))
              : null,
            el(
              "div",
              "sx-loot",
              { attrs: { role: "radiogroup", "aria-label": text.loot } },
              el("span", "", {}, text.loot),
              ...[LootRule.free, LootRule.random, LootRule.inTurn].map((rule) =>
                el(
                  "button",
                  "lx-choice",
                  {
                    type: "button",
                    disabled: !model.isLeader,
                    onclick: () => model.setLoot(rule),
                    attrs: { role: "radio", "aria-checked": String(party.loot === rule) },
                  },
                  model.lootName(rule),
                ),
              ),
            ),
            lootModeChoice(model.isLeader),
            smallButton(text.leaveParty, () => model.leaveParty(), "is-danger"),
          ],
    );
  }

  #drawFriends(): void {
    this.#enemiesPage.draw();
    this.#status.draw();
    const { model } = this.ctx;
    const { text } = model;
    const friends: Row[] = [...model.friends]
      .sort((a, b) => Number(b.mapId !== 0) - Number(a.mapId !== 0) || a.name.localeCompare(b.name))
      .map((friend) => ({
        id: `f${friend.key}`,
        name: friend.name,
        classId: friend.classId,
        off: friend.mapId === 0,
        meta: [
          formatArgs(text.level, friend.level),
          this.#place(friend.mapId),
          ...(friend.mapId !== 0 && friend.status ? [model.statusName(friend.status)] : []),
        ].join(" \xB7 "),
        actions: [
          ...(friend.mapId === 0
            ? []
            : [this.#whisper(friend.name), [text.invite, () => void model.act("invite", friend.name)] as RowAction]),
          [text.removeFriend, () => model.removeFriend(friend), true],
        ],
      }));
    const blocked: Row[] = model.blocked.map((friend) => ({
      id: `b${friend.key}`,
      name: friend.name,
      classId: friend.classId,
      off: true,
      meta: "",
      actions: [[text.unblock, () => model.unblock(friend)]],
    }));
    this.#friendList.draw([this.#key(friends), this.#key(blocked)], () => [
      ...(friends.length > 0 ? this.#rows(friends) : [el("p", "sx-empty", {}, text.noFriends)]),
      ...(blocked.length > 0 ? [el("h2", "sx-title", {}, text.blockedTitle), ...this.#rows(blocked)] : []),
    ]);
  }

  #guildFound(): HTMLElement {
    const { model } = this.ctx;
    const { text } = model;
    const form = nameForm(text.guildName, text.found, 200, (name) => {
      const done = model.foundGuild(name);
      if (done) count.textContent = "";
      return done;
    });
    const input = form.querySelector("input")!;
    const count = el("small", "sx-count", { attrs: { "aria-hidden": "true" } });
    const fit = (): void => {
      const limit = model.guildNameLimit ?? { letters: 10, bytes: 1e3 };
      const name = cutName(input.value, limit);
      if (name !== input.value) input.value = name;
      count.textContent = name ? `${letterCount(name)} / ${limit.letters}` : "";
    };
    input.oninput = (event) => {
      if (!(event as InputEvent).isComposing) fit();
    };
    input.addEventListener("compositionend", fit);
    return el("div", "sx-found-form", {}, form, count);
  }

  #drawGuild(): void {
    const { model, confirm } = this.ctx;
    const { guild, text } = model;
    this.#foundForm.hidden = guild !== null;
    for (const part of [this.#guildHead, this.#guildList, this.#guildFoot]) part.el.hidden = guild === null || model.ranks !== null;
    this.#guildPage.el.hidden = guild === null || model.ranks === null;
    setText(this.#guildError, model.guildProblem);
    if (guild && model.ranks) {
      this.#guildPage.draw(guild, model.ranks);
      return;
    }
    if (!guild) return;
    this.#guildHead.draw([guild.name, guild.notice, guild.master, this.#editingNotice], () => {
      const name = el("div", "sx-guild-name", {}, guild.name);
      if (!this.#editingNotice) {
        return [
          name,
          el(
            "p",
            "sx-notice",
            {},
            el("span", "", {}, guild.notice || text.noNotice),
            guild.master &&
              smallButton(text.editNotice, () => {
                this.#editingNotice = true;
                this.ctx.redraw();
              }),
          ),
        ];
      }
      const form = nameForm(text.notice, text.save, NOTICE_BYTES, (notice) => {
        model.setGuildNotice(model.cutFree(notice, NOTICE_BYTES));
        this.#editingNotice = false;
        this.ctx.redraw();
        return true;
      });
      form.querySelector("input")!.value = guild.notice;
      return [name, form];
    });
    const rows: Row[] = [...guild.members]
      .sort((a, b) => Number(b.master) - Number(a.master) || Number(b.online) - Number(a.online))
      .map((member) => {
        const isMe = member.key === model.me?.key;
        return {
          id: String(member.key),
          name: member.name,
          classId: member.classId,
          off: !member.online,
          leads: member.master,
          meta: [
            isMe ? text.you : member.master ? text.master : text.member,
            formatArgs(text.level, member.level),
            member.online ? this.#place(member.mapId) : text.offline,
          ].join(" \xB7 "),
          actions: isMe
            ? []
            : [
                ...(member.online
                  ? [this.#whisper(member.name), [text.invite, () => void model.act("invite", member.name)] as RowAction]
                  : []),
                ...(guild.master
                  ? [
                      [
                        text.kick,
                        () => confirm(formatArgs(text.guildKickAsk, member.name), text.kick, () => model.guildKick(member.name)),
                        true,
                      ] as RowAction,
                    ]
                  : []),
              ],
        };
      });
    this.#guildList.draw(this.#key(rows), () => [el("h2", "sx-title", {}, formatArgs(text.members, rows.length)), ...this.#rows(rows)]);
    this.#guildFoot.draw([guild.master, guild.name], () => [
      guild.master ? nameForm(text.inviteByName, text.invite, 19, (name) => model.act("guildInvite", name)) : null,
      smallButton(
        guild.master ? text.disbandGuild : text.leaveGuild,
        () =>
          confirm(
            formatArgs(guild.master ? text.disbandGuildAsk : text.leaveGuildAsk, guild.name),
            guild.master ? text.disbandGuild : text.leaveGuild,
            () => model.leaveGuild(),
          ),
        "is-danger",
      ),
    ]);
  }
}
