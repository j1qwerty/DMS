/** Keeps deliberate review choices inside the current eligible page set. */
export function eligibleReviewSelection(
  eligibleIds: readonly string[],
  selectedIds: readonly string[],
  explicitSelection: boolean,
): string[] {
  if (!explicitSelection) return [...eligibleIds];
  const eligible = new Set(eligibleIds);
  return selectedIds.filter((id) => eligible.has(id));
}
