/** Control characters, halves of characters, line breaks and marks that turn the direction of the text around them. */
const UNSEEN = /[\p{Cc}\p{Cs}\u2028\u2029\u202A-\u202E\u2066-\u2069]/gu;

/** What a player wrote, fit to be shown to others. */
export const clean = (text: string): string => text.replace(UNSEEN, "").trim();
