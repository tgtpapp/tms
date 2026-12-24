/** Pure form-state transition for selecting a shipment trip. */
export interface ParcelTripFormState {
  trip_id: string;
  from: string;
  to: string;
}

const normalizeStop = (value: string) => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi-VN');
const upperStop = (value: string) => value.toLocaleUpperCase('vi-VN');

/** Clear endpoints only on an explicit route-tab switch; direct trip selection preserves valid endpoints. */
export function applyParcelTripSelection<T extends ParcelTripFormState>(
  current: T,
  tripId: string,
  orderedStopNames: string[],
  clearStops = false,
): T {
  if (clearStops) return { ...current, trip_id: tripId, from: '', to: '' };

  const names = orderedStopNames.map(normalizeStop);
  const first = orderedStopNames[0] ? upperStop(orderedStopNames[0]) : '';
  const lastName = orderedStopNames[orderedStopNames.length - 1];
  const last = lastName ? upperStop(lastName) : '';
  const fromIndex = names.indexOf(normalizeStop(current.from));
  const toIndex = names.indexOf(normalizeStop(current.to));

  if (fromIndex >= 0 && toIndex >= 0 && fromIndex > toIndex) {
    return { ...current, trip_id: tripId, from: first || current.from, to: last || current.to };
  }
  return {
    ...current,
    trip_id: tripId,
    from: fromIndex >= 0 ? current.from : first || current.from,
    to: toIndex >= 0 ? current.to : last || current.to,
  };
}
