const BITMAP_OPTIONS: ImageBitmapOptions = { premultiplyAlpha: "none", colorSpaceConversion: "none" };

async function decode(bytes: ArrayBuffer, fit = 1): Promise<ImageBitmap> {
  const full = await createImageBitmap(new Blob([bytes], { type: "image/webp" }), BITMAP_OPTIONS);
  if (fit >= 1 || Math.max(full.width, full.height) < 1024) return full;
  const scaled = (side: number) => Math.max(4, Math.round((side * fit) / 4) * 4);
  try {
    return await createImageBitmap(full, { ...BITMAP_OPTIONS, resizeWidth: scaled(full.width), resizeHeight: scaled(full.height), resizeQuality: "high" });
  } finally {
    full.close();
  }
}

interface DecodeRequest {
  id: number;
  bytes: ArrayBuffer;
  fit: number;
}

const scope = self as unknown as { postMessage(message: unknown, transfer: Transferable[]): void };
let queue = Promise.resolve();

self.onmessage = ({ data: { id, bytes, fit } }: MessageEvent<DecodeRequest>) => {
  queue = queue.then(async () => {
    try {
      const image = await decode(bytes, fit);
      scope.postMessage({ id, image }, [image]);
    } catch {
      scope.postMessage({ id }, []);
    }
  });
};

export {};
