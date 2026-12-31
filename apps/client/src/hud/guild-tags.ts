const tags = new Map<number, string>();

/** The name of the player's guild, "" for none. */
export const guildTag = (objectId: number): string => tags.get(objectId) ?? "";

export function setGuildTag(objectId: number, name: string): void {
  if (name) tags.set(objectId, name);
  else tags.delete(objectId);
}

export function clearGuildTags(): void {
  tags.clear();
}
