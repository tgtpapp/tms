export type ParcelTripSelection = { id: string; route_id: string; direction: string };
export type ParcelTripFormState = { trip_id: string; from: string; to: string };

const normalizeStop = (value: string) => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi-VN');
const displayStop = (value: string) => value.toLocaleUpperCase('vi-VN');

/** Pure form transition used by M04 when a parcel trip or route tab changes. */
export function selectParcelTripForm<T extends ParcelTripFormState>(
  form: T,
  trips: readonly ParcelTripSelection[],
  nextTrip: ParcelTripSelection | null,
  orderedStopNames: readonly string[],
  clearStops = false,
): T {
  if (!nextTrip) return { ...form, trip_id: '' };
  const previous = trips.find((trip) => trip.id === form.trip_id);
  const routeChanged = clearStops || (!!previous &&
    (previous.route_id !== nextTrip.route_id || previous.direction !== nextTrip.direction));
  if (routeChanged) return { ...form, trip_id: nextTrip.id, from: '', to: '' };

  const names = orderedStopNames.map(normalizeStop);
  const fromIndex = names.indexOf(normalizeStop(form.from));
  const toIndex = names.indexOf(normalizeStop(form.to));
  const first = orderedStopNames[0] ? displayStop(orderedStopNames[0]) : form.from;
  const last = orderedStopNames.at(-1) ? displayStop(orderedStopNames.at(-1)!) : form.to;
  if (fromIndex >= 0 && toIndex >= 0 && fromIndex > toIndex) {
    return { ...form, trip_id: nextTrip.id, from: first, to: last };
  }
  return {
    ...form,
    trip_id: nextTrip.id,
    from: fromIndex >= 0 ? form.from : first,
    to: toIndex >= 0 ? form.to : last,
  };
}
