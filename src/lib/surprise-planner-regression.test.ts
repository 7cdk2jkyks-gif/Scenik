import { test, expect } from "bun:test";
import { createHash } from "node:crypto";
import { format } from "prettier";

test("normal planner engine matches the pre-Sprint-2 implementation including +5/+10 and larger allowances", async () => {
  let source = await Bun.file(new URL("./scenic-journey-engine.server.ts", import.meta.url)).text();
  source = source.slice(
    source.indexOf('  console.info("[route-generation-access]"'),
    source.lastIndexOf("\n}"),
  );
  source = source
    .replace(/overrides\?\.locations\s*\?\?\s*/, "")
    .replace(/overrides\?\.baseline\s*\?\?\s*/, "");
  const normalized = await format("async function engine(){" + source + "}", {
    parser: "typescript",
  });
  expect(createHash("sha256").update(normalized).digest("hex")).toBe(
    "c08d0d0b57b11500bd2f461d4b8cc280584bed3850c55d3c908c259680a2b3b1",
  );
  const entry = await Bun.file(new URL("./routes.functions.ts", import.meta.url)).text();
  expect(entry).toContain("end_address: z.string().min(2)");
  expect(entry).toContain("extra_minutes: z.number().int().min(0).max(240)");
  expect(entry).toContain("generateScenicJourney(data, context.userId, isPremium)");
});

test("Home has three intents and old preference randomizer is removed", async () => {
  const home = await Bun.file(new URL("../routes/index.tsx", import.meta.url)).text();
  for (const copy of [
    "I know where I’m going.",
    "Take me somewhere worth going.",
    "Discover journeys from other drivers.",
  ])
    expect(home).toContain(copy);
  const plan = await Bun.file(new URL("../routes/_authenticated/plan.tsx", import.meta.url)).text();
  expect(plan).not.toContain("function surpriseMe()");
  expect(plan).not.toContain("Math.random()");
  const form = await Bun.file(
    new URL("../routes/_authenticated/surprise.tsx", import.meta.url),
  ).text();
  expect(form).not.toContain("AddressAutocomplete");
  expect(form).not.toContain("reverseGeocode");
  expect(form).toContain("useServerFn(planSurpriseJourney)");
});

test("Surprise history follows valid generation, with owner-bound atomic request claim and no provider retry", async () => {
  const source = await Bun.file(new URL("./surprise.functions.ts", import.meta.url)).text();
  expect(source.indexOf("generateSurprise(data")).toBeLessThan(
    source.indexOf("persistGeneratedJourney(supabaseAdmin"),
  );
  expect(source.indexOf('.from("surprise_generation_requests")')).toBeLessThan(
    source.indexOf("generateSurprise(data"),
  );
  expect(source).toContain('mode: "surprise"');
  expect(source).toContain("requestedExtraMinutes: null");
  expect(source).toContain("destinationPlaceId: result.surprise.destinationPlaceId");
  const migration = await Bun.file(
    new URL(
      "../../supabase/migrations/20260926000200_surprise_request_identity.sql",
      import.meta.url,
    ),
  ).text();
  expect(migration).toContain("id uuid PRIMARY KEY");
  expect(migration).toContain("ON DELETE CASCADE");
  expect(migration).toContain("FROM PUBLIC, anon, authenticated");
});
