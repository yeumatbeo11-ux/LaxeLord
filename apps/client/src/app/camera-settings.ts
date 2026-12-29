const CAMERA_KEY = "laxe.camera";

const cameraStorage = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

export interface CameraChoices {
  invertX: boolean;
  invertY: boolean;
  edge: boolean;
}

export class CameraSettings {
  store: Storage | null;
  now: CameraChoices = { invertX: false, invertY: false, edge: true };

  constructor(store: Storage | null = cameraStorage()) {
    this.store = store;
    try {
      const saved = JSON.parse(store?.getItem(CAMERA_KEY) ?? "null") as Partial<CameraChoices> & { v?: number } | null;
      this.now.invertX = saved?.v === 2 && saved.invertX === true;
      this.now.invertY = saved?.invertY === true;
      this.now.edge = saved?.edge !== false;
    } catch {
    }
  }

  get(key: keyof CameraChoices): boolean {
    return this.now[key];
  }

  set(key: keyof CameraChoices, on: boolean): void {
    this.now[key] = on;
    try {
      this.store?.setItem(CAMERA_KEY, JSON.stringify({ v: 2, ...this.now, edge: this.now.edge ? undefined : false }));
    } catch {
    }
  }

  turn = (dx: number, dy: number): [number, number] => [this.now.invertX ? -dx : dx, this.now.invertY ? -dy : dy];
}
