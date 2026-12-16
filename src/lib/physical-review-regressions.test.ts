import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { reverseLocationLabel } from "./location-presentation";
import { reportRevenueCatDiagnostic } from "./revenuecat-diagnostics";
const c = (type: string, long_name: string) => ({ types: [type], long_name });
test("full street address wins even when locality result arrives first", () => {
  expect(
    reverseLocationLabel([
      {
        address_components: [
          c("locality", "Kidlington"),
          c("administrative_area_level_2", "Oxfordshire"),
        ],
      },
      {
        formatted_address: "14 Station Road, Kidlington, UK",
        address_components: [c("street_number", "14"), c("route", "Station Road")],
      },
    ]),
  ).toBe("14 Station Road, Kidlington, UK");
});
test("street, locality and no-label fallbacks remain available", () => {
  expect(
    reverseLocationLabel([
      { address_components: [c("route", "Station Road"), c("locality", "Kidlington")] },
    ]),
  ).toBe("Station Road, Kidlington");
  expect(reverseLocationLabel([{ address_components: [c("locality", "Kidlington")] }])).toBe(
    "Kidlington",
  );
  expect(reverseLocationLabel([null, {}])).toBeUndefined();
});
test("identity diagnostics retain only bounded failure fields", () => {
  const original = console.info;
  const logs: unknown[][] = [];
  console.info = (...args) => {
    logs.push(args);
  };
  try {
    reportRevenueCatDiagnostic({
      stage: "key_identity",
      outcome: "observed",
      keyFingerprint: "private",
    });
    reportRevenueCatDiagnostic({
      stage: "configure",
      outcome: "failure",
      keyFingerprint: "private",
    });
  } finally {
    console.info = original;
  }
  expect(logs).toEqual([["[revenuecat-identity]", { stage: "configure", outcome: "failure" }]]);
});
test("native auth no longer emits verbose token/audience diagnostics", () => {
  const source = readFileSync(new URL("./native-auth.ts", import.meta.url), "utf8");
  expect(source).not.toMatch(/console\.(log|info|debug)\(/);
  expect(source).not.toContain("logAudienceMetadata");
});
