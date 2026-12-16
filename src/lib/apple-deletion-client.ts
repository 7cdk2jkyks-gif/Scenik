export type AppleDeletionChallenge = {
  state: string;
  nonce: string;
  clientId: string;
  redirectURI: string;
};
export type AppleDeletionProof = { state: string; code: string; idToken: string };
const ORIGIN = "https://www.goscenik.com";
export function isAppleDeletionMessage(
  event: Pick<MessageEvent, "origin" | "source" | "data">,
  popup: Window,
  state: string,
): event is MessageEvent<AppleDeletionProof> {
  const d = event.data;
  return (
    event.origin === ORIGIN &&
    event.source === popup &&
    d?.type === "scenik-apple-deletion" &&
    d.state === state &&
    typeof d.code === "string" &&
    d.code.length > 0 &&
    d.code.length <= 4096 &&
    typeof d.idToken === "string" &&
    d.idToken.length > 0 &&
    d.idToken.length <= 16384
  );
}
// Call directly inside the user gesture. No SDK script, auth-session change,
// localStorage, query-string token relay, or persistent credential cache.
export function reauthenticateAppleForDeletion(
  challenge: AppleDeletionChallenge,
  native: boolean,
): Promise<AppleDeletionProof> {
  if (native)
    return import("./native-auth")
      .then((m) => m.nativeAppleDeletionProof(challenge.nonce))
      .then((proof) => ({ ...proof, state: challenge.state }));
  if (
    window.location.origin !== ORIGIN ||
    challenge.redirectURI !== `${ORIGIN}/api/public/auth/apple-deletion/callback`
  )
    return Promise.reject(new Error("Open www.goscenik.com to verify Apple account deletion."));
  const popup = window.open("about:blank", "_blank", "popup,width=520,height=720");
  if (!popup) return Promise.reject(new Error("Allow the Apple verification popup and try again."));
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearInterval(interval);
      clearTimeout(timeout);
      window.removeEventListener("message", receive);
      popup.close();
    };
    const receive = (event: MessageEvent) => {
      if (!isAppleDeletionMessage(event, popup, challenge.state)) return;
      const proof = { state: event.data.state, code: event.data.code, idToken: event.data.idToken };
      cleanup();
      resolve(proof);
    };
    const interval = setInterval(() => {
      if (popup.closed) {
        cleanup();
        reject(new Error("Apple verification was closed. Your account has not been deleted."));
      }
    }, 1000);
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error("Apple verification timed out. Your account has not been deleted."));
    }, 240000);
    window.addEventListener("message", receive);
    const query = new URLSearchParams({
      client_id: challenge.clientId,
      redirect_uri: challenge.redirectURI,
      response_type: "code id_token",
      response_mode: "form_post",
      scope: "name email",
      state: challenge.state,
      nonce: challenge.nonce,
    });
    try {
      popup.location.href = `https://appleid.apple.com/auth/authorize?${query}`;
    } catch {
      cleanup();
      reject(
        new Error("Apple verification could not be opened. Your account has not been deleted."),
      );
    }
  });
}
