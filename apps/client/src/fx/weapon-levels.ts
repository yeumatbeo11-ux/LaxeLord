import { splitFrame } from '@laxelore/protocol/frames.js';
import { Reader } from '@laxelore/protocol/reader.js';
import { ServerMessage } from '@laxelore/protocol/ids.js';

const SLOTS = 13;
const SLOT_SIZE = 64;
const LEVEL_AT = 8;
const SELF_EQUIP_AT = 493;
const OTHER_EQUIP_AT = 120;
const OTHER_ID_AT = 60;
const CHANGES = [20, 97];
const CHANGE_KIND = 8;
const CHANGE_SLOT = 12;
const CHANGE_ITEM = 13;
const KIND_EQUIP = 3;
const ACTION_MAX_IGNORED = 2;
const ACTION_IGNORED = 9;
const MAX_KNOWN = 400;

export class WeaponLevels {
  of = new Map<number, Uint8Array>();
  own = 0;

  receive(bytes: Uint8Array): void {
    const id = bytes.length < 4 ? 0 : new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true);
    if (
      id !== ServerMessage.InitMChar &&
      id !== ServerMessage.CreatePlayer &&
      id !== ServerMessage.CreatePlayerPresent &&
      id !== ServerMessage.UpdateItem
    ) {
      return;
    }
    const reader = new Reader(splitFrame(bytes));
    try {
      if (id === ServerMessage.UpdateItem) this.change(reader);
      else if (id === ServerMessage.InitMChar) this.wears((this.own = reader.u32(8)), reader, SELF_EQUIP_AT);
      else this.wears(reader.u32(OTHER_ID_AT), reader, OTHER_EQUIP_AT);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
  }

  level(id: number, slot: number): number {
    return this.of.get(id)?.[slot] ?? 0;
  }

  wears(id: number, reader: Reader, at: number): void {
    const levels = new Uint8Array(SLOTS);
    for (let slot = 0; slot < SLOTS; slot++) {
      if (reader.u32(at + slot * SLOT_SIZE)) levels[slot] = reader.u8(at + slot * SLOT_SIZE + LEVEL_AT);
    }
    this.of.delete(id);
    this.of.set(id, levels);
    if (this.of.size > MAX_KNOWN) {
      for (const known of this.of.keys()) {
        if (known !== this.own) {
          this.of.delete(known);
          break;
        }
      }
    }
  }

  change(reader: Reader): void {
    const action = reader.u16(16);
    const levels = this.of.get(reader.u32(8));
    if (!levels || reader.i16(18) !== 0 || action <= ACTION_MAX_IGNORED || action === ACTION_IGNORED) return;
    for (const at of CHANGES) {
      const slot = reader.u8(at + CHANGE_SLOT);
      if (reader.u32(at + CHANGE_KIND) === KIND_EQUIP && slot < SLOTS) {
        levels[slot] = reader.u32(at + CHANGE_ITEM) ? reader.u8(at + CHANGE_ITEM + LEVEL_AT) : 0;
      }
    }
  }
}
