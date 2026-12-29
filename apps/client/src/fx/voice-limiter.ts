const SAME_KIND = 2;
const TOTAL = 6;
const BONUS = 1;
const QUIET_TOTAL = 2;
const REPEAT_S = 0.12;
const VOICE_S = 0.35;

interface VoiceSlot {
  at: number;
  kind: number;
  id: number;
}

export class VoiceLimiter {
  voices: VoiceSlot[] = Array.from({ length: 7 }, () => ({ at: -Infinity, kind: -1, id: 0 }));

  admit(kind: number, id: number, now: number, quiet: boolean, bonus: boolean): boolean {
    let busy = 0;
    let sameKind = 0;
    let free: VoiceSlot | null = null;
    for (const voice of this.voices) {
      const age = now - voice.at;
      if (age >= VOICE_S || age < 0) free ??= voice;
      else {
        if (voice.id === id && age < REPEAT_S) return false;
        busy++;
        if (voice.kind === kind) sameKind++;
      }
    }
    const extra = bonus ? BONUS : 0;
    if (!free || busy >= (quiet ? QUIET_TOTAL : TOTAL) + extra || sameKind >= (quiet ? 1 : SAME_KIND) + extra) {
      return false;
    }
    free.at = now;
    free.kind = kind;
    free.id = id;
    return true;
  }

  clear(): void {
    for (const voice of this.voices) voice.at = -Infinity;
  }
}
