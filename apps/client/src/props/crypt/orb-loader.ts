/* eslint-disable @typescript-eslint/no-explicit-any */
import type { SoulOrb } from './soul-orb.js';
import type { CryptMessage, CryptStage, Point } from './stage.js';

export function createCryptOrb(stage: CryptStage): {
  receive(message: CryptMessage, at: number): void;
  frame(now: number, self: Point): void;
  owns(kind: string): boolean;
  show(visible: boolean): void;
  dispose(): void;
} {
  let orb: SoulOrb | null = null;
  let loading = false;
  let disposed = false;
  let visible = false;
  const hasOrb = (message: any): boolean =>
    message.t === 'object' ? message.object.kind === 'orb' : message.t === 'state' && message.state.objects.some((o: any) => o.kind === 'orb');
  const load = (): void => {
    if (loading || disposed) return;
    loading = true;
    import('./soul-orb.js')
      .then((module) => {
        if (disposed) return;
        orb = new module.SoulOrb(stage);
        orb.show(visible);
        orb.state(performance.now());
      })
      .catch((error) => {
        loading = false;
        console.warn('crypt: no orb', error);
      });
  };
  return {
    receive(message, at) {
      if (hasOrb(message)) load();
      orb?.receive(message as any, at);
    },
    frame(now, self) {
      orb?.frame(now, self);
    },
    owns: (kind) => kind === 'orb',
    show(next) {
      visible = next;
      orb?.show(next);
    },
    dispose() {
      disposed = true;
      orb?.dispose();
      orb = null;
    },
  };
}
