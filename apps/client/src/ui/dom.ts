type Props<K extends keyof HTMLElementTagNameMap> = Partial<Omit<HTMLElementTagNameMap[K], "style">> & {
  attrs?: Record<string, string>;
};
type Child = Node | string | null | undefined | false | "";

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  props: Props<K> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  const { attrs, ...rest } = props;
  if (className) node.className = className;
  Object.assign(node, rest);
  for (const [k, v] of Object.entries(attrs ?? {})) node.setAttribute(k, v);
  for (const child of children) if (child) node.append(child);
  return node;
}

export function button(label: string | Node, className: string, onclick: () => void): HTMLButtonElement {
  return el("button", `lx-btn ${className}`.trim(), { type: "button", onclick }, label);
}

export const stopButton = (title: string, onclick: () => void): HTMLButtonElement =>
  el("button", "cr-stop", { type: "button", title, onclick, attrs: { "aria-label": title } });

export function closeButton(className: string, title: string, onclick: () => void): HTMLButtonElement {
  return el("button", `lx-close ${className}`, { type: "button", title, onclick, attrs: { "aria-label": title } });
}

export const isVisible = (node: Element): boolean =>
  "checkVisibility" in node ? node.checkVisibility() : (node as Element).getClientRects().length > 0;

export function setText(node: Node, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}

export function setVar(node: HTMLElement, name: string, value: string): void {
  if (node.style.getPropertyValue(name) !== value) node.style.setProperty(name, value);
}

export const fraction = (value: number, of: number): number => (of > 0 ? Math.min(1, Math.max(0, value / of)) : 0);
