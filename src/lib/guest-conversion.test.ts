import { describe, expect, test } from "bun:test";
import type { Session, User } from "@supabase/supabase-js";
import {
  adoptGuestConversion,
  guestConversionMessage,
  GUEST_LINK_FAILURE,
  linkGuestNativeIdentity,
  readGuestLinkAttempt,
  recoverGuestConversion,
  requestGuestEmail,
  saveGuestLinkAttempt,
  verifyGuestEmail,
  type GuestAuth,
  type GuestProvider,
} from "./guest-conversion";
import {
  executeGuestEmailLink,
  verifyGuestTurnstile,
  guestLinkRedirectUrl,
} from "./guest-conversion.server";
import { clearPlannerSession, readPlannerSession, writePlannerSession } from "./planner-session";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
function user(id: string, provider?: GuestProvider): User {
  return {
    id,
    is_anonymous: !provider,
    identities: provider ? [{ user_id: id, provider }] : [],
  } as User;
}
function session(u: User): Session {
  return {
    user: u,
    access_token: u.id + (u.is_anonymous ? "guest" : "linked"),
    refresh_token: "test-refresh",
  } as Session;
}
function fixture(provider: GuestProvider = "email", failure?: string) {
  const users = new Map([
    [A, user(A)],
    [B, user(B, "email")],
  ]);
  const sessions = new Map<string, Session>();
  const calls: { operation: string; input?: unknown }[] = [];
  const make = (initial: User, label: string) => {
    let current = session(initial);
    sessions.set(current.access_token, current);
    return {
      getSession: async () => ({ data: { session: current }, error: null }),
      getUser: async () => ({ data: { user: users.get(current.user.id)! }, error: null }),
      setSession: async (input: { access_token: string }) => {
        calls.push({ operation: `${label}:adopt` });
        current = sessions.get(input.access_token)!;
        return { data: { session: current, user: current.user }, error: null };
      },
      refreshSession: async () => {
        current = session(users.get(current.user.id)!);
        sessions.set(current.access_token, current);
        return { data: { session: current, user: current.user }, error: null };
      },
      verifyOtp: async (input: unknown) => complete("verify", input),
      linkIdentity: async (input: unknown) => complete("link", input),
    } as unknown as GuestAuth;
    function complete(operation: string, input: unknown) {
      calls.push({ operation, input });
      if (failure && failure !== "wrong_owner")
        return { data: { session: null, user: null }, error: { code: failure } };
      const id = failure === "wrong_owner" ? B : A;
      const linked = user(id, provider);
      users.set(id, linked);
      current = session(linked);
      sessions.set(current.access_token, current);
      return { data: { session: current, user: linked }, error: null };
    }
  };
  const auth = make(users.get(A)!, "app");
  const candidate = make(users.get(A)!, "candidate");
  return { auth, candidate, users, calls };
}

describe("same-owner guest identity conversion", () => {
  test("email verifies email_change and publishes permanent A only after proof", async () => {
    const f = fixture();
    const result = await verifyGuestEmail({
      ...f,
      ownerId: A,
      email: "Person@example.com",
      token: "12345678",
    });
    expect(result.user.id).toBe(A);
    expect(result.user.is_anonymous).toBe(false);
    expect(f.calls.find((c) => c.operation === "verify")?.input).toEqual({
      email: "person@example.com",
      token: "12345678",
      type: "email_change",
    });
    expect((await f.auth.getSession()).data.session?.user.id).toBe(A);
    expect(f.calls.filter((c) => c.operation === "app:adopt")).toHaveLength(1);
  });
  for (const provider of ["apple", "google"] as const) {
    test(`${provider} links to A with nonce and CAPTCHA; never signs in or uses a bridge`, async () => {
      const f = fixture(provider);
      const result = await linkGuestNativeIdentity({
        ...f,
        ownerId: A,
        provider,
        captchaToken: "challenge",
        obtainToken: async () => ({ token: "synthetic-id-token", nonce: "synthetic-nonce" }),
      });
      expect(result.user.id).toBe(A);
      expect(f.calls.find((c) => c.operation === "link")?.input).toEqual({
        provider,
        token: "synthetic-id-token",
        nonce: "synthetic-nonce",
        options: { captchaToken: "challenge" },
      });
    });
    for (const failure of [
      "identity_already_exists",
      "network_loss",
      "provider_failure",
      "captcha_failed",
      "wrong_owner",
    ]) {
      test(`${provider} ${failure} preserves application guest A`, async () => {
        const f = fixture(provider, failure);
        await expect(
          linkGuestNativeIdentity({
            ...f,
            ownerId: A,
            provider,
            captchaToken: "challenge",
            obtainToken: async () => ({ token: "synthetic", nonce: "nonce" }),
          }),
        ).rejects.toThrow();
        expect((await f.auth.getSession()).data.session?.user).toMatchObject({
          id: A,
          is_anonymous: true,
        });
        expect(f.calls.some((c) => c.operation === "app:adopt")).toBe(false);
      });
    }
    test(`${provider} cancellation/background account switch never adopts a result`, async () => {
      const f = fixture(provider);
      await expect(
        linkGuestNativeIdentity({
          ...f,
          ownerId: A,
          provider,
          captchaToken: "challenge",
          obtainToken: async () => {
            throw new Error("USER_CANCELLED");
          },
        }),
      ).rejects.toThrow();
      expect(f.calls.some((c) => c.operation === "link")).toBe(false);
      const switched = {
        ...f.auth,
        getUser: async () => ({ data: { user: user(B, "email") }, error: null }),
      } as GuestAuth;
      await expect(
        adoptGuestConversion({ ...f, auth: switched, ownerId: A, provider }),
      ).rejects.toThrow();
      expect(f.calls.some((c) => c.operation === "app:adopt")).toBe(false);
    });
  }
  for (const failure of ["otp_expired", "invalid_credentials", "network_loss", "wrong_owner"]) {
    test(`email ${failure} leaves guest session intact`, async () => {
      const f = fixture("email", failure);
      await expect(
        verifyGuestEmail({ ...f, ownerId: A, email: "person@example.com", token: "12345678" }),
      ).rejects.toThrow();
      expect((await f.auth.getSession()).data.session?.user).toMatchObject({
        id: A,
        is_anonymous: true,
      });
    });
  }
  test("missing CAPTCHA never invokes email or native linking", async () => {
    const f = fixture();
    let sends = 0;
    await expect(
      requestGuestEmail({
        auth: f.auth,
        ownerId: A,
        email: "person@example.com",
        captchaToken: "",
        send: async () => {
          sends++;
          return { requested: true };
        },
      }),
    ).rejects.toThrow("CAPTCHA_REQUIRED");
    await expect(
      linkGuestNativeIdentity({
        ...f,
        ownerId: A,
        provider: "apple",
        captchaToken: "",
        obtainToken: async () => {
          throw Error("must not open");
        },
      }),
    ).rejects.toThrow("CAPTCHA_REQUIRED");
    expect(sends).toBe(0);
    expect(f.calls).toEqual([]);
  });
  test("recovery verifies backend owner/identity before refreshing an interrupted conversion", async () => {
    const f = fixture();
    expect(await recoverGuestConversion({ auth: f.auth, ownerId: A, provider: "email" })).toBe(
      false,
    );
    f.users.set(A, user(A, "email"));
    expect(await recoverGuestConversion({ auth: f.auth, ownerId: A, provider: "email" })).toBe(
      true,
    );
    expect((await f.auth.getSession()).data.session?.user).toMatchObject({
      id: A,
      is_anonymous: false,
    });
    await expect(
      recoverGuestConversion({ auth: f.auth, ownerId: B, provider: "email" }),
    ).rejects.toThrow("GUEST_OWNER_CHANGED");
  });
  test("termination recovery marker contains no auth material or email", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
      removeItem: (key: string) => {
        values.delete(key);
      },
    };
    saveGuestLinkAttempt(storage, { ownerId: A, provider: "email", startedAt: Date.now() });
    expect(readGuestLinkAttempt(storage)?.ownerId).toBe(A);
    expect([...values.values()].join()).not.toMatch(/token|password|@|secret/);
  });
  test("canonical planner data survives conversion, and logout/B never expose A", async () => {
    clearPlannerSession();
    writePlannerSession({
      ownerId: A,
      planner: {
        start: "Oxford",
        end: "Bath",
        stops: [],
        moods: ["Peaceful"],
        themes: ["Forest"],
        requestedExtraMinutes: 30,
      },
      result: null,
      routeSummary: null,
    });
    const before = readPlannerSession(A);
    await verifyGuestEmail({
      ...fixture(),
      ownerId: A,
      email: "person@example.com",
      token: "12345678",
    });
    expect(readPlannerSession(A)).toEqual(before);
    expect(readPlannerSession(B)).toBeNull();
    clearPlannerSession(A);
    expect(readPlannerSession(A)).toBeNull();
  });
  test("collisions and provider failures share non-enumerating customer copy", () => {
    for (const code of ["identity_already_exists", "email_exists", "provider_failure"])
      expect(guestConversionMessage(new Error(code))).toBe(GUEST_LINK_FAILURE);
  });
});

describe("authenticated guest email server boundary", () => {
  test("web linking requires an explicit trusted environment origin, with no Production fallback", () => {
    expect(guestLinkRedirectUrl("https://test.scenik.example")).toBe(
      "https://test.scenik.example/auth",
    );
    expect(guestLinkRedirectUrl("http://127.0.0.1:8080")).toBe("http://127.0.0.1:8080/auth");
    for (const origin of [
      "",
      "http://untrusted.example",
      "https://a:b@test.example",
      "https://test.example/path",
      "https://test.example?next=elsewhere",
    ]) {
      expect(() => guestLinkRedirectUrl(origin)).toThrow();
    }
  });
  test("Turnstile validates server-side success, action and hostname and fails closed on outages", async () => {
    const fetchBefore = globalThis.fetch;
    const secretBefore = process.env.SCENIK_GUEST_LINK_TURNSTILE_SECRET;
    const hostsBefore = process.env.SCENIK_GUEST_LINK_CAPTCHA_HOSTNAMES;
    process.env.SCENIK_GUEST_LINK_TURNSTILE_SECRET = "synthetic-server-secret";
    process.env.SCENIK_GUEST_LINK_CAPTCHA_HOSTNAMES = "test.example";
    try {
      for (const [response, expected] of [
        [{ success: true, action: "guest-conversion", hostname: "test.example" }, true],
        [{ success: false, action: "guest-conversion", hostname: "test.example" }, false],
        [{ success: true, action: "wrong", hostname: "test.example" }, false],
        [{ success: true, action: "guest-conversion", hostname: "other.example" }, false],
      ] as const) {
        globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
          expect(String(url)).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
          const body = init?.body as URLSearchParams;
          expect(body.get("response")).toBe("challenge");
          expect(body.get("secret")).toBe("synthetic-server-secret");
          return Response.json(response);
        }) as typeof fetch;
        expect(await verifyGuestTurnstile("challenge")).toBe(expected);
      }
      globalThis.fetch = (async (_url: RequestInfo | URL) => {
        throw new Error("network unavailable");
      }) as unknown as typeof fetch;
      expect(await verifyGuestTurnstile("challenge")).toBe(false);
      delete process.env.SCENIK_GUEST_LINK_TURNSTILE_SECRET;
      expect(await verifyGuestTurnstile("challenge")).toBe(false);
    } finally {
      globalThis.fetch = fetchBefore;
      if (secretBefore === undefined) delete process.env.SCENIK_GUEST_LINK_TURNSTILE_SECRET;
      else process.env.SCENIK_GUEST_LINK_TURNSTILE_SECRET = secretBefore;
      if (hostsBefore === undefined) delete process.env.SCENIK_GUEST_LINK_CAPTCHA_HOSTNAMES;
      else process.env.SCENIK_GUEST_LINK_CAPTCHA_HOSTNAMES = hostsBefore;
    }
  });
  test("normalizes email and verifies owner, budget and CAPTCHA before updateUser equivalent", async () => {
    const steps: string[] = [];
    const result = await executeGuestEmailLink({
      enabled: true,
      ownerId: A,
      email: " Person@Example.com ",
      captchaToken: "challenge",
      verifyOwner: async () => {
        steps.push("owner");
        return user(A);
      },
      limit: async () => {
        steps.push("limit");
      },
      verifyCaptcha: async (token) => {
        expect(token).toBe("challenge");
        steps.push("captcha");
        return true;
      },
      updateEmail: async (email) => {
        expect(email).toBe("person@example.com");
        steps.push("update");
        return { id: A };
      },
    });
    expect(result).toEqual({ requested: true });
    expect(steps).toEqual(["owner", "limit", "captcha", "update"]);
  });
  for (const denied of ["disabled", "owner", "limit", "captcha", "collision"]) {
    test(`${denied} fails closed without reflecting identity details`, async () => {
      let updates = 0;
      expect(
        await executeGuestEmailLink({
          enabled: denied !== "disabled",
          ownerId: A,
          email: "person@example.com",
          captchaToken: "challenge",
          verifyOwner: async () => user(denied === "owner" ? B : A),
          limit: async () => {
            if (denied === "limit") throw Error("limited");
          },
          verifyCaptcha: async () => denied !== "captcha",
          updateEmail: async () => {
            updates++;
            throw Error("email exists private");
          },
        }),
      ).toEqual({ requested: false });
      expect(updates).toBe(denied === "collision" ? 1 : 0);
    });
  }
  test("conversion source has no admin create/delete/migrate or sign-in fallback", async () => {
    const core = await Bun.file(`${process.cwd()}/src/lib/guest-conversion.ts`).text();
    expect(core).not.toMatch(/signInWithOtp|signInWithIdToken|signUp\(|\.admin\.|from\(/);
    const server = await Bun.file(`${process.cwd()}/src/lib/guest-conversion.functions.ts`).text();
    expect(server).toContain("requireSupabaseAuth");
    expect(server).not.toContain("SERVICE_ROLE");
  });
});
