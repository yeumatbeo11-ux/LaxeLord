export const SOUND_CLICK = 17001;
const SOUND_STEP = 17046;
export const SOUND_ERROR = 17059;
const SOUND_SLOT = 17007;
const SOUND_ALERT = 17008;

export const EVENT_SOUNDS: Partial<Record<string, number>> = { login: 17004, createChar: 17006, selectChar: 17009 };
export const ERROR_EVENTS = new Set(["login", "createChar", "deleteChar"]);

export function clickSounds(target: EventTarget | null): number[] {
  const b = target instanceof Element ? target.closest("button") : null;
  return b
    ? b.matches(".lx-select .lx-slot[role=radio]")
      ? [SOUND_SLOT]
      : b.matches(".lx-select [role=alertdialog] button")
        ? [SOUND_CLICK, SOUND_ALERT]
        : b.matches(".lx-create .lx-step")
          ? [SOUND_CLICK, SOUND_STEP]
          : [SOUND_CLICK]
    : [];
}
