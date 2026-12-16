import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
const root = process.cwd();
const read = (file: string) => readFileSync(`${root}/${file}`, "utf8");
const provider = read(
  "node_modules/@capgo/capacitor-social-login/ios/Sources/SocialLoginPlugin/AppleProvider.swift",
);
const manifest = JSON.parse(read("patches/apple-security-manifest.json"));
describe("Apple native credential boundary", () => {
  test("installed source is the reviewed durable patch", () => {
    expect(createHash("sha256").update(provider).digest("hex")).toBe(manifest.after);
    expect(JSON.parse(read("package.json")).scripts.postinstall).toContain(
      "apply-apple-security-patch",
    );
  });
  test("no native logging or credential writes remain", () => {
    expect(provider).not.toMatch(/\b(?:print|debugPrint|NSLog|os_log|Logger)\s*\(/);
    const writes = provider
      .split("\n")
      .filter((line) => line.includes("UserDefaults.standard.set("));
    expect(writes).toEqual(["        UserDefaults.standard.set(names, forKey: USER_INFO_KEY)"]);
    expect(provider).not.toContain("self.idToken = idToken");
    expect(provider).not.toContain("self.accessToken = accessToken");
    expect(provider.split("class AppleProvider:")[1]).not.toContain(
      "self.refreshToken = refreshToken",
    );
    expect(provider).toContain(
      "UserDefaults.standard.removeObject(forKey: SHARED_PREFERENCE_NAME)",
    );
  });
  test("one-shot success and failure release retained completion; nonce request remains", () => {
    expect(provider).toContain("completion = nil");
    expect(provider).toContain("callback?(result)");
    expect(provider).toContain("self.finish(.success(response))");
    expect(provider).toContain('finish(.failure(NSError(domain: "AppleProvider"');
    expect(provider).toContain("request.nonce = nonce");
    expect(provider).toContain("authorizationController.performRequests()");
  });
  test("Scenik continues to use the returned token with Supabase, not the discarded provider cache", () => {
    const auth = read("src/lib/native-auth.ts");
    expect(auth).toContain("supabase.auth.signInWithIdToken(credentials)");
    expect(auth).toContain("credentials.nonce = rawNonce");
    expect(auth).not.toMatch(/SocialLogin\.(?:getAuthorizationCode|isLoggedIn)\(/);
  });
});
