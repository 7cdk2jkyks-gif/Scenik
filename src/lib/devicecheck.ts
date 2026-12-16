import { isIOS, isNativePlatform } from "./native";

export const INTRODUCTORY_IOS_MESSAGE =
  "Your included journey is available in the Scenik iPhone app. You can still open existing journeys here, or subscribe to create new ones.";
export const INTRODUCTORY_VERIFICATION_MESSAGE =
  "We couldn't verify this iPhone yet. Your included journey hasn't been used. Please try again later, or use a subscription.";
type NativeEvidence = { supported?: boolean; token?: string; receipt?: string; saved?: boolean };
type Bridge = { postMessage(value: Record<string, unknown>): void };
function bridge(): Bridge | undefined {
  if (typeof window === "undefined" || !isNativePlatform() || !isIOS()) return undefined;
  return (window as unknown as { webkit?: { messageHandlers?: { scenikDeviceCheck?: Bridge } } })
    .webkit?.messageHandlers?.scenikDeviceCheck;
}
async function nativeRequest(
  account: string,
  action: "get" | "store",
  receipt?: string,
): Promise<NativeEvidence> {
  const native = bridge();
  if (!native) return { supported: false };
  return new Promise((resolve) => {
    const id = crypto.randomUUID();
    const finish = (value: NativeEvidence) => {
      clearTimeout(timer);
      window.removeEventListener("scenik:devicecheck", listener);
      resolve(value);
    };
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<NativeEvidence & { id?: string }>).detail;
      if (detail?.id === id) finish(detail);
    };
    const timer = setTimeout(() => finish({ supported: false }), 10000);
    window.addEventListener("scenik:devicecheck", listener);
    try {
      native.postMessage({ id, account, action, ...(receipt ? { receipt } : {}) });
    } catch {
      finish({ supported: false });
    }
  });
}
export async function requestIntroductoryDeviceEvidence(
  account: string,
  requestId: string,
  prepare: (input: {
    requestId: string;
    token?: string;
    receipt?: string;
  }) => Promise<{ proof: string; receipt: string } | null>,
): Promise<string | undefined> {
  if (!bridge()) return undefined;
  const evidence = await nativeRequest(account, "get");
  if (!evidence.supported) return undefined;
  let result: { proof: string; receipt: string } | null;
  try {
    result = await prepare({ requestId, token: evidence.token, receipt: evidence.receipt });
  } catch {
    return "verification-unavailable";
  }
  if (!result) return undefined;
  // Never localStorage, analytics, console, continuation drafts or journey history.
  await nativeRequest(account, "store", result.receipt);
  return result.proof;
}
