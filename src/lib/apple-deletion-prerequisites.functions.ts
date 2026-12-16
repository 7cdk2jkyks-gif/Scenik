import { requireAppleDeletionEnabled } from "./apple-deletion-gate.server";
import { createServerFn } from "@tanstack/react-start";
import { setCookie, getCookie, deleteCookie } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const prepareAppleDeletion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ platform: z.enum(["native", "web"]) }))
  .handler(async ({ context, data: request }) => {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { requiresAppleDeletion } = await import("./apple-account-deletion.server");
      const { linkedAppleSubject, prepareAppleDeletionChallenge, APPLE_DELETION_COOKIE } =
        await import("./apple-deletion-prerequisites.server");
      const { data, error } = await supabaseAdmin.auth.admin.getUserById(context.userId);
      if (error || !data.user) throw new Error();
      if (!requiresAppleDeletion(data.user, context.userId)) return { required: false as const };
      requireAppleDeletionEnabled(context.userId);
      const { enforceRequestAbuseLimits } = await import("./abuse-control.server");
      await enforceRequestAbuseLimits({
        operation: "account_write",
        verifiedUserId: context.userId,
      });
      const challenge = prepareAppleDeletionChallenge(
        context.userId,
        linkedAppleSubject(data.user, context.userId),
        process.env,
        Date.now(),
        request.platform,
      );
      setCookie(APPLE_DELETION_COOKIE, challenge.cookie, {
        secure: true,
        httpOnly: true,
        sameSite: "none",
        path: "/",
        maxAge: 300,
      });
      return {
        required: true as const,
        state: challenge.state,
        nonce: challenge.nonce,
        clientId: challenge.clientId,
        redirectURI: challenge.redirectURI,
      };
    } catch {
      throw new Error(
        "Apple deletion preparation is unavailable. Your account has not been deleted.",
      );
    }
  });

export const finishAppleDeletion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      state: z.string().min(1).max(4096),
      code: z.string().min(1).max(4096),
      idToken: z.string().min(1).max(16384),
    }),
  )
  .handler(async ({ context, data }) => {
    requireAppleDeletionEnabled(context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { completeAppleAccountDeletion } = await import("./apple-account-deletion.server");
    const { APPLE_DELETION_COOKIE } = await import("./apple-deletion-prerequisites.server");
    const cookie = getCookie(APPLE_DELETION_COOKIE) ?? "";
    try {
      const { enforceRequestAbuseLimits } = await import("./abuse-control.server");
      try {
        await enforceRequestAbuseLimits({
          operation: "account_write",
          verifiedUserId: context.userId,
        });
      } catch {
        throw new Error(
          "Apple deletion is temporarily unavailable. Account deletion was not attempted. Please retry later.",
        );
      }
      return await completeAppleAccountDeletion({
        ...data,
        owner: context.userId,
        cookie,
        readUser: async () => {
          const { data: current, error } = await supabaseAdmin.auth.admin.getUserById(
            context.userId,
          );
          if (error || !current.user) throw new Error();
          return current.user;
        },
        deleteUser: (owner) => supabaseAdmin.auth.admin.deleteUser(owner),
      });
    } finally {
      deleteCookie(APPLE_DELETION_COOKIE, {
        path: "/",
        secure: true,
        httpOnly: true,
        sameSite: "none",
      });
    }
  });
