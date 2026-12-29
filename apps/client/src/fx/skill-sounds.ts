import { distanceVolume } from '../audio/sound.js';
import { BufferCache } from '../audio/buffer-cache.js';

const CHANNELS = 12;

export interface SkillSoundSettings {
  muted: boolean;
  master: number;
  effects: number;
}

export type SoundParts = Record<string, Record<string, Record<number, [number, number]>>>;

interface PackBytes {
  bytes: ArrayBuffer | null;
  format: string;
  loading: boolean;
}

interface Channel {
  gain: GainNode;
  pan: StereoPannerNode;
  source: AudioBufferSourceNode | null;
  started: number;
}

export interface SkillSounds {
  update(): void;
  want(pack: string): void;
  play(pack: string, id: number, volume: number, distance: number, pan: number): boolean;
  dispose(): void;
}

export function createSkillSounds(folder: string, parts: SoundParts, settings: SkillSoundSettings): SkillSounds {
  let context: AudioContext | null = null;
  let master: GainNode | null = null;
  let format = 'ogg';
  let disposed = false;
  let applied = -1;
  const channels: Channel[] = [];
  const packs = new Map<string, PackBytes>();
  const decoded = new BufferCache() as unknown as {
    get(key: string): AudioBuffer | null | undefined;
    set(key: string, buffer: AudioBuffer | null): void;
  };
  const lastPlayed = new Map<number, number>();

  function update(): void {
    const level = settings.muted ? 0 : settings.master * settings.effects;
    if (context && level !== applied) {
      applied = level;
      master!.gain.setTargetAtTime(level, context.currentTime, 0.02);
    }
  }

  async function decode(bytes: ArrayBuffer, part: [number, number]): Promise<AudioBuffer | null> {
    try {
      return await context!.decodeAudioData(bytes.slice(part[0], part[0] + part[1]));
    } catch {
      return null;
    }
  }

  async function fetchPack(pack: string): Promise<void> {
    const entry = packs.get(pack)!;
    if (!context || entry.bytes || entry.loading) return;
    entry.loading = true;
    try {
      const get = async (kind: string): Promise<ArrayBuffer> => {
        const response = await fetch(`${folder}${pack}.${kind}.bin`);
        if (!response.ok) throw Error(`${pack}: ${response.status}`);
        return response.arrayBuffer();
      };
      let kind = format;
      let bytes = await get(kind);
      const first = Object.values(parts[pack]![kind]!)[0];
      if (kind === 'ogg' && first && !(await decode(bytes, first))) {
        kind = format = 'm4a';
        bytes = await get(kind);
      }
      entry.bytes = bytes;
      entry.format = kind;
    } catch (error) {
      console.warn('skillfx: no sounds', error);
    }
    entry.loading = false;
  }

  function open(): void {
    context = new AudioContext({ latencyHint: 'interactive' });
    master = context.createGain();
    master.connect(context.destination);
    master.gain.value = 0;
    for (let i = 0; i < CHANNELS; i++) {
      const pan = context.createStereoPanner();
      const gain = context.createGain();
      gain.connect(pan);
      pan.connect(master);
      channels.push({ gain, pan, source: null, started: 0 });
    }
    format = new Audio().canPlayType('audio/ogg; codecs="opus"') ? 'ogg' : 'm4a';
    update();
  }

  const unlock = (): void => {
    if (disposed) return;
    if (!context) {
      try {
        open();
      } catch (error) {
        console.warn('skillfx: no WebAudio', error);
        unlisten();
        return;
      }
    }
    if (context!.state !== 'running' && !document.hidden) context!.resume().catch(() => undefined);
    for (const pack of packs.keys()) void fetchPack(pack);
  };
  const visibility = (): void => {
    if (context) (document.hidden ? context.suspend() : context.resume()).catch(() => undefined);
  };
  const gestures = ['pointerdown', 'pointerup', 'touchend', 'keydown'];
  for (const name of gestures) window.addEventListener(name, unlock, { capture: true, passive: true });
  document.addEventListener('visibilitychange', visibility);
  const unlisten = (): void => {
    for (const name of gestures) window.removeEventListener(name, unlock, { capture: true });
    document.removeEventListener('visibilitychange', visibility);
  };

  function start(buffer: AudioBuffer, volume: number, pan: number): void {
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
    const source = context!.createBufferSource();
    source.buffer = buffer;
    source.connect(channel.gain);
    channel.gain.gain.value = volume;
    channel.pan.pan.value = pan;
    channel.source = source;
    channel.started = context!.currentTime;
    source.onended = () => {
      source.disconnect();
      if (channel.source === source) channel.source = null;
    };
    source.start();
  }

  return {
    update,
    want(pack) {
      if (!packs.has(pack)) packs.set(pack, { bytes: null, format: 'ogg', loading: false });
      if (context) void fetchPack(pack);
    },
    play(pack, id, volume, distance, pan) {
      const entry = packs.get(pack);
      const bytes = entry?.bytes;
      const part = entry && parts[pack]?.[entry.format]![id];
      if (!context || context.state !== 'running' || !part || !bytes) return false;
      const level = volume * distanceVolume(distance);
      const now = context.currentTime;
      if (settings.muted || settings.effects === 0 || level < 0.01 || now - (lastPlayed.get(id) ?? -1) < 0.05) return true;
      lastPlayed.set(id, now);
      update();
      const key = `${pack}.${id}`;
      const buffer = decoded.get(key);
      if (buffer) {
        start(buffer, level, pan);
        return true;
      }
      if (buffer !== null) {
        decoded.set(key, null);
        void decode(bytes, part).then((result) => {
          if (result && !disposed) {
            decoded.set(key, result);
            if (context?.state === 'running' && context.currentTime - now < 0.15) start(result, level, pan);
          }
        });
      }
      return true;
    },
    dispose() {
      disposed = true;
      unlisten();
      void context?.close();
      context = null;
    },
  };
}
