import { describe, expect, test } from "bun:test";
import { createClient, type User } from "@supabase/supabase-js";
import { linkGuestNativeIdentity } from "./guest-conversion";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
function jwt(anonymous: boolean) {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: A, exp: Math.floor(Date.now() / 1000) + 3600, is_anonymous: anonymous })}.synthetic-signature`;
}

describe("installed Supabase SDK identity-link transport", () => {
  for (const provider of ["apple", "google"] as const) {
    for (const collision of [false, true]) {
      test(`${provider} ${collision ? "collision" : "success"} uses owner-authenticated link_identity`, async () => {
        let linked = false;
        let linkRequests = 0;
        const guestToken = jwt(true);
        const currentUser = () =>
          ({
            id: A,
            is_anonymous: !linked,
            identities: linked ? [{ user_id: A, provider }] : [],
          }) as User;
        const transport = (async (request: RequestInfo | URL, init?: RequestInit) => {
          const url = new URL(String(request));
          if (url.pathname === "/auth/v1/user") return Response.json(currentUser());
          expect(url.pathname).toBe("/auth/v1/token");
          expect(url.searchParams.get("grant_type")).toBe("id_token");
          expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${guestToken}`);
          expect(JSON.parse(String(init?.body))).toEqual({
            provider,
            id_token: "provider-test-token",
            nonce: "raw-test-nonce",
            link_identity: true,
            gotrue_meta_security: { captcha_token: "challenge" },
          });
          linkRequests++;
          if (collision)
            return Response.json(
              { error_code: "identity_already_exists", msg: "synthetic collision" },
              { status: 422 },
            );
          linked = true;
          return Response.json({
            access_token: jwt(false),
            refresh_token: "synthetic-new-refresh",
            token_type: "bearer",
            expires_in: 3600,
            user: currentUser(),
          });
        }) as typeof fetch;
        const make = () =>
          createClient("https://auth.example.test", "synthetic-public", {
            auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
            global: { fetch: transport },
          }).auth;
        const auth = make();
        const candidate = make();
        await auth.setSession({ access_token: guestToken, refresh_token: "synthetic-refresh" });
        const action = () =>
          linkGuestNativeIdentity({
            auth,
            candidate,
            ownerId: A,
            provider,
            captchaToken: "challenge",
            obtainToken: async () => ({ token: "provider-test-token", nonce: "raw-test-nonce" }),
          });
        if (collision) await expect(action()).rejects.toThrow("GUEST_LINK_FAILED");
        else expect((await action()).user.id).toBe(A);
        expect(linkRequests).toBe(1);
        expect((await auth.getSession()).data.session?.user).toMatchObject({
          id: A,
          is_anonymous: collision,
        });
      });
    }
    test(`${provider} web linking forwards the verified user header without admin/session creation`, async () => {
      let requests = 0;
      const auth = createClient("https://auth.example.test", "synthetic-public", {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        global: {
          headers: { Authorization: "Bearer caller-guest-token" },
          fetch: (async (request: RequestInfo | URL, init?: RequestInit) => {
            const url = new URL(String(request));
            expect(url.pathname).toBe("/auth/v1/user/identities/authorize");
            expect(url.searchParams.get("provider")).toBe(provider);
            expect(url.searchParams.get("redirect_to")).toBe("https://www.goscenik.com/auth");
            expect(new Headers(init?.headers).get("authorization")).toBe(
              "Bearer caller-guest-token",
            );
            requests++;
            return Response.json({ url: "https://provider.example.test/authorize" });
          }) as typeof fetch,
        },
      }).auth;
      const result = await auth.linkIdentity({
        provider,
        options: { redirectTo: "https://www.goscenik.com/auth", skipBrowserRedirect: true },
      });
      expect(result.error).toBeNull();
      expect(requests).toBe(1);
      expect((await auth.getSession()).data.session).toBeNull();
    });
  }
});
