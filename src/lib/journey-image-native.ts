import { Capacitor, registerPlugin } from "@capacitor/core";
import { isIOS } from "./native";

const nativeShare = registerPlugin<{
  shareImage(input: { png: string }): Promise<{ completed: boolean }>;
}>("ScenikImageShare");

export function canShareJourneyNatively() {
  return isIOS() && Capacitor.isPluginAvailable("ScenikImageShare");
}

/** Only a locally generated PNG enters the bridge; no paths, addresses or remote URLs. */
export async function shareJourneyNatively(
  file: File,
  send = (input: { png: string }) => nativeShare.shareImage(input),
) {
  if (file.type !== "image/png" || !file.size || file.size > 8_000_000)
    throw new Error("IMAGE_SHARE_INVALID");
  const png = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("IMAGE_SHARE_UNAVAILABLE"));
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== "string" || !result.startsWith("data:image/png;base64,"))
        reject(new Error("IMAGE_SHARE_INVALID"));
      else resolve(result.slice("data:image/png;base64,".length));
    };
    reader.readAsDataURL(file);
  });
  return send({ png });
}
