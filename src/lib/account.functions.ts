import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { deleteAccountAtAuthoritativeBoundary } from "./account-deletion";

export const deleteMyAccount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const userId = context.userId;

    const { requiresAppleDeletion } = await import("./apple-account-deletion.server");
    const { data, error } = await supabaseAdmin.auth.admin.getUserById(userId);
    if (error || !data.user) throw new Error("Account verification failed. Please sign in again.");
    if (requiresAppleDeletion(data.user, userId))
      throw new Error("Please verify your linked Apple account before deleting your account.");

    // auth.users is the authoritative deletion boundary. Every user-owned
    // application table, including journey_preferences, has an ON DELETE
    // CASCADE foreign key. PostgreSQL applies those cascades atomically.
    return deleteAccountAtAuthoritativeBoundary({
      verifiedUserId: userId,
      deleteUser: (verifiedUserId) => supabaseAdmin.auth.admin.deleteUser(verifiedUserId),
    });
  });
