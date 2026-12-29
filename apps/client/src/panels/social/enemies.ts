import { namespace } from "../../i18n/i18n.js";
import type { Frame } from "@laxelore/protocol/framing.js";
import { Reader } from "@laxelore/protocol/reader.js";
import { decodeMyCharacter } from "@laxelore/protocol/wire.js";
import { pkState } from "../../game/pk.js";
import { SocialWriter } from "./protocol.js";
import { enemyTextDefaults } from "./texts.js";

export const enemyText = namespace("enemies", enemyTextDefaults);

const INIT_CHAR = 31021;
const PLAYER_SEEN = [33501, 33507];
const ENEMY_CHANGE = 34048;
const ENEMY_LIST = 34049;
const REQUEST = 34017;
const PK_ZONE = 48174;
const ADD_ENEMY = 3150;
const REMOVE_ENEMY = 3151;
const CHANGE_ADDED = 1;
const CHANGE_REMOVED = 2;
const ERROR_ALREADY = 1300;
const ENEMY_STRIDE = 33;
const NAME_LENGTH = 20;
const MAX_ENEMIES = 25;
const JSON_AT = 12;

export type Enemy = {
  key: number;
  name: string;
  classId: number;
  mapId: number;
  level: number;
};

const list = (): Enemy[] => pkState.list as Enemy[];

export interface EnemiesOwner {
  say(text: string): void;
  toast(text: string): void;
  send(message: Frame): void;
}

export const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export const readEnemy = (r: Reader, at: number): Enemy => ({
  key: r.u32(at),
  name: r.text(at + 4, NAME_LENGTH),
  classId: r.u8(at + 24),
  mapId: r.u16(at + 25),
  level: r.i16(at + 27),
});

export function parsePkZone({ body }: Frame): boolean | null {
  try {
    const data = JSON.parse(new TextDecoder().decode(body.subarray(JSON_AT)));
    return data?.t === "pk" ? data.map === true : null;
  } catch {
    return null;
  }
}

export const enemies = new (class {
  #owner: EnemiesOwner | null = null;
  #myName = "";
  #writer = new SocialWriter();

  get on(): boolean {
    return pkState.zone !== null;
  }

  get list(): Enemy[] {
    return list();
  }

  find(name: string): Enemy | undefined {
    return list().find((enemy) => sameName(enemy.name, name));
  }

  begin(owner: EnemiesOwner): void {
    this.#owner = owner;
    this.#myName = "";
    [pkState.zone, pkState.list, pkState.fightable] = [null, [], () => false];
    pkState.seen.clear();
  }

  receive(message: Frame): boolean {
    if (message.id === PK_ZONE) {
      const zone = parsePkZone(message);
      return zone !== null && ((pkState.zone = zone), true);
    }
    if (
      message.id !== INIT_CHAR &&
      !PLAYER_SEEN.includes(message.id) &&
      message.id !== ENEMY_LIST &&
      message.id !== ENEMY_CHANGE &&
      message.id !== REQUEST
    ) {
      return false;
    }
    const r = new Reader(message);
    try {
      if (message.id === INIT_CHAR) {
        this.#writer.objectId = r.u32(8);
        this.#myName = decodeMyCharacter(r).name;
        return false;
      }
      if (message.id === ENEMY_LIST) pkState.list = r.list(20, Math.min(r.u32(16), MAX_ENEMIES), ENEMY_STRIDE, (at) => readEnemy(r, at));
      else if (message.id === ENEMY_CHANGE) this.#changed(r.u32(16), readEnemy(r, 20));
      else if (message.id === REQUEST) this.#answered(r);
      else {
        pkState.seen.set(r.u32(60), r.u32(952));
        return false;
      }
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      return false;
    }
    return true;
  }

  #changed(change: number, enemy: Enemy): void {
    if (change === CHANGE_ADDED || change === CHANGE_REMOVED) {
      pkState.list = list().filter((other) => other.key !== enemy.key);
      if (change === CHANGE_ADDED) pkState.list.push(enemy);
      if (this.on) this.#owner?.say(enemyText(change === CHANGE_ADDED ? "added" : "removed", { name: enemy.name }));
    }
  }

  #answered(r: Reader): void {
    const error = r.u32(16);
    const subtype = r.u32(20);
    if (this.on && error !== 0 && (subtype === ADD_ENEMY || subtype === REMOVE_ENEMY)) {
      this.#tell(enemyText(error === ERROR_ALREADY ? "already" : "notFound", { name: r.text(60, 28) }));
    }
  }

  #tell(text: string): void {
    this.#owner?.say(text);
    this.#owner?.toast(text);
  }

  add(name: string): boolean {
    const trimmed = name.trim();
    if (!trimmed) return false;
    const problem = sameName(trimmed, this.#myName)
      ? enemyText("self")
      : this.find(trimmed)
        ? enemyText("already", { name: trimmed })
        : pkState.list.length >= MAX_ENEMIES
          ? enemyText("limit")
          : null;
    if (problem) {
      this.#owner?.toast(problem);
      return false;
    }
    this.#owner?.send(this.#writer.request(ADD_ENEMY, { nameB: trimmed }));
    return true;
  }

  remove(enemy: Enemy): void {
    this.#owner?.send(this.#writer.request(REMOVE_ENEMY, { keyB: enemy.key, nameB: enemy.name }));
  }

  typed(text: string): boolean {
    const [, name] = /^\s*\/enemy(?:\s+(.*))?$/is.exec(text) ?? [null, null];
    if (name === null || !this.on) return false;
    if (name?.trim()) this.add(name);
    else this.#owner?.say(enemyText("help"));
    return true;
  }

  choices(name: string): [string, () => void][] {
    if (!this.on) return [];
    const enemy = this.find(name);
    return [enemy ? [enemyText("remove"), () => this.remove(enemy)] : [enemyText("add"), () => void this.add(name)]];
  }

  set fightable(test: (id: number) => boolean) {
    pkState.fightable = test;
  }
})();
