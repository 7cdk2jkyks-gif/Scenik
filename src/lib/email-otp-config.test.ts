import { expect, test } from "bun:test";
import { EMAIL_OTP_LENGTH } from "./email-otp";

test("new and returning accounts receive the same eight-digit token-only email locally", async () => {
  const config = Bun.TOML.parse(await Bun.file("supabase/config.toml").text()) as {
    auth: {
      email: {
        otp_length: number;
        enable_confirmations: boolean;
        template: Record<string, { content_path: string }>;
      };
    };
  };
  expect(config.auth.email.otp_length).toBe(EMAIL_OTP_LENGTH);
  expect(config.auth.email.enable_confirmations).toBe(true);
  for (const kind of ["confirmation", "magic_link"]) {
    const html = await Bun.file(config.auth.email.template[kind].content_path).text();
    expect(html).toContain("{{ .Token }}");
    expect(html).not.toMatch(/ConfirmationURL|TokenHash|\.Email|access_token|refresh_token/);
    expect(html).toContain('href="goscenik://auth"');
    expect(html).not.toMatch(/href="https?:/);
  }
});

test("credential-free app return link matches the canonical wrapper's registered scheme", async () => {
  const plist = await Bun.file("ios/App/App/Info.plist").text();
  const wrapper = await Bun.file("capacitor.config.ts").text();
  const config = Bun.TOML.parse(await Bun.file("supabase/config.toml").text()) as {
    auth: { additional_redirect_urls: string[] };
  };
  expect(plist).toMatch(/CFBundleURLSchemes<\/key>\s*<array>\s*<string>goscenik<\/string>/);
  expect(wrapper).toContain('"com.GoScenik"');
  expect(wrapper).toContain("https://www.goscenik.com");
  expect(config.auth.additional_redirect_urls).toContain("goscenik://auth");
  expect(config.auth.additional_redirect_urls.some((url) => url.includes("*"))).toBe(false);
});
