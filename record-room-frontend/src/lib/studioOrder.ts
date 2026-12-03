export interface StudioOrderResult<T> {
  pages: T[];
  conflict: boolean;
}

/** Merges refreshed page data while retaining a dirty local order for review. */
export function reconcileStudioPages<T extends { id: string }>(
  serverPages: readonly T[],
  committedIds: readonly string[] | null,
  draftPages: readonly T[],
  orderDirty: boolean,
  alreadyConflicted: boolean,
): StudioOrderResult<T> {
  if (!orderDirty) return { pages: [...serverPages], conflict: false };

  const serverIds = serverPages.map((page) => page.id);
  const serverChanged =
    committedIds !== null &&
    (serverIds.length !== committedIds.length ||
      serverIds.some((id, index) => id !== committedIds[index]));
  const serverById = new Map<string, T>();
  const draftById = new Map<string, T>();
  for (const page of serverPages) serverById.set(page.id, page);
  for (const page of draftPages) draftById.set(page.id, page);
  const order = draftPages.map((page) => page.id);
  for (const id of serverIds) {
    if (!draftById.has(id)) order.push(id);
  }

  const pages = order.flatMap((id) => {
    const page = serverById.get(id) ?? draftById.get(id);
    return page ? [page] : [];
  });

  return { pages, conflict: alreadyConflicted || serverChanged };
}
