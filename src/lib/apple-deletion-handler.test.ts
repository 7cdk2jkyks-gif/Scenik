import { test, mock } from "bun:test";
import assert from "node:assert/strict";
let current: {
  id: string;
  identities: Array<{ provider: string; identity_data?: Record<string, unknown> }>;
};
let deletes: string[] = [];
mock.module("@tanstack/react-start", () => ({
  createServerFn: () => ({
    middleware() {
      return this;
    },
    inputValidator() {
      return this;
    },
    handler(fn: unknown) {
      return fn;
    },
  }),
}));
mock.module("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
mock.module("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    auth: {
      admin: {
        getUserById: async () => ({ data: { user: current }, error: null }),
        deleteUser: async (id: string) => {
          deletes.push(id);
          return { error: null };
        },
      },
    },
  },
}));
mock.module("@tanstack/react-start/server", () => ({
  setCookie: () => {
    throw new Error("unexpected cookie write");
  },
  getCookie: () => {
    throw new Error("unexpected cookie read");
  },
  deleteCookie: () => {
    throw new Error("unexpected cookie delete");
  },
}));
const owner = "00000000-0000-4000-8000-000000000001";
test("existing deletion endpoint preserves email-only deletion and blocks linked Apple bypass", async () => {
  const { deleteMyAccount } = await import("./account.functions");
  const handler = deleteMyAccount as unknown as (arg: {
    context: { userId: string };
  }) => Promise<unknown>;
  deletes = [];
  current = { id: owner, identities: [{ provider: "email" }] };
  assert.deepEqual(await handler({ context: { userId: owner } }), { ok: true });
  assert.deepEqual(deletes, [owner]);
  deletes = [];
  current = {
    id: owner,
    identities: [{ provider: "email" }, { provider: "apple", identity_data: { sub: "linked" } }],
  };
  await assert.rejects(handler({ context: { userId: owner } }), /verify your linked Apple/);
  assert.deepEqual(deletes, []);
  current = { id: "other", identities: [{ provider: "email" }] };
  await assert.rejects(handler({ context: { userId: owner } }));
  assert.deepEqual(deletes, []);
});

test("preparation and finalization exclude owner and other accounts; email-only preparation remains available", async () => {
  const enabled = process.env.SCENIK_APPLE_DELETION_ENABLED;
  const allowed = process.env.SCENIK_APPLE_DELETION_TEST_USER_ID;
  process.env.SCENIK_APPLE_DELETION_ENABLED = "true";
  process.env.SCENIK_APPLE_DELETION_TEST_USER_ID = "00000000-0000-4000-8000-000000000099";
  try {
    const functions = await import("./apple-deletion-prerequisites.functions");
    type Handler = (arg: {
      context: { userId: string };
      data: Record<string, string>;
    }) => Promise<unknown>;
    const prepare = functions.prepareAppleDeletion as unknown as Handler;
    const finish = functions.finishAppleDeletion as unknown as Handler;
    for (const id of [owner, "00000000-0000-4000-8000-000000000003"]) {
      current = { id, identities: [{ provider: "apple", identity_data: { sub: "linked" } }] };
      await assert.rejects(
        prepare({ context: { userId: id }, data: { platform: "web" } }),
        /preparation is unavailable/,
      );
      await assert.rejects(
        finish({
          context: { userId: id },
          data: { state: "fixture", code: "fixture", idToken: "fixture" },
        }),
        /not enabled/,
      );
    }
    current = { id: owner, identities: [{ provider: "email" }] };
    assert.deepEqual(await prepare({ context: { userId: owner }, data: { platform: "web" } }), {
      required: false,
    });
  } finally {
    if (enabled === undefined) delete process.env.SCENIK_APPLE_DELETION_ENABLED;
    else process.env.SCENIK_APPLE_DELETION_ENABLED = enabled;
    if (allowed === undefined) delete process.env.SCENIK_APPLE_DELETION_TEST_USER_ID;
    else process.env.SCENIK_APPLE_DELETION_TEST_USER_ID = allowed;
  }
});
