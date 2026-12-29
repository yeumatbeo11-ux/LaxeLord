import type { UI_TEXTS } from "./texts.js";
import type { Figures } from "./figures.js";
import type { ClassBase } from "./class-base.js";
import type { Slot } from "../session/session.js";

export type UiText = { readonly [K in keyof typeof UI_TEXTS]: string };
export type { ClassBase };

export type UiEvent =
  | { t: "login"; account: string; password: string }
  | { t: "back" }
  | { t: "openCreate" }
  | { t: "pickClass"; classId: number }
  | {
      t: "createChar";
      name: string;
      classId: number;
      stats: number[];
      gender: number;
      face: number;
      hairStyle: number;
      hairColor: number;
      eye: number;
      bodySize: number;
    }
  | { t: "deleteChar"; charId: number; password: string }
  | { t: "selectChar"; charId: number }
  | { t: "logout"; toCharSelect: boolean }
  | { t: "chat"; text: string }
  | { t: "quickSlot"; index: number }
  | { t: "markSkill"; index: number }
  | { t: "jump" }
  | { t: "interact"; held: boolean }
  | { t: "attack" }
  | { t: "nextTarget" }
  | { t: "revive" };

export interface UiContext {
  text: UiText;
  fits: (text: string, max: number) => boolean;
  classInfo?: (classId: number) => ClassBase | undefined;
  install?: () => HTMLElement;
  figures: Figures;
  openAccount: (account: string) => Promise<void>;
  emit: (event: UiEvent) => void;
}

export interface Screen<S> {
  el: HTMLElement;
  update(state: S): void;
  close?(): void;
}

export interface LoginState {
  error?: string;
}
export interface CharSelectState {
  chars: Slot[];
  error?: string;
}
export interface CharCreateState {
  base?: number[];
  error?: string;
}
export interface LoadingState {
  label: string;
  mapId?: number;
}
