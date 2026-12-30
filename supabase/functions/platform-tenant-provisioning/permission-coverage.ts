/**
 * Returns true only when a role has every catalog permission and no unknown
 * permission codes. Comparing counts alone can hide a missing code when an
 * unrelated/obsolete code is assigned instead.
 */
export function hasExactPermissionCoverage(
  catalog: ReadonlySet<string>,
  assigned: ReadonlySet<string>,
): boolean {
  if (catalog.size === 0 || assigned.size !== catalog.size) return false;
  for (const code of catalog) if (!assigned.has(code)) return false;
  for (const code of assigned) if (!catalog.has(code)) return false;
  return true;
}
