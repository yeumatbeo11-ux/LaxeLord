export const fitsBytes = (text: string, max: number): boolean =>
  [...text].reduce((sum, c) => sum + (c < "\u0080" ? 1 : 2), 0) <= max;

export function trimToFit(text: string, max: number, fits: (text: string, max: number) => boolean): string {
  const chars = [...text];
  while (chars.length > 0 && !fits(chars.join(""), max)) chars.pop();
  return chars.join("");
}
