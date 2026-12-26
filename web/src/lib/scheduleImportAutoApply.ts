export interface AutoApplyRowSafety {
  trip: { id: string; departed_at: string | null } | null;
  route: { id: string | null } | null;
  ok: boolean;
  same: boolean;
  del?: boolean;
  v: unknown;
  e: unknown;
}

/** Fail-closed gate: only complete changed rows matched to one active trip can be auto-applied. */
export function isSafeAutoApplyRow(row: AutoApplyRowSafety, busyTripIds: ReadonlySet<string>): boolean {
  return !!(row.trip && row.route?.id && row.ok && !row.same && !row.del && row.v && row.e
    && !row.trip.departed_at && !busyTripIds.has(row.trip.id));
}
