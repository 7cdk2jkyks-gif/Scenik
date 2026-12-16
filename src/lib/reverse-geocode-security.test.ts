import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";

describe("reverse geocoding security boundary", () => {
  test("Production client uses only the authenticated server function", async () => {
    const plan = await readFile("src/routes/_authenticated/plan.tsx", "utf8");
    const loader = await readFile("src/lib/google-maps-loader.ts", "utf8");
    expect(plan).toContain("reverseGeocodeFn({");
    expect(plan).not.toContain("reverseGeocodeInBrowser");
    expect(loader).not.toContain("Geocoder()");
    expect(loader).not.toContain("reverseGeocodeInBrowser");
  });

  test("server authentication and limiter precede the provider call", async () => {
    const routes = await readFile("src/lib/routes.functions.ts", "utf8");
    const start = routes.indexOf("export const reverseGeocode");
    const boundary = routes.slice(start, routes.indexOf("export const waypointFacts", start));
    expect(boundary.indexOf("requireSupabaseAuth")).toBeGreaterThanOrEqual(0);
    expect(boundary.indexOf("enforceExpensiveOperationRateLimit")).toBeLessThan(
      boundary.indexOf("reverseGeocodeLatLng"),
    );
  });
});
