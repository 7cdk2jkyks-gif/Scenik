import { useEffect, useRef } from "react";

type CaptchaProvider = "turnstile" | "hcaptcha";

type CaptchaApi = {
  render(container: HTMLElement, options: Record<string, unknown>): string | number;
  remove?(id: string | number): void;
};

declare global {
  interface Window {
    turnstile?: CaptchaApi;
    hcaptcha?: CaptchaApi;
  }
}

const SCRIPT_IDS: Record<CaptchaProvider, string> = {
  turnstile: "scenik-turnstile-api",
  hcaptcha: "scenik-hcaptcha-api",
};

const SCRIPT_URLS: Record<CaptchaProvider, string> = {
  turnstile: "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit",
  hcaptcha: "https://js.hcaptcha.com/1/api.js?render=explicit",
};

export function SupabaseCaptcha(props: {
  provider: CaptchaProvider;
  siteKey: string;
  action?: string;
  onToken(token: string | null): void;
}) {
  const { onToken, provider, siteKey, action } = props;
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let disposed = false;
    let widgetId: string | number | undefined;
    const render = () => {
      const api = window[provider];
      if (disposed || !api || !container.current || widgetId !== undefined) return;
      widgetId = api.render(container.current, {
        sitekey: siteKey,
        // Compact widgets fit the padded 320px auth card without clipping controls.
        size: "compact",
        ...(action ? { action } : {}),
        callback: (token: string) => onToken(token),
        "expired-callback": () => onToken(null),
        "error-callback": () => onToken(null),
      });
    };
    let script = document.getElementById(SCRIPT_IDS[provider]) as HTMLScriptElement | null;
    if (!script) {
      script = document.createElement("script");
      script.id = SCRIPT_IDS[provider];
      script.src = SCRIPT_URLS[provider];
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
    script.addEventListener("load", render);
    render();
    return () => {
      disposed = true;
      script?.removeEventListener("load", render);
      if (widgetId !== undefined) window[provider]?.remove?.(widgetId);
      onToken(null);
    };
  }, [onToken, provider, siteKey, action]);

  return <div ref={container} className="min-h-16 overflow-hidden" aria-label="Security check" />;
}
