const bytesOf = (buffer: AudioBuffer | null | undefined): number => (buffer ? buffer.length * buffer.numberOfChannels * 4 : 0);

export class BufferCache {
  limit: number;
  items = new Map<number, AudioBuffer | null>();
  bytes = 0;

  constructor(limit = 25165824) {
    this.limit = limit;
  }

  get(id: number): AudioBuffer | null | undefined {
    const buffer = this.items.get(id);
    if (buffer) {
      this.items.delete(id);
      this.items.set(id, buffer);
    }
    return buffer;
  }

  set(id: number, buffer: AudioBuffer | null): void {
    this.bytes += bytesOf(buffer) - bytesOf(this.items.get(id));
    this.items.delete(id);
    this.items.set(id, buffer);
    for (const [key, old] of this.items) {
      if (this.bytes <= this.limit) break;
      if (old && key !== id) {
        this.items.delete(key);
        this.bytes -= bytesOf(old);
      }
    }
  }

  forget(id: number): void {
    this.bytes -= bytesOf(this.items.get(id));
    this.items.delete(id);
  }

  clear(): void {
    this.items.clear();
    this.bytes = 0;
  }
}
