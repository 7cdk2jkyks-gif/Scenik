import { describe, expect, test } from "bun:test";
import ts from "typescript";

// Inspect the actual route's JSX guards: a regression must not leave the guest
// button/copy visible while the rollout is off, or hide supported sign-in methods.
const source = await Bun.file(`${process.cwd()}/src/routes/auth.tsx`).text();
const route = ts.createSourceFile(
  "auth.tsx",
  source,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);
function guardFor(copy: string): string {
  let guard = "";
  function visit(node: ts.Node) {
    if (ts.isJsxExpression(node) && node.expression && node.getText(route).includes(copy)) {
      const expression = node.expression;
      if (
        ts.isBinaryExpression(expression) &&
        expression.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
      )
        guard = expression.left.getText(route);
    }
    ts.forEachChild(node, visit);
  }
  visit(route);
  if (!guard) throw new Error(`Missing JSX guard for ${copy}`);
  return guard;
}
function visible(
  copy: string,
  guestEnabled: boolean,
  authMethod: string | undefined,
  emailStep = "options",
) {
  return Boolean(
    new Function("guestEnabled", "authMethod", "emailStep", `return (${guardFor(copy)})`)(
      guestEnabled,
      authMethod,
      emailStep,
    ),
  );
}

describe("Production guest entry rollout", () => {
  test("guest rollout fails closed unless explicitly enabled", () => {
    expect(source).toContain(
      'const guestEnabled = import.meta.env.VITE_SCENIK_GUEST_CONVERSION_ENABLED === "true"',
    );
    for (const method of [undefined, "email", "google", "apple"]) {
      expect(visible("Continue as guest", false, method)).toBe(false);
      expect(visible("Try Scenik on this device.", false, method)).toBe(false);
    }
  });
  test("Apple, Google and email remain offered with guest disabled", () => {
    for (const copy of ["<AppleSignInButton", "Continue with Google", "Continue with email"])
      expect(visible(copy, false, undefined)).toBe(true);
  });
  test("guest architecture remains available only behind the opt-in boundary", () => {
    expect(visible("Continue as guest", true, undefined)).toBe(true);
    expect(visible("Continue as guest", true, undefined, "code")).toBe(false);
    expect(source).toContain("executeGuestAuthentication(supabase.auth");
  });
});
