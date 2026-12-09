export interface BannerVehicleGroup {
  name: string;
  count: number;
}

export interface BannerRouteSummary {
  code: string;
  name: string;
  distanceKm?: number;
  tripsGo: number;
  tripsReturn: number;
  timeRange?: string;
}

export interface BannerInfoData {
  vehicles: BannerVehicleGroup[];
  totalVehicles: number;
  routes: BannerRouteSummary[];
}

type VehicleRow = {
  vehicle_types:
    | { name: string; reg_seats: number | null }
    | { name: string; reg_seats: number | null }[]
    | null;
};
type RouteRow = { code: string; name: string; distance_km: number | null };
type ScheduleRow = {
  direction: string;
  depart_time: string;
  days_of_week: number[] | null;
  valid_from: string;
  valid_to: string | null;
  routes: { code: string } | { code: string }[] | null;
};

function relationOne<T>(value: T | T[] | null): T | null {
  return Array.isArray(value) ? value[0] ?? null : value;
}

/** Tổng hợp dữ liệu thật của nhà xe cho infographic; không chứa tên tuyến hoặc số liệu mặc định. */
export function buildBannerInfoData(
  vehicleRows: VehicleRow[],
  routeRows: RouteRow[],
  scheduleRows: ScheduleRow[],
  today: string,
): BannerInfoData {
  const vehicleCounts = new Map<string, number>();
  for (const row of vehicleRows) {
    const type = relationOne(row.vehicle_types);
    if (!type) continue;
    const name = type.name?.trim() || (type.reg_seats ? type.reg_seats + " chỗ" : "Loại xe khác");
    vehicleCounts.set(name, (vehicleCounts.get(name) ?? 0) + 1);
  }

  const dow = new Date(today + "T12:00:00+07:00").getUTCDay();
  const isoDow = dow === 0 ? 7 : dow;
  const stats = new Map<string, { go: string[]; back: string[] }>();
  for (const route of routeRows) stats.set(route.code, { go: [], back: [] });

  for (const schedule of scheduleRows) {
    const route = relationOne(schedule.routes);
    if (!route || !stats.has(route.code)) continue;
    if (schedule.valid_from > today || (schedule.valid_to && schedule.valid_to < today)) continue;
    if (!Array.isArray(schedule.days_of_week) || !schedule.days_of_week.includes(isoDow)) continue;
    const time = String(schedule.depart_time ?? "").slice(0, 5);
    if (!time) continue;
    const item = stats.get(route.code)!;
    if (schedule.direction === "di") item.go.push(time);
    else if (schedule.direction === "ve") item.back.push(time);
  }

  const routes = routeRows.map((route) => {
    const item = stats.get(route.code) ?? { go: [], back: [] };
    const times = [...new Set([...item.go, ...item.back])].sort();
    return {
      code: route.code,
      name: route.name?.trim() || route.code,
      distanceKm: route.distance_km == null ? undefined : Number(route.distance_km),
      tripsGo: item.go.length,
      tripsReturn: item.back.length,
      timeRange: times.length ? times[0] + " – " + times[times.length - 1] : undefined,
    };
  });

  const vehicles = [...vehicleCounts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "vi"));

  return {
    vehicles,
    totalVehicles: vehicleRows.length,
    routes,
  };
}
