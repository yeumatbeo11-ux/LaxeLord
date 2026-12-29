export const CRYPT_TAG = "[Crypt of the Soul Orb]";

export const splitCryptTag = (text: string): (string | null)[] =>
  text.includes("[Crypt of the Soul Orb]")
    ? text
        .split(CRYPT_TAG)
        .flatMap((part, i): (string | null)[] => (i ? [null, part] : [part]))
        .filter((part) => part !== "")
    : [text];
