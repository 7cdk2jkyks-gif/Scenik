/** In-memory retry identity only; never grants access or stores device evidence.
 * The server still verifies the account, exact request hash and reservation.
 * A delivered success or different request starts a new generation identity.
 */
export function createGenerationRetryIdentity(newId: () => string = () => crypto.randomUUID()) {
  let pending: { ownerId: string; request: string; id: string } | null = null;
  return {
    requestId(ownerId: string, request: string, initialId?: string): string {
      if (pending?.ownerId === ownerId && pending.request === request) return pending.id;
      pending = { ownerId, request, id: initialId ?? newId() };
      return pending.id;
    },
    delivered(ownerId: string, id: string) {
      if (pending?.ownerId === ownerId && pending.id === id) pending = null;
    },
  };
}
