// Temporary containment: never derive this switch from client/account state.
// Re-enabling requires database privacy and API acceptance, not just UI approval.
export const COMMUNITY_ENABLED: boolean = false;

export function requireCommunityEnabled(): void {
  if (!COMMUNITY_ENABLED) throw new Error("Community is temporarily unavailable.");
}
