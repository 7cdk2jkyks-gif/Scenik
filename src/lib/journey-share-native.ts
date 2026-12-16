import { canShareJourneyNatively, shareJourneyNatively } from "./journey-image-native";
import { supportsImageShare } from "./journey-memory-image";
export const hasNativeJourneyShare = canShareJourneyNatively;
export async function shareJourneyFile(file: File) {
  if (hasNativeJourneyShare()) {
    await shareJourneyNatively(file);
    return;
  }
  if (!supportsImageShare(file)) throw new Error("IMAGE_SHARE_UNAVAILABLE");
  await navigator.share({ files: [file], title: "My Scenik journey" });
}
