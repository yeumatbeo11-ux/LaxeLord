import { BufferCache } from "./buffer-cache.js";
import { splitSteps, type Step } from "./steps.js";
import { SOUND_CLICK, VOICE_PARTS } from "./sound-ids.js";

type Format = "ogg" | "m4a";
type Part = [start: number, length: number];
export type SoundBus = "effects" | "ui";

export interface SoundSettings {
  master: number;
  music: number;
  effects: number;
  ui: number;
  muted: boolean;
}

export interface SoundManifest {
  parts: Record<Format, Record<number, Part>>;
  music: Record<string, number>;
}

export interface Sound {
  settings: SoundSettings;
  readonly unlocked: boolean;
  load(manifest: SoundManifest): void;
  music(track: string | number | null): void;
  ui(id: "click" | number): void;
  set(changes: Partial<SoundSettings>): void;
  onChange(listener: () => void): () => void;
  more(url: string, parts: Record<Format, Record<number, Part>>): void;
  has(id: number): boolean;
  play(id: number, volume: number, distance: number, pan: number, bus?: SoundBus): void;
  paw(id: number, step: Step, volume: number, distance: number, pan: number): void;
  steady(id: number, volume: number, distance: number, pan: number, loop: [start: number, end: number]): void;
  voice(id: number, distance: number, pan: number): void;
  dispose(): void;
}

const STORAGE_KEY = "laxelore.sound";
const VOICES = 20;
const NEAR = 120;
const FAR = 900;
const MUSIC_FADE_S = 0.8;
const DEFAULTS: SoundSettings = { master: 0.8, music: 0.5, effects: 0.8, ui: 0.8, muted: false };
const LEVELS = ["master", "music", "effects", "ui"] as const;

function loadSettings(store: Storage | null): SoundSettings {
  const settings = { ...DEFAULTS };
  try {
    const saved = JSON.parse(store?.getItem(STORAGE_KEY) ?? "{}");
    for (const key of LEVELS) {
      const value = saved?.[key];
      if (typeof value == "number" && Number.isFinite(value)) settings[key] = Math.min(1, Math.max(0, value));
    }
    if (typeof saved?.muted == "boolean") settings.muted = saved.muted;
  } catch {
  }
  return settings;
}

export function distanceVolume(distance: number): number {
  if (distance <= NEAR) return 1;
  if (distance >= FAR) return 0;
  const k = 1 - (distance - NEAR) / 780;
  return k * k;
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const STEADY_FADE_S = 0.18;
const STEADY_KEEP_MS = 1500;
const MAX_VOICES = 3;
const VOICE_GAP_S = 0.6;
const VOICE_LATE_S = 1;
const VOICE_VOLUME = 0.8;

interface Channel {
  gain: GainNode;
  pan: StereoPannerNode;
  source: AudioBufferSourceNode | null;
  started: number;
  sound: number;
}

interface Steady {
  gain: GainNode;
  pan: StereoPannerNode;
  source: AudioBufferSourceNode;
  timer: number;
}

interface Pack {
  url: string;
  parts: Record<Format, Record<number, Part>>;
  bytes: ArrayBuffer | null;
  loading: boolean;
}

export function createSound(base: string): Sound {
  const settings = loadSettings(storage());
  let manifest: SoundManifest | null = null;
  let ctx: AudioContext | null = null;
  let sfx: ArrayBuffer | null = null;
  let format: Format = "ogg";
  let fetching = false;
  let disposed = false;
  let master!: GainNode;
  let musicGain!: GainNode;
  let musicFade!: GainNode;
  const buses = {} as Record<SoundBus, GainNode>;
  let voices: Promise<ArrayBuffer | null> | null = null;
  const speaking: number[] = [];
  let player: HTMLAudioElement | null = null;
  let wanted: string | number | null = null;
  let playing = 0;
  let loaded = 0;
  let musicTimer = 0;
  const listeners = new Set<() => void>();
  const channels: Channel[] = [];
  const pawChannels: Channel[] = [];
  const steps = new Map<number, { clear: AudioBuffer[]; dull: AudioBuffer[] } | null>();
  const cache = new BufferCache();
  const lastPlayed = new Map<number, number>();
  const packs: Pack[] = [];
  const steadies = new Map<number, Steady>();

  function applyLevels(): void {
    if (!ctx) return;
    const now = ctx.currentTime;
    master.gain.setTargetAtTime(settings.muted ? 0 : settings.master, now, 0.02);
    musicGain.gain.setTargetAtTime(settings.music, now, 0.02);
    buses.effects.gain.setTargetAtTime(settings.effects, now, 0.02);
    buses.ui.gain.setTargetAtTime(settings.ui, now, 0.02);
    if (player) player.muted = settings.muted;
  }

  function start(): void {
    ctx = new AudioContext({ latencyHint: "interactive" });
    const gain = (to: AudioNode): GainNode => {
      const node = ctx!.createGain();
      node.connect(to);
      return node;
    };
    master = gain(ctx.destination);
    musicGain = gain(master);
    musicFade = gain(musicGain);
    buses.effects = gain(master);
    buses.ui = gain(master);
    master.gain.value = settings.muted ? 0 : settings.master;
    musicGain.gain.value = settings.music;
    buses.effects.gain.value = settings.effects;
    buses.ui.gain.value = settings.ui;
    for (let i = 0; i < VOICES + 8; i++) {
      const pan = ctx.createStereoPanner();
      const g = ctx.createGain();
      g.connect(pan);
      pan.connect(buses.effects);
      (i < VOICES ? channels : pawChannels).push({ gain: g, pan, source: null, started: 0, sound: 0 });
    }
    player = new Audio();
    player.loop = true;
    player.preload = "auto";
    player.muted = settings.muted;
    format = player.canPlayType('audio/ogg; codecs="opus"') ? "ogg" : "m4a";
    ctx.createMediaElementSource(player).connect(musicFade);
  }

  async function fetchSfx(): Promise<void> {
    if (fetching || sfx || !manifest || !ctx) return;
    fetching = true;
    try {
      const response = await fetch(`${base}sfx.${format}.bin`);
      if (!response.ok) throw Error(`sounds: ${response.status}`);
      const bytes = await response.arrayBuffer();
      if (format === "ogg" && !(await decodeId(bytes, SOUND_CLICK))) {
        format = "m4a";
        fetching = false;
        cache.clear();
        return await fetchSfx();
      }
      sfx = bytes;
    } catch (error) {
      console.warn("fx: no sounds", error);
    }
    fetching = false;
    fetchPacks();
  }

  function fetchPacks(): void {
    if (!sfx) return;
    for (const pack of packs) {
      if (pack.bytes || pack.loading) continue;
      pack.loading = true;
      fetch(`${pack.url}.${format}.bin`)
        .then((response) => {
          if (!response.ok) throw Error(`${pack.url}: ${response.status}`);
          return response.arrayBuffer();
        })
        .then(
          (bytes) => {
            pack.bytes = bytes;
          },
          (error: unknown) => {
            console.warn("fx: sounds", error);
          },
        )
        .finally(() => {
          pack.loading = false;
        });
    }
  }

  function find(id: number): { bytes: ArrayBuffer; part: Part } | null {
    const part = manifest?.parts[format][id];
    if (part) return sfx && { bytes: sfx, part };
    for (const pack of packs) {
      const found = pack.bytes && pack.parts[format][id];
      if (found) return { bytes: pack.bytes!, part: found };
    }
    return null;
  }

  async function decodeId(
    bytes: ArrayBuffer,
    id: number,
    parts: Record<number, Part> | undefined = manifest?.parts[format],
  ): Promise<AudioBuffer | null> {
    const part = parts?.[id];
    return part ? decode(bytes, part) : null;
  }

  async function decode(bytes: ArrayBuffer, part: Part): Promise<AudioBuffer | null> {
    if (!ctx) return null;
    try {
      return await ctx.decodeAudioData(bytes.slice(part[0], part[0] + part[1]));
    } catch {
      return null;
    }
  }

  async function fetchVoices(): Promise<ArrayBuffer | null> {
    try {
      const response = await fetch(`${base}voices.${format}.bin`);
      if (!response.ok) throw Error(`voices: ${response.status}`);
      return await response.arrayBuffer();
    } catch (error) {
      console.warn("fx: no voices", error);
      voices = null;
      return null;
    }
  }

  function playOn(buffer: AudioBuffer, id: number, volume: number, pan: number, bus: SoundBus): void {
    let channel = channels[0]!;
    for (const c of channels) {
      if (!c.source) {
        channel = c;
        break;
      }
      if (c.started < channel.started) channel = c;
    }
    if (channel.source) {
      channel.source.onended = null;
      channel.source.stop();
      channel.source.disconnect();
    }
    startOn(channel, buffer, id, volume, pan, bus);
  }

  function startOn(
    channel: Channel,
    buffer: AudioBuffer,
    id: number,
    volume: number,
    pan: number,
    bus: SoundBus,
    rate = 1,
    wait = 0,
  ): void {
    const now = ctx!.currentTime;
    const source = ctx!.createBufferSource();
    source.buffer = buffer;
    source.connect(channel.gain);
    if (rate !== 1) source.playbackRate.value = rate;
    channel.gain.gain.value = volume;
    channel.pan.pan.value = pan;
    channel.pan.disconnect();
    channel.pan.connect(buses[bus]);
    channel.source = source;
    channel.started = now;
    channel.sound = id;
    source.onended = () => {
      source.disconnect();
      if (channel.source === source) channel.source = null;
    };
    if (wait > 0) source.start(now + wait);
    else source.start();
  }

  function stopSteady(id: number, steady: Steady): void {
    steadies.delete(id);
    window.clearTimeout(steady.timer);
    steady.gain.gain.setTargetAtTime(0, ctx!.currentTime, STEADY_FADE_S);
    steady.source.stop(ctx!.currentTime + STEADY_FADE_S * 5);
    steady.source.onended = () => {
      steady.source.disconnect();
      steady.gain.disconnect();
      steady.pan.disconnect();
    };
  }

  function updateMusic(): void {
    if (!ctx || !player || !manifest) return;
    const track =
      wanted === null || settings.music === 0
        ? 0
        : (manifest.music[String(wanted)] ?? (typeof wanted == "number" && wanted < 4e4 ? wanted : 0));
    if (track === playing) return;
    const now = ctx.currentTime;
    const was = playing;
    playing = track;
    musicFade.gain.cancelScheduledValues(now);
    musicFade.gain.setValueAtTime(musicFade.gain.value, now);
    musicFade.gain.linearRampToValueAtTime(0, now + (was ? MUSIC_FADE_S : 0));
    window.clearTimeout(musicTimer);
    musicTimer = window.setTimeout(
      () => {
        if (!ctx || !player || disposed) return;
        if (!track) {
          player.pause();
          if (settings.music === 0 && loaded) {
            loaded = 0;
            player.removeAttribute("src");
            player.load();
          }
          return;
        }
        if (loaded !== track) {
          loaded = track;
          player.src = `${base}music_${track}.${format}`;
        }
        const at = ctx.currentTime;
        musicFade.gain.cancelScheduledValues(at);
        musicFade.gain.setValueAtTime(0, at);
        musicFade.gain.linearRampToValueAtTime(1, at + MUSIC_FADE_S);
        if (!document.hidden) {
          player.play().catch(() => {
            playing = 0;
          });
        }
      },
      was ? MUSIC_FADE_S * 1e3 : 0,
    );
  }

  const unlock = (): void => {
    if (disposed) return;
    if (!ctx) {
      try {
        start();
      } catch (error) {
        console.warn("fx: no WebAudio", error);
        stopListening();
        return;
      }
    }
    if (ctx!.state !== "running" && !document.hidden) ctx!.resume().catch(() => undefined);
    void fetchSfx();
    fetchPacks();
    updateMusic();
    if (playing && player?.paused && player.src && !document.hidden) player.play().catch(() => undefined);
  };
  const onVisibility = (): void => {
    if (!ctx) return;
    if (document.hidden) {
      player?.pause();
      void ctx.suspend();
    } else {
      ctx.resume().catch(() => undefined);
      if (playing && player?.src) player.play().catch(() => undefined);
    }
  };
  const GESTURES = ["pointerdown", "pointerup", "touchend", "keydown"];
  for (const type of GESTURES) window.addEventListener(type, unlock, { capture: true, passive: true });
  document.addEventListener("visibilitychange", onVisibility);
  const stopListening = (): void => {
    for (const type of GESTURES) window.removeEventListener(type, unlock, { capture: true });
    document.removeEventListener("visibilitychange", onVisibility);
  };

  return {
    settings,
    get unlocked() {
      return ctx?.state === "running";
    },
    load(next) {
      manifest = next;
      if (ctx) {
        void fetchSfx();
        updateMusic();
      }
    },
    music(track) {
      wanted = track;
      updateMusic();
    },
    ui(id) {
      this.play(id === "click" ? SOUND_CLICK : id, 1, 0, 0, "ui");
    },
    set(changes) {
      for (const key of LEVELS) if (changes[key] !== undefined) settings[key] = Math.min(1, Math.max(0, changes[key]));
      if (changes.muted !== undefined) settings.muted = changes.muted;
      try {
        storage()?.setItem(STORAGE_KEY, JSON.stringify(settings));
      } catch {
      }
      applyLevels();
      updateMusic();
      for (const listener of listeners) listener();
    },
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    more(url, parts) {
      if (packs.some((p) => p.url === url)) return;
      packs.push({ url, parts, bytes: null, loading: false });
      fetchPacks();
    },
    has: (id) => find(id) !== null,
    play(id, volume, distance, pan, bus = "effects") {
      const found = !ctx || ctx.state !== "running" || settings.muted || settings[bus] === 0 ? null : find(id);
      if (!ctx || !found) return;
      const level = volume * distanceVolume(distance);
      const now = ctx.currentTime;
      if (level < 0.01 || now - (lastPlayed.get(id) ?? -1) < 0.05) return;
      lastPlayed.set(id, now);
      const buffer = cache.get(id);
      if (buffer) playOn(buffer, id, level, pan, bus);
      else if (buffer !== null) {
        cache.set(id, null);
        void decode(found.bytes, found.part).then((decoded) => {
          if (!decoded || disposed) return;
          cache.set(id, decoded);
          if (ctx?.state === "running" && ctx.currentTime - now < 0.15) playOn(decoded, id, level, pan, bus);
        });
      }
    },
    paw(id, { foot, dull, rate, wait }, volume, distance, pan) {
      const level = volume * distanceVolume(distance);
      const found = !ctx || ctx.state !== "running" || settings.muted || settings.effects === 0 || level < 0.01 ? null : find(id);
      if (!ctx || !found) return;
      const split = steps.get(id);
      if (split === undefined) {
        steps.set(id, null);
        void decode(found.bytes, found.part).then((decoded) => {
          if (decoded && ctx) steps.set(id, splitSteps(ctx, decoded));
        });
      }
      const list = split?.[dull ? "dull" : "clear"];
      const channel = list && pawChannels.find((c) => !c.source);
      if (channel) startOn(channel, list[foot % list.length]!, id, level, pan, "effects", rate, wait);
    },
    steady(id, volume, distance, pan, [loopStart, loopEnd]) {
      const level = settings.muted || settings.effects === 0 ? 0 : volume * distanceVolume(distance);
      const steady = steadies.get(id);
      if (!ctx || ctx.state !== "running") return;
      if (level < 0.005) {
        if (steady) stopSteady(id, steady);
        return;
      }
      const now = ctx.currentTime;
      if (steady) {
        steady.gain.gain.setTargetAtTime(level, now, STEADY_FADE_S);
        steady.pan.pan.setTargetAtTime(pan, now, STEADY_FADE_S);
        window.clearTimeout(steady.timer);
        steady.timer = window.setTimeout(() => {
          if (ctx && steadies.get(id) === steady) stopSteady(id, steady);
        }, STEADY_KEEP_MS);
        return;
      }
      const buffer = cache.get(id);
      const found = buffer === undefined ? find(id) : null;
      if (found) {
        cache.set(id, null);
        void decode(found.bytes, found.part).then((decoded) => {
          if (decoded && !disposed) cache.set(id, decoded);
        });
      }
      if (!buffer) return;
      const source = ctx.createBufferSource();
      const gain = ctx.createGain();
      const panner = ctx.createStereoPanner();
      source.buffer = buffer;
      source.loop = true;
      source.loopStart = loopStart;
      source.loopEnd = loopEnd;
      gain.gain.value = 0;
      gain.gain.setTargetAtTime(level, now, STEADY_FADE_S);
      panner.pan.value = pan;
      source.connect(gain);
      gain.connect(panner);
      panner.connect(buses.effects);
      source.start(0, loopStart);
      const made: Steady = { gain, pan: panner, source, timer: 0 };
      made.timer = window.setTimeout(() => {
        if (ctx && steadies.get(id) === made) stopSteady(id, made);
      }, STEADY_KEEP_MS);
      steadies.set(id, made);
    },
    voice(id, distance, pan) {
      const parts = VOICE_PARTS[format];
      if (!ctx || ctx.state !== "running" || !sfx || settings.muted || settings.effects === 0 || !parts[id]) return;
      const level = VOICE_VOLUME * distanceVolume(distance);
      const now = ctx.currentTime;
      for (let i = speaking.length - 1; i >= 0; i--) if (speaking[i]! <= now) speaking.splice(i, 1);
      if (level < 0.01 || speaking.length >= MAX_VOICES || now - (lastPlayed.get(id) ?? -1) < VOICE_GAP_S) return;
      lastPlayed.set(id, now);
      const say = (buffer: AudioBuffer): void => {
        speaking.push(ctx!.currentTime + buffer.duration);
        playOn(buffer, id, level, pan, "effects");
      };
      const buffer = cache.get(id);
      if (buffer) say(buffer);
      else if (buffer !== null) {
        cache.set(id, null);
        void (voices ??= fetchVoices())
          .then((bytes) => (bytes ? decodeId(bytes, id, parts) : null))
          .then((decoded) => {
            if (disposed) return;
            if (decoded) {
              cache.set(id, decoded);
              if (ctx?.state === "running" && ctx.currentTime - now < VOICE_LATE_S && speaking.length < MAX_VOICES) say(decoded);
            } else if (!voices) cache.forget(id);
          });
      }
    },
    dispose() {
      disposed = true;
      stopListening();
      window.clearTimeout(musicTimer);
      player?.pause();
      player?.removeAttribute("src");
      void ctx?.close();
      ctx = null;
    },
  };
}
