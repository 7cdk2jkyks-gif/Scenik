import { z } from "zod";
import { directions, lastPlanData } from "./offline-cache";

export const CHECKPOINT_MAX_BYTES = 2_000_000;
export const CHECKPOINT_LIFETIME_MS = 12 * 60 * 60 * 1000;
export const checkpointSchema = z
  .object({
    version: z.literal(1),
    owner: z.string().uuid(),
    expiresAt: z.number().finite().positive(),
    result: lastPlanData.extend({ journey_history_id: z.string().uuid().optional() }),
    recoveryDirections: directions.nullable(),
    rerouteLastAt: z.number().finite().nonnegative().nullable(),
  })
  .strict();
export type ActiveJourneyCheckpoint = z.infer<typeof checkpointSchema>;
export type CheckpointEvent = "start" | "replacement" | "reroute_attempt" | "resume";
export type MemoryReply = {
  document?: number;
  generation?: number;
  revision?: number;
  value?: string | null;
  events?: Array<{
    event: string;
    uptimeSeconds: number;
    document: number;
    checkpointPresent: boolean;
  }>;
};
export type MemoryBridge = (request: Record<string, unknown>) => Promise<MemoryReply>;

export function parseCheckpoint(value: string, owner: string, now = Date.now()) {
  if (new TextEncoder().encode(value).byteLength > CHECKPOINT_MAX_BYTES)
    throw new Error("CHECKPOINT_SIZE");
  const checkpoint = checkpointSchema.parse(JSON.parse(value));
  if (
    checkpoint.owner !== owner ||
    checkpoint.expiresAt <= now ||
    checkpoint.expiresAt > now + CHECKPOINT_LIFETIME_MS ||
    (checkpoint.rerouteLastAt !== null && checkpoint.rerouteLastAt > now)
  ) {
    throw new Error("CHECKPOINT_INVALID");
  }
  return checkpoint;
}

/** One queue per document. Clear/owner changes invalidate queued and awaiting work
 * immediately; the native generation additionally fences already-sent messages. */
export function createActiveJourneyMemory(bridge: MemoryBridge) {
  let queue: Promise<unknown> = Promise.resolve();
  let document: number | undefined;
  let owner: string | null = null;
  let generation: number | undefined;
  let revision = 0;
  let fence = 0;
  let binding = 0;
  let boot: Promise<void> | undefined;
  const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work);
    queue = next.catch(() => undefined);
    return next;
  };
  const start = () =>
    (boot ??= enqueue(async () => {
      document = (await bridge({ action: "boot" })).document;
      if (document === undefined) throw new Error("CHECKPOINT_UNAVAILABLE");
    }));
  const token = () => fence;
  const current = (expected: number, expectedOwner: string) =>
    expected === fence && owner === expectedOwner && generation !== undefined;
  return {
    start,
    token,
    current,
    ownedBy: (expectedOwner: string) => owner === expectedOwner,
    bind(nextOwner: string | null) {
      if (owner === nextOwner && generation !== undefined) return queue.then(() => undefined);
      owner = nextOwner;
      generation = undefined;
      ++fence;
      const expectedBinding = ++binding;
      const initialized = start();
      void initialized.catch(() => undefined);
      return enqueue(async () => {
        await initialized;
        if (binding !== expectedBinding || owner !== nextOwner) return;
        const reply = await bridge({ action: "bind", document, owner: nextOwner });
        // A clear may have invalidated this bind while it was awaiting an ACK.
        // Retain its lease for the queued clear, but never for a different owner.
        if (binding !== expectedBinding || owner !== nextOwner) return;
        generation = reply.generation;
        revision = reply.revision ?? 0;
      });
    },
    read(expectedOwner: string) {
      const expected = fence;
      return enqueue(async () => {
        if (!current(expected, expectedOwner)) return null;
        const reply = await bridge({ action: "read", document, generation, owner });
        if (!current(expected, expectedOwner) || !reply.value) return null;
        try {
          return parseCheckpoint(reply.value, expectedOwner);
        } catch {
          const cleared = await bridge({ action: "clear", document, generation, owner });
          if (current(expected, expectedOwner)) {
            generation = cleared.generation;
            revision = 0;
            fence++;
          }
          return null;
        }
      });
    },
    write(checkpoint: ActiveJourneyCheckpoint, event: CheckpointEvent) {
      const expected = fence;
      // Snapshot before enqueue; never capture a mutable React result reference.
      const value = JSON.stringify(checkpointSchema.parse(checkpoint));
      parseCheckpoint(value, checkpoint.owner);
      return enqueue(async () => {
        if (!current(expected, checkpoint.owner)) throw new Error("CHECKPOINT_STALE");
        const nextRevision = ++revision;
        const reply = await bridge({
          action: "write",
          document,
          generation,
          owner,
          version: 1,
          revision: nextRevision,
          value,
          event,
        });
        if (!current(expected, checkpoint.owner) || reply.revision !== nextRevision) {
          throw new Error("CHECKPOINT_STALE");
        }
      });
    },
    clear() {
      ++fence;
      const clearingOwner = owner;
      return enqueue(async () => {
        if (generation === undefined || clearingOwner !== owner || !owner) return;
        const reply = await bridge({ action: "clear", document, generation, owner });
        if (clearingOwner === owner) {
          generation = reply.generation;
          revision = 0;
        }
      });
    },
    diagnostics() {
      void start().catch(() => undefined);
      return enqueue(() => bridge({ action: "diagnostics", document }));
    },
  };
}
