let scale = 1;

export const uiScale = (): number => scale;

export function setUiScale(next: number): void {
  scale = next;
}

export const unscale = (px: number): number => px / scale;

export const viewportSize = (win: Window = window): { width: number; height: number } => ({
  width: unscale(win.innerWidth),
  height: unscale(win.innerHeight),
});

export function unscaledRect(el: Element): DOMRect {
  const rect = el.getBoundingClientRect();
  return scale === 1 ? rect : new DOMRect(unscale(rect.x), unscale(rect.y), unscale(rect.width), unscale(rect.height));
}

export const pixelRatio = (): number => (globalThis.devicePixelRatio || 1) * scale;
