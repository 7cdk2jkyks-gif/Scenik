import { describe, expect, test } from "bun:test";

describe("guest conversion presentation and routing", () => {
  test("explicit opt-in entry remains gated until non-production configuration is ready", async () => {
    const route = await Bun.file(`${process.cwd()}/src/routes/auth.tsx`).text();
    const guest = await Bun.file(`${process.cwd()}/src/routes/_authenticated/route.tsx`).text();
    expect(route).toContain('VITE_SCENIK_GUEST_CONVERSION_ENABLED === "true"');
    expect(route).toContain("pending?.ownerId === session.user.id");
    expect(guest).toContain("Keep my Scenik");
    expect(route).toContain("requireSafeEmailSession(supabase.auth)");
  });
  test("chooser is inline, preserves guest escape and never offers automatic account merging", async () => {
    const source = await Bun.file(
      `${process.cwd()}/src/components/GuestAccountConversion.tsx`,
    ).text();
    for (const copy of [
      "Continue with Apple",
      "Continue with Google",
      "Continue with email",
      "Return to your journeys",
      "Your Scenik is saved",
      "Choose another method",
    ])
      expect(source).toContain(copy);
    expect(source).toContain('autoComplete="one-time-code"');
    expect(source).toContain('role="alert"');
    expect(source).toContain('action="guest-conversion"');
    expect(source).not.toContain("signOut(");
    expect(source).not.toContain('to="/auth"');
  });
  test("native conversion obtains credentials only and never enters sign-in fallback", async () => {
    const source = await Bun.file(`${process.cwd()}/src/lib/native-auth.ts`).text();
    const conversion = source
      .split("export async function nativeIdentityForGuest")[1]
      .split("export async function nativeSignIn")[0];
    expect(conversion).toContain("sha256Hex(rawNonce)");
    expect(conversion).toContain("result.payload?.nonce !== result.hashedNonce");
    expect(conversion).not.toMatch(/signInWithIdToken|googleBridge|verifyOtp|setSession/);
  });
});
