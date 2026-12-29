export async function isOldVersion(
  script = document.querySelector('script[type="module"][src]')?.getAttribute("src"),
  get: typeof fetch = fetch,
): Promise<boolean> {
  if (!script) return false;
  try {
    const res = await get(location.pathname, { cache: "no-cache", signal: AbortSignal.timeout(5000) });
    const page = res.ok ? await res.text() : "";
    return page.includes('id="app"') && !page.includes(script);
  } catch {
    return false;
  }
}
