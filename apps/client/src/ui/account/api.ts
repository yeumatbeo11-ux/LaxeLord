const TIMEOUT_MS = 2e4;

export type RegisterOutcome = { ok: true } | { ok: false; error: string };

export async function register(base: string, name: string, password: string, signal: AbortSignal): Promise<RegisterOutcome> {
  let response: Response;
  try {
    response = await fetch(`${base}/api/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, password }),
      cache: "no-store",
      credentials: "omit",
      signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
    });
  } catch {
    signal.throwIfAborted();
    return { ok: false, error: "offline" };
  }
  const json = (await response.json().catch(() => null)) as { ok?: unknown; error?: unknown } | null;
  if (response.ok && json?.ok === true) return { ok: true };
  return { ok: false, error: typeof json?.error == "string" ? json.error : "unavailable" };
}
