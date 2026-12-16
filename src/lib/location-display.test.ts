import { expect, test } from "bun:test";
import { executeLocationDisplayLookup } from "./location-display.server";
import { reverseLocationLabel } from "./location-presentation";
const owner = "11111111-1111-4111-8111-111111111111";
test("location naming permits an authenticated free or subscribed customer through the same bounded lookup", async () => {
  for (const _tier of ["free", "subscribed"]) {
    const calls: string[] = [];
    expect(
      await executeLocationDisplayLookup({
        verifiedUserId: owner,
        spendDisabled: false,
        rateLimit: async (id) => {
          expect(id).toBe(owner);
          calls.push("limit");
        },
        invokeGeocoder: async () => {
          calls.push("geocode");
          return "Petersfield, Hampshire";
        },
      }),
    ).toBe("Petersfield, Hampshire");
    expect(calls).toEqual(["limit", "geocode"]);
  }
});
test("invalid identity, spending switch and limiter failure prevent naming spend", async () => {
  let calls = 0;
  const base = {
    verifiedUserId: owner,
    spendDisabled: false,
    rateLimit: async () => {},
    invokeGeocoder: async () => {
      calls++;
    },
  };
  await expect(executeLocationDisplayLookup({ ...base, verifiedUserId: "" })).rejects.toThrow(
    "UNAUTHORIZED",
  );
  await expect(executeLocationDisplayLookup({ ...base, spendDisabled: true })).rejects.toThrow(
    "PROVIDER_SPEND_DISABLED",
  );
  await expect(
    executeLocationDisplayLookup({
      ...base,
      rateLimit: async () => {
        throw Error("limited");
      },
    }),
  ).rejects.toThrow("limited");
  expect(calls).toBe(0);
});
test("street address takes precedence over locality and region", () => {
  const component = (type: string, name: string) => ({ types: [type], long_name: name });
  expect(
    reverseLocationLabel([
      {
        address_components: [
          component("street_number", "14"),
          component("route", "Station Road"),
          component("postal_town", "Petersfield"),
          component("administrative_area_level_2", "Hampshire"),
        ],
      },
    ]),
  ).toBe("14 Station Road, Petersfield");
  expect(
    reverseLocationLabel([
      {
        address_components: [
          component("route", "Station Road"),
          component("administrative_area_level_2", "Hampshire"),
        ],
      },
    ]),
  ).toBe("Station Road, Hampshire");
  expect(reverseLocationLabel([null, {}])).toBeUndefined();
});
test("approved naming exception is confined to reverse-geocode; middleware and rate limit remain", async () => {
  const source = await Bun.file(new URL("./routes.functions.ts", import.meta.url)).text();
  const handler = source
    .split("export const reverseGeocode =")[1]
    .split("export const waypointFacts")[0];
  expect(handler).toContain(".middleware([requireSupabaseAuth])");
  expect(handler).toContain("executeLocationDisplayLookup");
  expect(handler).toContain('"reverse_geocode"');
  expect(handler).not.toMatch(/readPremium|searchNearby|planScenic|Places/);
});
