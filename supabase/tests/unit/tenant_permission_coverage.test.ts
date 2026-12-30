import { hasExactPermissionCoverage } from "../../functions/platform-tenant-provisioning/permission-coverage.ts";

function assertEquals(actual: unknown, expected: unknown): void {
  if (actual !== expected) throw new Error(`Expected ${expected}, received ${actual}`);
}

Deno.test("accepts exact permission coverage", () => {
  assertEquals(
    hasExactPermissionCoverage(new Set(["trip.read", "trip.write"]), new Set(["trip.read", "trip.write"])),
    true,
  );
});

Deno.test("rejects a missing permission even when an unknown code replaces it", () => {
  assertEquals(
    hasExactPermissionCoverage(new Set(["trip.read", "trip.write"]), new Set(["trip.read", "legacy.extra"])),
    false,
  );
});

Deno.test("rejects extra permission codes", () => {
  assertEquals(
    hasExactPermissionCoverage(new Set(["trip.read"]), new Set(["trip.read", "legacy.extra"])),
    false,
  );
});

Deno.test("rejects missing permissions", () => {
  assertEquals(
    hasExactPermissionCoverage(new Set(["trip.read", "trip.write"]), new Set(["trip.read"])),
    false,
  );
});

Deno.test("rejects an empty permission catalog", () => {
  assertEquals(hasExactPermissionCoverage(new Set(), new Set()), false);
});
