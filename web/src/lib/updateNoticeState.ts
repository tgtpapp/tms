/** Hide the notice only for the tab that dismissed the currently ready build. */
export function undismissedUpdateBuild(readyBuild: string | null, dismissedBuild: string | null): string {
  if (readyBuild === null) return '';
  const build = readyBuild.trim() || 'available';
  return dismissedBuild === build ? '' : build;
}
