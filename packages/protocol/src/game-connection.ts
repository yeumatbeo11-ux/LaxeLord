import { Connection, type ConnectionOptions } from "./connection.js";
import { ServerError, CHAR_CREATE_ERRORS, LOGOUT_REASONS } from "./errors.js";
import { ServerMessage, ClientMessage, OPEN_TEXT, PLAYERS_FIGHT } from "./ids.js";
import { Writer } from "./writer.js";
import type { Reader, Vec3 } from "./reader.js";
import {
  ChatType,
  Motion,
  ProcessRequest,
  WarpType,
  decodeAnnounce,
  decodeAttack,
  decodeCharacterList,
  decodeChat,
  decodeDeath,
  decodeDisappear,
  decodeEffectChange,
  decodeExp,
  decodeInjurious,
  decodeInventory,
  decodeItemChange,
  decodeLevelUp,
  decodeLoginPosition,
  decodeMonster,
  decodeMotion,
  decodeMove,
  decodeMyCharacter,
  decodeNpc,
  decodePlayer,
  decodeRequestFailed,
  decodeResurrect,
  decodeSkillBook,
  decodeStats,
  decodeVitals,
  decodeWarp,
  encodeAcceptResurrect,
  encodeAttack,
  encodeChat,
  encodeDeleteCharacter,
  encodeEmpty,
  encodeGameServerLogin,
  encodeMakeCharacter,
  encodeMotion,
  encodeMove,
  encodePing,
  encodeProcessRequest,
  encodeSelectCharacter,
  encodeWarp,
  type Attack,
  type Character,
  type CharacterList,
  type ItemChange,
  type LoadPosition,
  type Move,
  type MyCharacter,
  type NewCharacter,
} from "./wire.js";

export type GamePhase = "connecting" | "characterSelect" | "loading" | "inWorld" | "closed";

export interface GameConnectionOptions extends ConnectionOptions {
  account: string;
  token: number;
}

export type LoadMap = LoadPosition & { reason: "enter" | "warp" };
export interface Logout {
  reason: number;
  text: string;
}
export interface InWorld {
  me: MyCharacter | undefined;
  first: boolean;
}

const MAX_NAME = 20;
const EQUIPMENT_CONTAINER = 3;

type On = (data: never) => void;

export class GameConnection extends Connection {
  private currentPhase: GamePhase = "connecting";
  readonly account: string;
  readonly token: number;
  uid = 0;
  private slots: Character[] = [];
  private own: MyCharacter | undefined;
  private weaponSet = 0;
  private offeredBy = 0;
  private open8 = false;
  private chars = 63;
  private fights = false;

  constructor(options: GameConnectionOptions) {
    super(options);
    this.account = options.account;
    this.token = options.token;
    this.on("close", () => {
      this.currentPhase = "closed";
    });
    this.registerHandlers();
  }

  get phase(): GamePhase {
    return this.currentPhase;
  }
  get characters(): Character[] {
    return this.slots;
  }
  get me(): MyCharacter | undefined {
    return this.own;
  }
  get weapon(): number {
    return this.own?.equipment[this.weaponSet === 0 ? 2 : 4]?.itemId ?? 0;
  }
  get openText(): boolean {
    return this.open8;
  }
  get chatChars(): number {
    return this.chars;
  }
  get playersFight(): boolean {
    return this.fights;
  }

  async connect(): Promise<Character[]> {
    await this.open();
    const characters = await this.requestCharacters();
    this.send(OPEN_TEXT, new Writer(16).header(0).body);
    this.send(PLAYERS_FIGHT, new Writer(16).header(0).body);
    return characters;
  }

  async requestCharacters(): Promise<Character[]> {
    const got = this.next<CharacterList>("characterList");
    this.send(ClientMessage.GameServerLogin, encodeGameServerLogin(this.token));
    const { result } = await got;
    if (result !== 0) throw new ServerError(result, "the login is no longer valid; log in again");
    return this.slots;
  }

  async createCharacter(c: NewCharacter): Promise<Character> {
    if (this.encoding.encode(c.name).length >= MAX_NAME) throw new ServerError(27, CHAR_CREATE_ERRORS[27]);
    const got = this.next<{ result: number; charId: number }>("characterCreated");
    this.send(ClientMessage.MakeCharacter, encodeMakeCharacter(this.token, c, this.encoding));
    const { result, charId } = await got;
    if (result !== 0) throw new ServerError(result, CHAR_CREATE_ERRORS[result]);
    let slot = 1;
    while (this.slots.some((s) => s.slot === slot)) slot++;
    const { stats: _stats, ...look } = c;
    const made: Character = { ...look, slot, level: 1, mapId: 0, charId, equipment: Array(13).fill(0) };
    this.slots = [...this.slots, made].sort((a, b) => a.slot - b.slot);
    return made;
  }

  async deleteCharacter(charId: number, password: string): Promise<void> {
    const got = this.next<{ result: number; charId: number }>("characterDeleted", (d) => d.charId === charId);
    this.send(ClientMessage.DeleteCharacter, encodeDeleteCharacter(this.uid, charId, password, this.encoding));
    const { result } = await got;
    if (result !== 0) throw new ServerError(result, "the character was not deleted");
  }

  async enterWorld(charId: number): Promise<LoadMap> {
    const character = this.slots.find((c) => c.charId === charId);
    if (!character) throw new RangeError(`character ${charId} is not in the list`);
    const got = this.wait<LoadMap | Logout>((resolve) => {
      const offs = [this.on("loadMap", resolve as On), this.on("logout", resolve as On)];
      return () => offs.forEach((off) => off());
    });
    this.send(
      ClientMessage.SelectCharacter,
      encodeSelectCharacter(this.account, this.token, character.slot, charId, this.encoding),
    );
    const answer = await got;
    if ("text" in answer) throw new ServerError(answer.reason, answer.text);
    return answer;
  }

  async mapLoaded(): Promise<MyCharacter | undefined> {
    if (this.currentPhase !== "loading") throw Error(`mapLoaded() in phase ${this.currentPhase}`);
    const got = this.next<InWorld>("inWorld");
    this.send(
      ClientMessage.Warp,
      encodeWarp({
        charId: this.own?.charId ?? this.uid,
        serial: this.own?.serial ?? 0,
        tileX: 0,
        tileY: 0,
        type: WarpType.loaded,
        mapId: 0,
      }),
    );
    return (await got).me;
  }

  moveTo(from: Vec3, to: Vec3): void {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const len = Math.hypot(dx, dy) || 1;
    this.sendMove(ClientMessage.SetTargetPos, {
      objectId: this.id,
      current: from,
      destination: to,
      directionX: dx / len,
      directionY: dy / len,
    });
  }

  stop(at: Vec3): void {
    this.sendMove(ClientMessage.SetTargetPos, { objectId: this.id, current: at, destination: at, directionX: 0, directionY: 0 });
  }

  jump(at: Vec3): void {
    this.sendMove(ClientMessage.SetJump, { objectId: this.id, current: at, destination: at, directionX: 0, directionY: 0 });
  }

  private sendMove(id: number, m: Move): void {
    this.send(id, encodeMove(m));
  }

  setMotion(motion: number): void {
    if (this.own) this.own.sitting = motion === Motion.sit;
    this.send(ClientMessage.ChangeMotion, encodeMotion(this.id, motion));
  }

  basicAttack(target: AttackTargetRef, position: Vec3): void {
    this.sendAttack(ClientMessage.UseItem, this.weapon, [target], position);
  }

  useSkill(code: number, targets: AttackTargetRef[], position: Vec3): void {
    this.sendAttack(ClientMessage.UseSkill, code, targets, position);
  }

  private sendAttack(id: number, code: number, targets: AttackTargetRef[], position: Vec3): void {
    this.send(
      id,
      encodeAttack({
        casterId: this.id,
        code,
        hp: this.own?.stats.hp ?? 0,
        mp: this.own?.stats.mp ?? 0,
        position,
        targets: targets.map((t) => ({ objectId: t.objectId, hp: t.hp ?? 0, mp: t.mp ?? 0 })),
      }),
    );
  }

  selectTarget(objectId: number | null): void {
    this.send(objectId === null ? ClientMessage.ReleaseTarget : ClientMessage.SelectTarget, encodeEmpty(objectId ?? 0));
  }

  chat(text: string, type: number = ChatType.normal, target = ""): void {
    this.send(
      ClientMessage.Chat,
      encodeChat(this.id, type, this.own?.name ?? "", target, text, this.encoding, this.open8, this.chars),
    );
  }

  whisper(to: string, text: string): void {
    this.chat(text, ChatType.whisper, to);
  }

  revive(where: "returnPoint" | "onTheSpot" = "returnPoint"): void {
    this.send(
      ClientMessage.ProcessRequest,
      encodeProcessRequest(
        this.id,
        where === "returnPoint" ? ProcessRequest.reviveAtReturnPoint : ProcessRequest.reviveOnTheSpot,
      ),
    );
  }

  acceptResurrection(): void {
    if (this.offeredBy !== 0) this.send(ClientMessage.Resurrect, encodeAcceptResurrect(this.id, this.offeredBy));
    this.offeredBy = 0;
  }

  leaveWorld(): Promise<Character[]> {
    this.send(ClientMessage.ProcessRequest, encodeProcessRequest(0, ProcessRequest.returnToCharacterSelect));
    return this.requestCharacters();
  }

  quit(): void {
    this.send(ClientMessage.ProcessRequest, encodeProcessRequest(0, ProcessRequest.quitGame));
    this.close("quit");
  }

  protected override pingBody(): Uint8Array {
    return encodePing(this.id);
  }

  get id(): number {
    return this.own?.charId ?? this.uid;
  }

  private registerHandlers(): void {
    const handle = (id: number, fn: (r: Reader) => void): void => void this.handlers.set(id, fn);
    handle(ServerMessage.InitCharList, (r) => {
      const list = decodeCharacterList(r);
      this.uid = r.u32(8);
      this.slots = list.characters;
      this.own = undefined;
      this.currentPhase = "characterSelect";
      this.emit("characterList", list);
    });
    handle(ServerMessage.MakeCharacter, (r) =>
      this.emit("characterCreated", { result: r.i32(16), charId: r.u32(20), classId: r.i32(24) }),
    );
    handle(ServerMessage.DeleteCharacter, (r) => {
      const d = { result: r.i32(16), charId: r.u32(20) };
      if (d.result === 0) this.slots = this.slots.filter((s) => s.charId !== d.charId);
      this.emit("characterDeleted", d);
    });
    handle(ServerMessage.UserLoginPos, (r) => this.load({ ...decodeLoginPosition(r), reason: "enter" }));
    handle(ServerMessage.InitMChar, (r) => {
      const first = this.own === undefined;
      this.own = decodeMyCharacter(r);
      this.weaponSet = 0;
      this.arrive(first);
    });
    handle(ServerMessage.Warp, (r) => {
      const w = decodeWarp(r);
      if (!this.own) return;
      Object.assign(this.own, { mapId: w.mapId, tileX: w.tileX, tileY: w.tileY });
      if (w.type === WarpType.loaded) this.arrive(false);
      else this.load({ mapId: w.mapId, x: w.tileX * 25, y: w.tileY * 25, reason: "warp" });
    });
    handle(ServerMessage.CreatePlayer, (r) => this.emit("playerAppeared", decodePlayer(r, true)));
    handle(ServerMessage.CreatePlayerPresent, (r) => this.emit("playerAppeared", decodePlayer(r, false)));
    handle(ServerMessage.CreateMonster, (r) => this.emit("monsterAppeared", decodeMonster(r, true)));
    handle(ServerMessage.CreateMonsterPresent, (r) => this.emit("monsterAppeared", decodeMonster(r, false)));
    handle(ServerMessage.CreateNpc, (r) => this.emit("npcAppeared", decodeNpc(r, true)));
    handle(ServerMessage.CreateNpcPresent, (r) => this.emit("npcAppeared", decodeNpc(r, false)));
    handle(ServerMessage.DestroyMapObject, (r) => this.emit("disappeared", decodeDisappear(r)));
    handle(ServerMessage.SetTargetPos, (r) => this.emit("move", decodeMove(r)));
    handle(ServerMessage.SetJump, (r) => this.emit("jump", decodeMove(r)));
    handle(ServerMessage.ChangeMotion, (r) => this.emit("motion", decodeMotion(r)));
    handle(ServerMessage.UseItem, (r) => this.attack(decodeAttack(r, "basic")));
    handle(ServerMessage.UseSkill, (r) => this.attack(decodeAttack(r, "skill")));
    handle(ServerMessage.UpdateInjurious, (r) => {
      const { objectId, damage, hp, mp } = decodeInjurious(r);
      if (this.own?.charId === objectId) Object.assign(this.own.stats, { hp, mp });
      this.emit("damage", {
        targetId: objectId,
        sourceId: null,
        by: "effect",
        code: 0,
        outcome: "effect",
        amount: damage,
        hp,
        mp,
      });
    });
    handle(ServerMessage.UpdateHpMp, (r) => {
      const { objectId, ...vitals } = decodeVitals(r);
      if (this.own?.charId === objectId) Object.assign(this.own.stats, vitals);
      this.emit("vitals", { objectId, ...vitals });
    });
    handle(ServerMessage.UpdateEffect, (r) => {
      const change = decodeEffectChange(r);
      if (change) this.emit("effect", change);
    });
    handle(ServerMessage.DieMapObject, (r) => {
      const death = decodeDeath(r);
      const me = this.own?.charId === death.objectId;
      if (me && this.own) Object.assign(this.own, { dead: true, stats: { ...this.own.stats, hp: 0 } });
      this.emit("died", { ...death, me });
    });
    handle(ServerMessage.Resurrect, (r) => {
      const res = decodeResurrect(r);
      const me = this.own?.charId === res.charId;
      if (res.type === 3) {
        this.offeredBy = res.casterId;
        this.emit("resurrectionOffered", res);
      } else {
        if (me && res.error === 0 && this.own) {
          this.own.dead = false;
          Object.assign(this.own.stats, { hp: res.hp, mp: res.mp, exp: res.exp });
        }
        this.emit("revived", { ...res, me });
      }
    });
    handle(ServerMessage.UpdateExp, (r) => {
      const exp = decodeExp(r);
      if (this.own) this.own.stats.exp = exp.total;
      this.emit("exp", exp);
    });
    handle(ServerMessage.UpdateLevel, (r) => {
      if (r.u32(8) !== this.own?.charId) return;
      const up = decodeLevelUp(r);
      if (this.own) Object.assign(this.own.stats, up);
      this.emit("levelUp", up);
    });
    handle(ServerMessage.UpdateCharUi, (r) => {
      const stats = decodeStats(r);
      if (this.own) this.own.stats = stats;
      this.emit("stats", stats);
    });
    handle(ServerMessage.UpdateSkillBook, (r) => {
      const book = decodeSkillBook(r);
      if (this.own && book.error === 0) {
        this.own.skills = book.skills;
        this.own.stats.skillPoints = book.skillPoints;
      }
      this.emit("skillBook", book);
    });
    handle(ServerMessage.InitInventory, (r) => this.emit("inventory", decodeInventory(r)));
    handle(ServerMessage.UpdateItem, (r) => {
      const change = decodeItemChange(r);
      if (this.own && change.error === 0) this.wear(change);
      this.emit("itemChange", change);
    });
    handle(OPEN_TEXT, (r) => {
      this.open8 = true;
      this.chars = Math.max(63, r.u32(16));
      this.fights = r.size >= 24 && !!(r.u32(20) & 1);
    });
    handle(ServerMessage.Chat, (r) => this.emit("chat", decodeChat(r)));
    handle(ServerMessage.Announce, (r) => this.emit("announce", decodeAnnounce(r)));
    handle(ServerMessage.ReceiveErrorCode, (r) => this.emit("requestFailed", decodeRequestFailed(r)));
    handle(ServerMessage.Logout, (r) => {
      const reason = r.u8(4);
      this.emit("logout", { reason, text: LOGOUT_REASONS[reason] ?? `reason ${reason}` });
    });
  }

  private load(at: LoadMap): void {
    this.currentPhase = "loading";
    this.emit("loadMap", at);
  }

  private arrive(first: boolean): void {
    this.currentPhase = "inWorld";
    this.emit("inWorld", { me: this.own, first } satisfies InWorld);
  }

  private attack(a: Attack): void {
    const own = this.own;
    if (own?.charId === a.casterId) Object.assign(own.stats, { hp: a.casterHp, mp: a.casterMp });
    this.emit("attack", a);
    if (a.error !== 0) return;
    for (const t of a.targets) {
      if (t.outcome === "none") continue;
      if (own?.charId === t.objectId) Object.assign(own.stats, { hp: t.hp, mp: t.mp });
      this.emit("damage", {
        targetId: t.objectId,
        sourceId: a.casterId,
        by: a.kind,
        code: a.code,
        outcome: t.outcome,
        amount: t.value,
        hp: t.hp,
        mp: t.mp,
      });
    }
  }

  private wear(c: ItemChange): void {
    const own = this.own!;
    if (c.op <= 1) {
      if (c.charId === own.charId) this.weaponSet = c.op;
    } else {
      for (const place of c.op === 3 ? [c.from, c.to] : [c.to]) {
        if (place.ownerId === own.charId && place.container === EQUIPMENT_CONTAINER && place.slot < own.equipment.length) {
          own.equipment[place.slot] = place.item;
        }
      }
    }
  }
}

export interface AttackTargetRef {
  objectId: number;
  hp?: number;
  mp?: number;
}
