import { expect, test } from "bun:test";
import { plannerCoordinates } from "./planner-location";
test("configured device coordinates resolve locally and reject invalid bounds", () => {
  expect(plannerCoordinates("51.5,-0.1")).toEqual({ lat: 51.5, lng: -0.1, formatted: "51.5,-0.1" });
  expect(plannerCoordinates("0, 180")).toEqual({ lat: 0, lng: 180, formatted: "0,180" });
  expect(() => plannerCoordinates("91,0")).toThrow("Invalid location coordinates");
  expect(() => plannerCoordinates("0,-181")).toThrow("Invalid location coordinates");
  expect(plannerCoordinates("Oxford")).toBeNull();
});
test("production resolver uses the local coordinate result before address lookup", async () => {
  const source = await Bun.file(new URL("./google-maps.server.ts", import.meta.url)).text();
  expect(source).toContain('import { plannerCoordinates } from "./planner-location"');
  expect(source).toMatch(
    /const coordinates = plannerCoordinates\(address\);\s*if \(coordinates\) return coordinates;\s*return geocode/,
  );
});

test("origin presentation hides exact coordinates while routing data is unchanged", async () => {
  const { plannerOriginLabel } = await import("./planner-location");
  const origin = "51.81423172750865,-1.3072002743471534";
  expect(plannerOriginLabel(origin)).toBe("Current location");
  expect(plannerOriginLabel(origin, "Station Road, Petersfield")).toBe("Station Road, Petersfield");
  expect(plannerCoordinates(origin)?.lat).toBe(51.81423172750865);
  expect(plannerOriginLabel("Oxford", "Old current location label")).toBe("Oxford");
  expect(plannerOriginLabel("999,0")).toBe("999,0");
});
test("reverse label lookup deduplicates, caches briefly and uses safe fallback", async () => {
  const { createLocationLabelResolver } = await import("./planner-location");
  let calls = 0,
    time = 0;
  const resolve = createLocationLabelResolver(
    async () => {
      calls++;
      return { address: "14 Station Road, Petersfield, Hampshire, UK" };
    },
    () => time,
  );
  expect(await Promise.all([resolve({ lat: 51, lng: -1 }), resolve({ lat: 51, lng: -1 })])).toEqual(
    ["Station Road, Petersfield", "Station Road, Petersfield"],
  );
  expect(calls).toBe(1);
  await resolve({ lat: 51, lng: -1 });
  expect(calls).toBe(1);
  time = 300001;
  await resolve({ lat: 51, lng: -1 });
  expect(calls).toBe(2);
  expect(
    await createLocationLabelResolver(async () => {
      throw Error("unavailable");
    })({ lat: 51, lng: -1 }),
  ).toBe("Current location");
  expect(
    await createLocationLabelResolver(async () => ({ address: "51,-1" }))({ lat: 51, lng: -1 }),
  ).toBe("Current location");
});

test("materially unchanged GPS fixes reuse a label without changing exact routing coordinates", async () => {
  const { createLocationLabelResolver } = await import("./planner-location");
  let calls = 0;
  const resolve = createLocationLabelResolver(async () => {
    calls++;
    return { address: "Petersfield, Hampshire" };
  });
  const original = { lat: 51.5, lng: -0.1 };
  const jitter = { lat: 51.50002, lng: -0.10001 };
  await resolve(original);
  await resolve(jitter);
  expect(calls).toBe(1);
  expect(plannerCoordinates(`${jitter.lat},${jitter.lng}`)?.lat).toBe(jitter.lat);
  await resolve({ lat: 51.51, lng: -0.1 });
  expect(calls).toBe(2);
});

test("device label is separate from editable query; manual replacement discards presentation", async () => {
  const { originInputPresentation } = await import("./planner-location");
  expect(originInputPresentation("51,-1")).toEqual({ value: "", displayLabel: "Current location" });
  expect(originInputPresentation("51,-1", "Bath")).toEqual({ value: "", displayLabel: "Bath" });
  expect(originInputPresentation("Oxford", "Bath")).toEqual({
    value: "Oxford",
    displayLabel: undefined,
  });
  expect(originInputPresentation("999,0").value).toBe("999,0");
});
