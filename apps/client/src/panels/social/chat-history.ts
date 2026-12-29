export const HISTORY_SIZE = 20;

export interface Draft<L = unknown> {
  text: string;
  links: L[];
}

export class ChatHistory<L = unknown> {
  #sent: Draft<L>[] = [];
  #at = 0;
  #draft: Draft<L> = { text: "", links: [] };
  shown = "";

  sent(draft: Draft<L>): void {
    this.#at = 0;
    if (draft.text.trim() !== "" && this.#sent[0]?.text !== draft.text) {
      this.#sent.unshift(draft);
      this.#sent.length = Math.min(this.#sent.length, HISTORY_SIZE);
    }
  }

  turn(step: number, current: Draft<L>): Draft<L> | null {
    if (this.#at > 0 && this.shown !== current.text) this.#at = 0;
    const at = this.#at + step;
    if (at < 0 || at > this.#sent.length) return null;
    if (this.#at === 0) this.#draft = current;
    this.#at = at;
    return at === 0 ? this.#draft : this.#sent[at - 1]!;
  }
}
