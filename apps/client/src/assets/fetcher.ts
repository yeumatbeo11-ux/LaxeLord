export interface Fetcher {
  bytes(url: string): Promise<ArrayBuffer>;
  json(url: string): Promise<unknown>;
}

export class HttpError extends Error {
  url: string;
  status: number;

  constructor(url: string, status: number) {
    super(`${url}: HTTP ${status}`);
    this.url = url;
    this.status = status;
  }
}

export function createFetcher(
  fetchFn: typeof fetch = (...args) => fetch(...args),
  waits: number[] = [300, 1500],
  parallel = 8,
): Fetcher {
  let running = 0;
  const queue: (() => void)[] = [];
  const once = async (url: string): Promise<ArrayBuffer> => {
    const response = await fetchFn(url);
    if (!response.ok) throw new HttpError(url, response.status);
    return await response.arrayBuffer();
  };
  const bytes = async (url: string): Promise<ArrayBuffer> => {
    if (running >= parallel) await new Promise<void>((resolve) => queue.push(resolve));
    else running++;
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          return await once(url);
        } catch (error) {
          const wait = waits[attempt];
          if (wait === undefined || (error instanceof HttpError && error.status < 500)) throw error;
          await new Promise((resolve) => setTimeout(resolve, wait));
        }
      }
    } finally {
      const next = queue.shift();
      if (next) next();
      else running--;
    }
  };
  return { bytes, json: async (url) => JSON.parse(new TextDecoder().decode(await bytes(url))) as unknown };
}
