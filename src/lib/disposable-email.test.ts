import { describe, expect, test } from "bun:test";
import {
  isDisposableEmail,
  normalizedEmailDomain,
  PERMANENT_EMAIL_REQUIRED,
  requirePermanentSignupEmail,
} from "./disposable-email";

describe("disposable email defence", () => {
  test.each(["person@mailinator.com", "PERSON@MAILINATOR.COM", "a@sub.mailinator.com"])(
    "blocks known disposable domain %s",
    (email) => expect(() => requirePermanentSignupEmail(email)).toThrow(PERMANENT_EMAIL_REQUIRED),
  );

  test.each([
    "person@gmail.com",
    "person+alias@gmail.com",
    "person@outlook.com",
    "person@company.example",
    "private@privaterelay.appleid.com",
  ])("allows permanent or privacy-preserving address %s", (email) => {
    expect(isDisposableEmail(email)).toBe(false);
    expect(() => requirePermanentSignupEmail(email)).not.toThrow();
  });

  test.each(["missing-at.example", "@example.com", "a@localhost", "a@@example.com"])(
    "rejects malformed address %s",
    (email) => {
      expect(normalizedEmailDomain(email)).toBeNull();
      expect(() => requirePermanentSignupEmail(email)).toThrow(PERMANENT_EMAIL_REQUIRED);
    },
  );
});
