let pending: AbortController | null = null;

export function swallowGhostClick(inside: Element, event: PointerEvent): void {
  pending?.abort();
  pending = null;
  const win = inside.ownerDocument.defaultView;
  if (event.pointerType === "mouse" || !win) return;
  const watch = (pending = new AbortController());
  const { signal } = watch;
  win.addEventListener(
    "click",
    (e) => {
      if (e.detail === 0) return;
      watch.abort();
      if (e.target instanceof Node && inside.contains(e.target)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    { capture: true, signal },
  );
  for (const type of ["pointerdown", "pointercancel"]) win.addEventListener(type, () => watch.abort(), { capture: true, signal });
}
