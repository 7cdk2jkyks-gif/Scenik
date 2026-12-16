export type ProductEntitlement = "non_subscriber" | "premium_trial" | "premium";

export const PRODUCT_FEATURES = [
  "browse_explore",
  "browse_community_lite",
  "view_public_journey",
  "view_catalogue",
  "edit_preferences",
  "manage_account",
  "view_existing_saved_journey",
  "redrive_saved_journey",
  "replay_demo",
  "preview_narration_demo",
  "start_or_restore_premium",
  "live_route_generation",
  "start_new_journey",
  "unlimited_journeys",
  "all_moods",
  "all_themes",
  "scenic_narration",
  "multi_stop",
  "save_new_journey",
  "unlimited_saved_journeys",
] as const;

export type ProductFeature = (typeof PRODUCT_FEATURES)[number];

const NON_SUBSCRIBER_FEATURES = new Set<ProductFeature>([
  "browse_explore",
  "browse_community_lite",
  "view_public_journey",
  "view_catalogue",
  "edit_preferences",
  "manage_account",
  "view_existing_saved_journey",
  "replay_demo",
  "preview_narration_demo",
  "start_or_restore_premium",
]);

export function productFeatureAllowed(
  entitlement: ProductEntitlement,
  feature: ProductFeature,
): boolean {
  return entitlement === "premium" || entitlement === "premium_trial"
    ? true
    : NON_SUBSCRIBER_FEATURES.has(feature);
}

export const FUTURE_POLICY_ACTIVATION = "dormant" as const;
