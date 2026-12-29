const DEFAULT_ART = "/ui/loading-40001.webp";
const ART: Record<number, string> = {
  40001: DEFAULT_ART,
  40002: "/ui/loading-40002.webp",
  40003: "/ui/loading-40003.webp",
  40004: "/ui/loading-40004.webp",
  40006: "/ui/loading-40006.webp",
  50001: "/ui/loading-50001.webp",
};

export const loadingArt = (mapId?: number): string => ART[mapId ?? 0] ?? DEFAULT_ART;

const warmed = new Set<string>();
export function warmLoadingArt(mapId: number): void {
  const src = loadingArt(mapId);
  if (warmed.has(src)) return;
  warmed.add(src);
  new Image().src = src;
}
