import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import TestRenderer, { act } from "react-test-renderer";
import { PreferenceSelector } from "./PreferenceSelector";
import { ContinueButton, OnboardingScreenShell } from "./OnboardingScreenShell";
import {
  ONBOARDING_MOOD_OPTIONS,
  ONBOARDING_THEME_OPTIONS,
  TRAVEL_COMPANION_OPTIONS,
  EXTRA_TIME_OPTIONS,
} from "@/lib/onboarding-domain";

test("all taxonomies use the same full-width canonical row and native accessible buttons", () => {
  for (const options of [
    ONBOARDING_MOOD_OPTIONS,
    ONBOARDING_THEME_OPTIONS,
    TRAVEL_COMPANION_OPTIONS,
    EXTRA_TIME_OPTIONS.map((key) => ({ key: String(key), label: `+${key} min` })),
  ]) {
    const html = renderToStaticMarkup(
      <PreferenceSelector options={options} selected={[]} max={2} onChange={() => {}} />,
    );
    expect((html.match(/onboarding-choice-row/g) ?? []).length).toBe(options.length);
    expect((html.match(/aria-pressed="false"/g) ?? []).length).toBe(options.length);
    expect(html).not.toMatch(/grid-cols|compact|min-h-14/);
  }
});
test("Mood and Theme retain up-to-two selection with deselection and disabled unselected choices", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  for (const options of [ONBOARDING_MOOD_OPTIONS, ONBOARDING_THEME_OPTIONS]) {
    let selected: string[] = [];
    let renderer!: TestRenderer.ReactTestRenderer;
    const render = () => (
      <PreferenceSelector
        options={options}
        selected={selected}
        max={2}
        onChange={(next) => {
          selected = next;
          renderer.update(render());
        }}
      />
    );
    await act(async () => {
      renderer = TestRenderer.create(render());
    });
    const buttons = () => renderer.root.findAllByType("button");
    expect(buttons()).toHaveLength(8);
    await act(async () => buttons()[0].props.onClick());
    await act(async () => buttons()[1].props.onClick());
    expect(selected).toEqual([options[0].key, options[1].key]);
    expect(buttons()[2].props.disabled).toBe(true);
    expect(buttons()[0].props.disabled).toBe(false);
    await act(async () => buttons()[0].props.onClick());
    expect(selected).toEqual([options[1].key]);
    expect(buttons()[2].props.disabled).toBe(false);
    await act(async () => renderer.unmount());
  }
});
test("optional companion and final reveal actions use the same explicit footer with Continue last", () => {
  for (const variant of ["question", "reveal"] as const) {
    const html = renderToStaticMarkup(
      <OnboardingScreenShell
        title={
          variant === "reveal"
            ? "Your Scenik journey is ready."
            : "Who's normally along for the ride?"
        }
        questionCount={8}
        variant={variant}
        progress={variant === "question" ? 3 : undefined}
        actions={
          <>
            {variant === "question" && <button type="button">Skip</button>}
            <ContinueButton onClick={() => {}} />
          </>
        }
      >
        <PreferenceSelector
          options={TRAVEL_COMPANION_OPTIONS}
          selected={[]}
          max={4}
          onChange={() => {}}
        />
      </OnboardingScreenShell>,
    );
    const content = html.slice(html.indexOf("<section"), html.indexOf("</section>"));
    const footer = html.slice(html.indexOf("<footer"));
    expect(content).not.toContain("Continue");
    expect(content).not.toContain("Skip");
    expect(footer).toContain("Continue");
    expect(footer.lastIndexOf("Continue")).toBeGreaterThan(footer.indexOf("Skip"));
    expect(html).toContain('tabindex="-1"');
  }
});
test("extra time has no selected default and all companion options remain independently selectable", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const html = renderToStaticMarkup(
    <PreferenceSelector
      options={EXTRA_TIME_OPTIONS.map((key) => ({ key, label: `+${key} min` }))}
      selected={[]}
      max={1}
      onChange={() => {}}
    />,
  );
  expect(html).not.toContain('aria-pressed="true"');
  let selected: string[] = [];
  let renderer!: TestRenderer.ReactTestRenderer;
  const render = () => (
    <PreferenceSelector
      options={TRAVEL_COMPANION_OPTIONS}
      selected={selected}
      max={4}
      onChange={(next) => {
        selected = next;
        renderer.update(render());
      }}
    />
  );
  await act(async () => {
    renderer = TestRenderer.create(render());
  });
  for (let i = 0; i < 4; i++)
    await act(async () => renderer.root.findAllByType("button")[i].props.onClick());
  expect(selected).toHaveLength(4);
  await act(async () => renderer.unmount());
});
