export async function deleteAccountAtAuthoritativeBoundary(input: {
  verifiedUserId: string;
  deleteUser(userId: string): Promise<{ error: unknown | null }>;
}): Promise<{ ok: true }> {
  const { error } = await input.deleteUser(input.verifiedUserId);
  if (error) throw new Error("ACCOUNT_DELETION_FAILED");
  return { ok: true };
}
