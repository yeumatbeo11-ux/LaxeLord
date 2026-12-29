/* eslint-disable @typescript-eslint/no-explicit-any */
import type { CryptMessage } from '../../host/crypt-protocol.js';

export type { CryptMessage };

export interface Point {
  x: number;
  y: number;
}

export interface CryptThing {
  id: string;
  kind: string;
  x: number;
  y: number;
  radius: number;
  usable?: boolean;
  state?: string;
  endsAt?: number;
  [key: string]: any;
}

export interface CryptScene {
  at(fx: number, x: number, y: number, size?: number, z?: number): void;
  hold(key: string, fx: number, size: number, at: { x: number; y: number; z: number }): void;
  release(key: string): void;
  lamp(key: string, x: number, y: number, z: number, color: unknown, radius: number): void;
  dropLamp(key: string): void;
  ring(key: string, x: number, y: number, size: number, color: string, pulse?: boolean): void;
  dropRing(key: string): void;
  [key: string]: any;
}

export interface CryptStage {
  d: {
    el: HTMLElement;
    o: { game: any; walkTo(to: Point, radius: number, then: () => void): void; [key: string]: any };
    clock: { local(serverMs: number): number; [key: string]: any };
    send(message: Record<string, unknown>): void;
    [key: string]: any;
  };
  run: {
    inside: boolean;
    things: Map<string, CryptThing>;
    boss?: { key: string; objectId: number; [key: string]: any } | null;
    [key: string]: any;
  };
  scene: CryptScene | null | undefined;
  me: number | undefined;
  calm: boolean;
  sound(id: number, x: number, y: number, volume?: number): void;
  [key: string]: any;
}
