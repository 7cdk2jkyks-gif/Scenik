import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";

describe("temporary native runtime-validation containment", () => {
  test("Release remains pinned to hosted Production while Debug uses Capacitor live reload", async () => {
    const capacitor = await readFile("capacitor.config.ts", "utf8");
    const pkg = JSON.parse(await readFile("package.json", "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(capacitor).toContain('url: "https://www.goscenik.com"');
    expect(capacitor).not.toMatch(/localhost|127\.0\.0\.1|192\.168\.|10\.\d+\.|cleartext/);
    expect(pkg.scripts["ios:debug:worktree"]).toBe(
      "cap run ios --no-sync --live-reload --port 3000 --configuration Debug",
    );
    expect(pkg.scripts["ios:debug:worktree"]).not.toMatch(
      /https?:\/\/|\b(?:\d{1,3}\.){3}\d{1,3}\b/,
    );
  });

  test("temporary diagnostics are local categorical events with a Release-inert gate", async () => {
    const bridge = await readFile("src/lib/native-journey-storage.ts", "utf8");
    const swift = await readFile("ios/App/App/AppDelegate.swift", "utf8");
    expect(bridge).toContain("import.meta.env.DEV && isNativePlatform()");
    expect(bridge).toContain("[TEMP_NATIVE_STORAGE] ${event}");
    expect(swift).toContain("TEMPORARY FOR NATIVE STORAGE VALIDATION");
    expect(swift).toContain("#if DEBUG");
    expect(swift).toContain('debugEvent("cache_file_present")');
    expect(swift).toContain('debugEvent("cache_file_size_valid")');
    const diagnosticLiterals = [...swift.matchAll(/debugEvent\("([^"]+)"\)/g)].map(
      (match) => match[1],
    );
    const typescriptDiagnostics = [
      bridge,
      await readFile("src/lib/offline-cache.ts", "utf8"),
      await readFile("src/lib/authenticated-route-entry.ts", "utf8"),
      await readFile("src/routes/_authenticated/route.tsx", "utf8"),
    ];
    const typescriptLiterals = typescriptDiagnostics.flatMap((source) =>
      [...source.matchAll(/nativeStorageDebug\("([^"]+)"\)/g)].map((match) => match[1]),
    );
    expect(diagnosticLiterals.length).toBeGreaterThan(0);
    for (const event of [
      "plan_cta_path_entered",
      "authenticated_guard_started",
      "session_missing",
      "session_present",
      "owner_activation_started",
      "owner_activation_succeeded",
      "owner_activation_timed_out",
      "owner_activation_failed",
      "authenticated_guard_completed",
    ]) {
      expect(typescriptDiagnostics.join("\n")).toContain(event);
    }
    expect([...diagnosticLiterals, ...typescriptLiterals].join(" ")).not.toMatch(
      /\b(?:uuid|address|coordinates?|polyline|instructions?|payload|token|ciphertext|place_id|provider_id)\b/i,
    );
  });
});
