import { plannerCoordinates, plannerOriginLabel } from "./planner-location";

/** Never split a coordinate pair into a customer-visible latitude. */
export function journeyEndpointLabel(address: string, fallback: string, resolved?: string | null) {
  try {
    if (plannerCoordinates(address)) return plannerOriginLabel(address, resolved);
  } catch {
    return "Current location";
  }
  if (/^\s*[-+]?\d+(?:\.\d+)?\s*$/.test(address)) return "Current location";
  return address.split(",")[0]?.trim() || fallback;
}
export function resumedJourneyLabel(generatedAt: string | null): string {
  const date = generatedAt ? new Date(generatedAt) : null;
  if (!date || !Number.isFinite(date.getTime()))
    return "Resumed introductory journey · Original generation time unavailable";
  return `Resumed introductory journey · Originally generated ${new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZoneName: "short",
  }).format(date)}`;
}
