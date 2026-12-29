import { AnimationClip, AnimationMixer, LoopOnce, LoopRepeat } from "three";
import type { AnimationAction, Object3D } from "three";
import { emoteByCode } from "../../data/emotes.js";

export type AnimName =
  | "idle"
  | "walk"
  | "run"
  | "attack"
  | "skill"
  | "hit"
  | "die"
  | "dead"
  | "sit"
  | "gather"
  | "rise"
  | "appear"
  | "jump"
  | "emote";

export interface AnimRequest {
  anim: AnimName;
  animSeq: number;
  animStartMs: number;
  animRate?: number;
}

const LOOPING = new Set<string>([`idle`, `walk`, `run`]);
const SIT_LOOP_SEQ = 3072;

const FALLBACK: Record<AnimName, number[]> = {
  idle: [1, 19, 12],
  walk: [6, 27, 20, 8, 35],
  run: [8, 35, 28, 6, 27],
  attack: [13, 1801, 2601],
  skill: [21, 13, 11702, 1801],
  hit: [10, 5002],
  die: [16, 7, 8],
  dead: [16, 7, 8],
  sit: [],
  gather: [10],
  rise: [10],
  appear: [],
  jump: [36],
  emote: [],
};

const GATHER = { low: 0.4, high: 0.6 };
const GATHER_IN_MS = 450;
const GATHER_CYCLE_MS = 1800;
const RISE_MS = 450;

function gatherCurve(anim: string, ms: number): number {
  const { low, high } = GATHER;
  if (anim === `rise`) return high + (1 - high) * Math.min(1, ms / RISE_MS);
  return ms < GATHER_IN_MS
    ? (low * Math.max(0, ms)) / GATHER_IN_MS
    : low + ((high - low) * (1 - Math.cos(((ms - GATHER_IN_MS) / GATHER_CYCLE_MS) * 2 * Math.PI))) / 2;
}

interface Playing {
  action: AnimationAction;
  request: AnimRequest;
  startMs: number;
  clip: AnimationClip;
  loops: boolean;
  second: boolean;
  exact: boolean;
}

export class Animator {
  clips: Map<number, AnimationClip>;
  mixer: AnimationMixer;
  actions = new Map<string, AnimationAction>();
  current: Playing | null = null;
  fading: { action: AnimationAction; from: number }[] = [];
  fadeStart = -Infinity;

  constructor(root: Object3D, clips: Map<number, AnimationClip>) {
    this.clips = clips;
    this.mixer = new AnimationMixer(root);
  }

  get playing(): { clip: AnimationClip; time: number; weight: number } | null {
    const now = this.current;
    return now && { clip: now.clip, time: now.action.time, weight: now.action.getEffectiveWeight() };
  }

  update(request: AnimRequest, nowMs: number): void {
    const now = this.current;
    if (
      !now ||
      now.request.animSeq !== request.animSeq ||
      now.request.animStartMs !== request.animStartMs ||
      now.request.anim !== request.anim ||
      (!now.exact && this.clips.has(request.animSeq))
    ) {
      this.change(request, nowMs);
    }
    if (!this.current) return;
    const {
      action,
      clip,
      loops,
      request: { anim },
    } = this.current;
    const rate = this.current.request.animRate ?? 1;
    const t = Math.max(0, (nowMs - this.current.startMs) / 1000) * rate;
    action.time =
      clip.duration <= 0
        ? 0
        : anim === `gather` || anim === `rise`
          ? gatherCurve(anim, t * 1000) * clip.duration
          : loops
            ? t % clip.duration
            : rate < 0
              ? Math.max(0, clip.duration + t)
              : Math.min(t, clip.duration);
    const fade = Math.min(1, Math.max(0, (nowMs - this.fadeStart) / 150));
    action.setEffectiveWeight(this.fading.length ? fade : 1);
    for (const old of this.fading) old.action.setEffectiveWeight(old.from * (1 - fade));
    this.mixer.update(0);
    if (fade >= 1 && this.fading.length) {
      for (const old of this.fading) old.action.stop();
      this.fading.length = 0;
    }
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.mixer.getRoot());
  }

  change(request: AnimRequest, nowMs: number): void {
    const clip = this.find(request);
    const exact = this.clips.has(request.animSeq);
    const now = this.current;
    if (!clip) return;
    const loops =
      LOOPING.has(request.anim) ||
      (request.anim === `sit` && request.animSeq === SIT_LOOP_SEQ) ||
      (request.anim === `emote` && !!emoteByCode(request.animSeq)?.loops);
    if ((now && now.clip === clip && now.loops && loops) || (now && now.clip === clip && now.request.animStartMs === request.animStartMs)) {
      now.request = { ...request };
      now.exact = exact;
      return;
    }
    const second = now?.clip === clip && !now.second;
    const action = this.action(clip, second, loops);
    for (let i = this.fading.length - 1; i >= 0; i--) if (this.fading[i]!.action === action) this.fading.splice(i, 1);
    if (now && now.action !== action) this.fading.push({ action: now.action, from: now.action.getEffectiveWeight() });
    for (const old of this.fading) old.from = old.action.getEffectiveWeight();
    this.fadeStart = now ? nowMs : -Infinity;
    action.reset().play();
    this.current = { action, request: { ...request }, startMs: request.animStartMs, clip, loops, second, exact };
  }

  find(request: AnimRequest): AnimationClip | undefined {
    const exact = this.clips.get(request.animSeq);
    if (exact) return exact;
    for (const seq of [...FALLBACK[request.anim], ...FALLBACK.idle]) {
      const clip = this.clips.get(seq);
      if (clip) return clip;
    }
    return this.clips.values().next().value;
  }

  action(clip: AnimationClip, second: boolean, loops: boolean): AnimationAction {
    const key = `${clip.uuid}${second}`;
    let action = this.actions.get(key);
    if (!action) {
      action = this.mixer.clipAction(second ? new AnimationClip(clip.name, clip.duration, clip.tracks) : clip);
      this.actions.set(key, action);
    }
    action.setLoop(loops ? LoopRepeat : LoopOnce, loops ? Infinity : 1);
    action.clampWhenFinished = true;
    return action;
  }
}
