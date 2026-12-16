import { isNativePlatform } from "@/lib/native";

export type ScenikHaptic = "success" | "selection" | "start" | "save" | "completion";

/** Fire-and-forget feedback for deliberate, high-value actions only. */
export async function playHaptic(kind: ScenikHaptic): Promise<void> {
  try {
    if (isNativePlatform()) {
      const { Haptics, ImpactStyle, NotificationType } = await import("@capacitor/haptics");
      if (kind === "success" || kind === "completion") {
        await Haptics.notification({ type: NotificationType.Success });
      } else if (kind === "selection") {
        await Haptics.selectionChanged();
      } else {
        await Haptics.impact({ style: ImpactStyle.Light });
      }
      return;
    }
  } catch {
    // Feedback is an enhancement and must never interrupt an action.
  }
}
