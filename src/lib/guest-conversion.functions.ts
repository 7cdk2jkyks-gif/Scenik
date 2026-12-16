import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const requestGuestEmailLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        email: z.string().max(254),
        captchaToken: z.string().min(1).max(2048),
      })
      .strict()
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { executeGuestEmailLink, verifyGuestTurnstile, updateGuestEmailWithUserToken } =
      await import("./guest-conversion.server");
    const { enforceRequestAbuseLimits } = await import("./abuse-control.server");
    const accessToken = getRequest().headers.get("authorization")?.slice(7) ?? "";
    const url = process.env.SUPABASE_URL;
    const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
    if (!url || !publishableKey) return { requested: false };
    return executeGuestEmailLink({
      enabled: process.env.SCENIK_GUEST_CONVERSION_ENABLED === "true",
      ownerId: context.userId,
      ...data,
      verifyOwner: async () => {
        const result = await context.supabase.auth.getUser(accessToken);
        if (result.error || !result.data.user) throw new Error("GUEST_OWNER_CHANGED");
        return result.data.user;
      },
      limit: () =>
        enforceRequestAbuseLimits({ operation: "account_write", verifiedUserId: context.userId }),
      verifyCaptcha: verifyGuestTurnstile,
      updateEmail: (email) =>
        updateGuestEmailWithUserToken({ url, publishableKey, accessToken, email }),
    });
  });

export const requestGuestOAuthLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        provider: z.enum(["apple", "google"]),
        captchaToken: z.string().min(1).max(2048),
      })
      .strict()
      .parse(input),
  )
  .handler(async ({ data, context }): Promise<{ url: string | null }> => {
    try {
      if (process.env.SCENIK_GUEST_CONVERSION_ENABLED !== "true") return { url: null };
      const { verifyGuestTurnstile, guestLinkRedirectUrl } =
        await import("./guest-conversion.server");
      const redirectTo = guestLinkRedirectUrl();
      const { enforceRequestAbuseLimits } = await import("./abuse-control.server");
      const token = getRequest().headers.get("authorization")?.slice(7) ?? "";
      const user = await context.supabase.auth.getUser(token);
      if (
        user.error ||
        user.data.user?.id !== context.userId ||
        user.data.user.is_anonymous !== true
      )
        return { url: null };
      await enforceRequestAbuseLimits({
        operation: "account_write",
        verifiedUserId: context.userId,
      });
      if (!(await verifyGuestTurnstile(data.captchaToken))) return { url: null };
      // The middleware client carries the authenticated request's Authorization
      // header; Auth generates owner-bound OAuth state. No admin fallback.
      const result = await context.supabase.auth.linkIdentity({
        provider: data.provider,
        options: {
          redirectTo,
          skipBrowserRedirect: true,
        },
      });
      return { url: result.error ? null : result.data.url };
    } catch {
      return { url: null };
    }
  });
