export const savedRoutesQueryKey = (ownerId: string) => ["routes", ownerId] as const;

export function prependSavedRoute<T extends { id: string }>(
  current: readonly T[] | undefined,
  saved: T,
): T[] {
  return [saved, ...(current ?? []).filter((route) => route.id !== saved.id)];
}
