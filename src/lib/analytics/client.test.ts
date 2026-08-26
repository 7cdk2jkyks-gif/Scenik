import { describe, expect, test } from "bun:test";
import { analyticsPathTemplate, sanitizeAnalyticsProperties } from "./privacy";
import { readFile } from "node:fs/promises";
import { classifyRouteGenerationError } from "./error-classifier";

describe("analytics privacy boundary", () => {
  test("templates dynamic routes by structure regardless of hostile segment content", () => {
    for (const path of [
      "/community/abc",
      "/community/bearer-token-secret",
      "/community/name%40example.com",
      `/community/${"x".repeat(10_000)}`,
      "/community/%E7%A7%98%E5%AF%86",
      "/community/11111111-1111-4111-8111-111111111111",
    ])
      expect(analyticsPathTemplate(path)).toBe("/community/:id");
    expect(analyticsPathTemplate("/u/51.7520,-1.2577")).toBe("/u/:id");
    expect(analyticsPathTemplate("/routes/arbitrary-private-value")).toBe("/routes/:id");
  });

  test("keeps known static paths and fails closed for unknown or malformed paths", () => {
    expect(analyticsPathTemplate("/community")).toBe("/community");
    expect(analyticsPathTemplate("/auth?code=secret#token=secret")).toBe("/auth");
    expect(analyticsPathTemplate("/community/secret/extra")).toBe("/unknown");
    expect(analyticsPathTemplate("/community%2Fsecret")).toBe("/unknown");
    expect(analyticsPathTemplate("/not-a-real-route/private-value")).toBe("/unknown");
  });

  test("drops unknown scalars and sensitive route/message properties", () => {
    expect(
      sanitizeAnalyticsProperties("route_generation_failed", {
        error_code: "route_unavailable",
        route_key: "private",
        message: "raw URL and payload",
        arbitrary: true,
      }),
    ).toEqual({ error_code: "route_unavailable" });
  });

  test("nested objects and arrays cannot smuggle sensitive fields", () => {
    expect(
      sanitizeAnalyticsProperties("route_generated", {
        scenic_score: 60,
        payload: { route_id: "private" },
        moods_selected: ["value", { token: "secret" }],
      }),
    ).toEqual({ scenic_score: 60 });
  });

  test("keeps only typed finite operational properties", () => {
    expect(
      sanitizeAnalyticsProperties("route_generated", {
        scenic_score: 60,
        waypoint_count: 3,
        route_type: "scenic",
        duration_seconds: Number.POSITIVE_INFINITY,
      }),
    ).toEqual({ scenic_score: 60, waypoint_count: 3, route_type: "scenic" });
  });

  test("rejects arbitrary, URL, token-like and provider free text on allowed keys", () => {
    for (const error_code of [
      "10 Downing Street",
      "https://provider.test/error",
      "token_abc123",
      "provider said destination=home",
    ])
      expect(
        sanitizeAnalyticsProperties("route_generation_failed", { error_code }),
      ).toBeUndefined();
    expect(
      sanitizeAnalyticsProperties("route_generation_failed", { error_code: "timeout" }),
    ).toEqual({ error_code: "timeout" });
  });

  test("classifies known failures without emitting raw Error messages", () => {
    expect(classifyRouteGenerationError(new Error("FREE_LIMIT_REACHED:3"))).toBe(
      "usage_limit_reached",
    );
    expect(classifyRouteGenerationError(new Error("EXPENSIVE_OPERATION_RATE_LIMITED"))).toBe(
      "rate_limited",
    );
    expect(classifyRouteGenerationError(new Error("private address and token abc"))).toBe(
      "unknown",
    );
    expect(classifyRouteGenerationError({ message: "provider secret" })).toBe("unknown");
  });

  test("rejects out-of-domain strings and numbers while retaining bounded metrics", () => {
    expect(
      sanitizeAnalyticsProperties("route_generated", {
        mood: "https://private.test",
        theme: "token_secret",
        scenic_score: 101,
        waypoint_count: -1,
      }),
    ).toBeUndefined();
    expect(
      sanitizeAnalyticsProperties("route_generated", {
        mood: "Adventurous",
        theme: "Forest",
        scenic_score: 86,
        waypoint_count: 4,
      }),
    ).toEqual({ mood: "Adventurous", theme: "Forest", scenic_score: 86, waypoint_count: 4 });
  });

  test("server payment schemas exclude provider and customer identifiers", () => {
    expect(
      sanitizeAnalyticsProperties("premium_subscription_updated", {
        status: "active",
        environment: "live",
        paddle_subscription_id: "sub_secret",
        paddle_customer_id: "ctm_secret",
      }),
    ).toEqual({ status: "active", environment: "live" });
  });

  test("automatic raw-URL capture and arbitrary identify traits stay disabled", async () => {
    const client = await readFile("src/lib/analytics/client.ts", "utf8");
    expect(client).toContain("capture_pageview: false");
    expect(client).toContain("capture_pageleave: false");
    expect(client).toContain("posthog.identify(userId)");
    expect(client).not.toContain("posthog.identify(userId, traits)");
    expect(client).not.toContain("window.location.href");
    expect(client).not.toContain("document.location");
  });
});
