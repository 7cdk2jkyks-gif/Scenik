import { useEffect, type ReactNode } from "react";
import { installAppViewport } from "@/lib/app-viewport";
import { isIOS } from "@/lib/native";

export function AppViewport({ children }: { children: ReactNode }) {
  useEffect(() => installAppViewport({ nativeIOS: isIOS() }), []);
  return <div id="scenik-app-viewport">{children}</div>;
}
