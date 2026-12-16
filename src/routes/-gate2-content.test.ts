import { describe, expect, test } from "bun:test";
import { FAQ_ITEMS, SCENIK_SUPPORT_EMAIL } from "./help";

const readRoute = (name: string) => Bun.file(new URL(`./${name}.tsx`, import.meta.url)).text();

describe("Pre-TestFlight Gate 2 customer contracts", () => {
  test("publishes the complete support and FAQ surface", async () => {
    expect(SCENIK_SUPPORT_EMAIL).toBe("support@goscenik.com");
    expect(FAQ_ITEMS).toHaveLength(13);
    expect(FAQ_ITEMS.map((item) => item.question)).toEqual(
      expect.arrayContaining([
        "What is Scenik?",
        "Can I use Scenik offline?",
        "How do I cancel my Scenik subscription?",
        "How do I delete my account?",
      ]),
    );
    const settings = await readRoute("_authenticated/settings");
    expect(settings).toContain('to="/help"');
    expect(settings).toContain("mailto:support@goscenik.com");
  });

  test("does not promise AI, full offline operation, or an unconditional trial", async () => {
    const customerCopy = [
      await readRoute("help"),
      await readRoute("privacy"),
      await readRoute("terms"),
      await readRoute("refund"),
    ].join("\n");
    expect(customerCopy).not.toMatch(/AI-assisted|AI-generated|artificial intelligence models/i);
    expect(customerCopy).not.toMatch(/full offline|offline navigation/i);
    expect(customerCopy).not.toMatch(/everyone (gets|receives)|guaranteed 7-day/i);
  });

  test("distinguishes account deletion from subscription cancellation", async () => {
    const deletion = await readRoute("delete-account");
    expect(deletion).toContain("does not cancel billing through Apple or Paddle");
    expect(deletion).toContain("Cancel an active subscription separately");
  });

  test("uses the canonical support address across launch legal routes", async () => {
    const customerCopy = [
      await readRoute("help"),
      await readRoute("privacy"),
      await readRoute("terms"),
      await readRoute("refund"),
      await readRoute("delete-account"),
    ].join("\n");
    expect(customerCopy).not.toContain("support@scenik.app");
    expect(customerCopy.match(/support@goscenik\.com/g)?.length).toBeGreaterThanOrEqual(5);
  });
});
