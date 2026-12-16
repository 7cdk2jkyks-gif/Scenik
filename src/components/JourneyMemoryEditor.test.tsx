import { test, expect } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoriesAgreement } from "./MemoriesAgreement";
import { MEMORIES_SLIDES } from "@/lib/journey-memories";
test("five-slide agreement preserves optionality, safety and external-copy limits", () => {
  expect(MEMORIES_SLIDES).toHaveLength(5);
  const html = renderToStaticMarkup(<MemoriesAgreement />);
  for (const phrase of [
    "stopped in traffic",
    "not agreement to analytics",
    "Not now",
    "does not delete",
    "Photos/Files",
    "/privacy#journey-memories",
  ])
    expect(html).toContain(phrase);
});
