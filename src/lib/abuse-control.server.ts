import { createHmac } from "node:crypto";
import { getRequest } from "@tanstack/react-start/server";
import { canonicalVerifiedUserId } from "./verified-user-id.server";

export type AbuseOperation =
  | "community_read"
  | "public_metadata"
  | "comment_write"
  | "saved_search_write"
  | "road_report_write"
  | "copy_route_write"
  | "reaction_write"
  | "account_write"
  | "native_google_exchange"
  | "native_google_replay";

const POLICIES: Record<AbuseOperation, { limit: number; windowSeconds: number }> = {
  community_read: { limit: 120, windowSeconds: 60 },
  public_metadata: { limit: 120, windowSeconds: 60 },
  comment_write: { limit: 20, windowSeconds: 60 * 60 },
  saved_search_write: { limit: 30, windowSeconds: 60 * 60 },
  road_report_write: { limit: 30, windowSeconds: 60 * 60 },
  copy_route_write: { limit: 10, windowSeconds: 60 * 60 },
  reaction_write: { limit: 120, windowSeconds: 60 * 60 },
  account_write: { limit: 120, windowSeconds: 60 * 60 },
  native_google_exchange: { limit: 30, windowSeconds: 10 * 60 },
  native_google_replay: { limit: 3, windowSeconds: 10 * 60 },
};

type AbuseLimitClient = {
  rpc(
    name: "consume_abuse_operation",
    args: {
      p_signal_hash: string;
      p_operation: AbuseOperation;
      p_limit: number;
      p_window_seconds: number;
    },
  ): PromiseLike<{ data: boolean | null; error: unknown }>;
};

export type AbuseSignalKind = "network" | "account" | "token";

function networkValue(request: Request): string | null {
  const value =
    request.headers.get("x-vercel-forwarded-for") ??
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for");
  const first = value?.split(",", 1)[0]?.trim();
  return first && first.length <= 64 ? first.toLowerCase() : null;
}

export function hashAbuseSignal(input: {
  kind: AbuseSignalKind;
  value: string;
  secret?: string;
}): string | null {
  const secret = input.secret ?? process.env.SCENIK_ABUSE_HASH_SECRET;
  if (!secret || secret.length < 32 || !input.value || input.value.length > 8_192) return null;
  return createHmac("sha256", secret).update(`${input.kind}:${input.value}`).digest("hex");
}

export async function consumeAbuseLimit(input: {
  client: AbuseLimitClient;
  operation: AbuseOperation;
  signalHash: string | null;
}): Promise<void> {
  if (!input.signalHash) throw new Error("ABUSE_LIMIT_UNAVAILABLE");
  const policy = POLICIES[input.operation];
  try {
    const { data, error } = await input.client.rpc("consume_abuse_operation", {
      p_signal_hash: input.signalHash,
      p_operation: input.operation,
      p_limit: policy.limit,
      p_window_seconds: policy.windowSeconds,
    });
    if (error) throw new Error("ABUSE_LIMIT_UNAVAILABLE");
    if (data !== true) throw new Error("ABUSE_RATE_LIMITED");
  } catch (error) {
    if (error instanceof Error && error.message === "ABUSE_RATE_LIMITED") throw error;
    throw new Error("ABUSE_LIMIT_UNAVAILABLE");
  }
}

function safeAbuseEvent(operation: AbuseOperation): string {
  if (operation === "community_read" || operation === "public_metadata")
    return "community_read_rate_limited";
  if (operation === "native_google_replay") return "google_token_replay_blocked";
  if (operation === "native_google_exchange") return "signup_rate_limited";
  return "write_rate_limited";
}

export async function enforceRequestAbuseLimits(input: {
  operation: AbuseOperation;
  verifiedUserId?: string;
  opaqueToken?: string;
  includeNetwork?: boolean;
}): Promise<void> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const request = getRequest();
  const signals: Array<{ kind: AbuseSignalKind; value: string }> = [];
  if (input.includeNetwork !== false) {
    const network = networkValue(request);
    if (network) signals.push({ kind: "network", value: network });
  }
  if (input.verifiedUserId) {
    const userId = canonicalVerifiedUserId(input.verifiedUserId);
    if (!userId) throw new Error("ABUSE_LIMIT_UNAVAILABLE");
    signals.push({ kind: "account", value: userId });
  }
  if (input.opaqueToken) signals.push({ kind: "token", value: input.opaqueToken });
  if (!signals.length) throw new Error("ABUSE_LIMIT_UNAVAILABLE");
  try {
    for (const signal of signals) {
      await consumeAbuseLimit({
        client: supabaseAdmin as unknown as AbuseLimitClient,
        operation: input.operation,
        signalHash: hashAbuseSignal(signal),
      });
    }
  } catch (error) {
    console.info("[abuse-control]", {
      event: safeAbuseEvent(input.operation),
      operation: input.operation,
      errorCode: error instanceof Error ? error.message : "ABUSE_LIMIT_UNAVAILABLE",
    });
    throw error;
  }
}
