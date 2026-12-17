/** Returns the pending build unless it was dismissed in this tab. A stored empty build
 * still means a worker announced readiness, so normalize it to a stable sentinel. */
export function undismissedUpdateBuild(readyBuild: string | null, dismissedBuild: string | null): string {
  if (readyBuild === null) return '';
  const build = readyBuild.trim() || 'available';
  return dismissedBuild === build ? '' : build;
}
