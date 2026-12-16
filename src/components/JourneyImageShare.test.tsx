import { test } from "bun:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { JourneyImageChoices } from "./JourneyImageShare";

test("format selector exposes both options and the selected pressed state", () => {
  for (const value of ["route", "postcard"] as const) {
    const html = renderToStaticMarkup(<JourneyImageChoices value={value} onChange={() => {}} />);
    assert.match(html, /aria-label="Journey image format"/);
    assert.match(html, /Route line/);
    assert.match(html, /Journey postcard/);
    assert.equal((html.match(/aria-pressed="true"/g) ?? []).length, 1);
    assert.equal((html.match(/aria-pressed="false"/g) ?? []).length, 1);
  }
});
