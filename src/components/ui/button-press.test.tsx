import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Button } from "./button";
test("shared button preserves disabled semantics, icon treatment and interaction opt-out", () => {
  expect(renderToStaticMarkup(<Button disabled>Find journey</Button>)).toMatch(/disabled=""/);
  expect(renderToStaticMarkup(<Button>Find journey</Button>)).toContain(
    'data-scenik-press="primary"',
  );
  expect(
    renderToStaticMarkup(
      <Button size="icon" aria-label="Close">
        ×
      </Button>,
    ),
  ).toContain('data-scenik-press="icon"');
  expect(renderToStaticMarkup(<Button press="none">Custom gesture</Button>)).toContain(
    'data-scenik-press="none"',
  );
  expect(
    renderToStaticMarkup(
      <Button asChild>
        <a href="/community">Community</a>
      </Button>,
    ),
  ).toContain('href="/community"');
});
