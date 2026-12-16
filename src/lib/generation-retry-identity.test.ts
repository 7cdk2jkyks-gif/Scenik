import { test } from "bun:test";
import assert from "node:assert/strict";
import { createGenerationRetryIdentity } from "./generation-retry-identity";

test("retry identity is isolated by account and exact request, never by a cached entitlement", () => {
  let next = 0;
  const retry = createGenerationRetryIdentity(() => String(++next));
  assert.equal(retry.requestId("a", "request"), "1");
  assert.equal(retry.requestId("a", "request"), "1");
  assert.equal(retry.requestId("b", "request"), "2");
  assert.equal(retry.requestId("b", "edited"), "3");
  retry.delivered("a", "3");
  retry.delivered("b", "2");
  assert.equal(retry.requestId("b", "edited"), "3");
  retry.delivered("b", "3");
  assert.equal(retry.requestId("b", "edited"), "4");
});
