import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBannerInfoData } from "../../src/lib/bannerInfo.ts";

test("buildBannerInfoData: nhóm đội xe theo loại, không dùng số liệu giả", () => {
  const result = buildBannerInfoData(
    [
      { vehicle_types: { name: "Solati", reg_seats: 16 } },
      { vehicle_types: { name: "Solati", reg_seats: 16 } },
      { vehicle_types: [{ name: "Samco", reg_seats: 29 }] },
      { vehicle_types: null },
    ],
    [],
    [],
    "2026-12-09",
  );
  assert.equal(result.totalVehicles, 4);
  assert.deepEqual(result.vehicles, [{ name: "Solati", count: 2 }, { name: "Samco", count: 1 }]);
});

test("buildBannerInfoData: chỉ đếm lịch đang hiệu lực đúng thứ trong ngày Việt Nam", () => {
  const result = buildBannerInfoData(
    [],
    [
      { code: "A", name: "Tuyến A", distance_km: 120 },
      { code: "B", name: "Tuyến B", distance_km: null },
    ],
    [
      { direction: "di", depart_time: "06:30:00", days_of_week: [3], valid_from: "2026-12-01", valid_to: null, routes: { code: "A" } },
      { direction: "di", depart_time: "08:00:00", days_of_week: [3], valid_from: "2026-12-10", valid_to: null, routes: { code: "A" } },
      { direction: "ve", depart_time: "16:30:00", days_of_week: [3], valid_from: "2026-12-01", valid_to: "2026-12-08", routes: { code: "A" } },
      { direction: "ve", depart_time: "17:00:00", days_of_week: [3], valid_from: "2026-12-01", valid_to: null, routes: [{ code: "A" }] },
      { direction: "di", depart_time: "09:00:00", days_of_week: [4], valid_from: "2026-12-01", valid_to: null, routes: { code: "B" } },
    ],
    "2026-12-09",
  );
  assert.deepEqual(result.routes, [
    { code: "A", name: "Tuyến A", distanceKm: 120, tripsGo: 1, tripsReturn: 1, timeRange: "06:30 – 17:00" },
    { code: "B", name: "Tuyến B", distanceKm: undefined, tripsGo: 0, tripsReturn: 0, timeRange: undefined },
  ]);
});

test("buildBannerInfoData: route không có lịch vẫn xuất hiện và dữ liệu rỗng an toàn", () => {
  const result = buildBannerInfoData([], [{ code: "R1", name: "Tuyến thử", distance_km: null }], [], "2026-12-09");
  assert.equal(result.routes[0].name, "Tuyến thử");
  assert.equal(result.routes[0].tripsGo, 0);
  assert.equal(result.totalVehicles, 0);
});
