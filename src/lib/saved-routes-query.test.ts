import { describe, expect, test } from "bun:test";
import { prependSavedRoute, savedRoutesQueryKey } from "./saved-routes-query";

describe("saved route cache publication", () => {
  test("uses an account-scoped key", () => {
    expect(savedRoutesQueryKey("A")).not.toEqual(savedRoutesQueryKey("B"));
  });

  test("publishes into empty and existing caches without duplicates", () => {
    expect(prependSavedRoute(undefined, { id: "new" })).toEqual([{ id: "new" }]);
    expect(prependSavedRoute([{ id: "old" }, { id: "new" }], { id: "new" })).toEqual([
      { id: "new" },
      { id: "old" },
    ]);
  });
});
