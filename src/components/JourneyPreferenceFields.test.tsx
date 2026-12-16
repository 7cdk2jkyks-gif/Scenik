import { test, expect, mock } from "bun:test";
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { canonicalPreferenceModel } from "@/lib/journey-preferences";

// Exercise the real field state callbacks while isolating portal/browser infrastructure.
const Container = ({ children }: { children: React.ReactNode }) => <div>{children}</div>;
mock.module("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: Container,
  DropdownMenuTrigger: Container,
  DropdownMenuCheckboxItem: (props: Record<string, unknown>) => <button {...props} />,
}));
mock.module("./PreferenceMenuContent", () => ({ PreferenceMenuContent: Container }));
mock.module("./education/EducationHint", () => ({ EducationHint: () => null }));
const { JourneyPreferenceFields } = await import("./JourneyPreferenceFields");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

test("shared selectors cap moods/themes, clear You choose, replace Discover and clear food subtype", async () => {
  let value = canonicalPreferenceModel({});
  let renderer!: ReactTestRenderer;
  const render = () => (
    <JourneyPreferenceFields
      value={value}
      surprise
      education={false}
      onChange={(next) => {
        value = next;
        renderer.update(render());
      }}
    />
  );
  await act(async () => {
    renderer = create(render());
  });
  const option = (name: string) =>
    renderer.root
      .findAllByType("button")
      .find((b) => b.props.children === name && typeof b.props.onCheckedChange === "function")!;
  const choose = async (name: string) => {
    await act(async () => option(name).props.onCheckedChange(true));
  };
  await choose("Peaceful");
  await choose("Curious");
  expect(option("Romantic").props.disabled).toBe(true);
  expect(value.moods).toEqual(["Peaceful", "Curious"]);
  await choose("Forest");
  await choose("Coastal");
  expect(option("Mountain").props.disabled).toBe(true);
  await choose("Food & drink");
  expect(value.foodSubtype).toBe("You choose");
  await choose("Country pub");
  expect(value.foodSubtype).toBe("Country pub");
  await choose("Wildlife");
  expect(value.discover).toBe("Wildlife");
  expect(value.foodSubtype).toBeNull();
  expect(option("Country pub")).toBeUndefined();
  await choose("You choose");
  expect(value.moods).toEqual([]);
  expect(option("Romantic").props.disabled).toBe(false);
  await act(async () => renderer.unmount());
});

test("Plan exposes neutral categories without Surprise You choose semantics", async () => {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      <JourneyPreferenceFields
        value={canonicalPreferenceModel({})}
        education={false}
        onChange={() => {}}
      />,
    );
  });
  const options = renderer.root
    .findAllByType("button")
    .filter((b) => typeof b.props.onCheckedChange === "function");
  expect(options.filter((b) => b.props.children === "No preference")).toHaveLength(3);
  expect(options.some((b) => b.props.children === "You choose")).toBe(false);
  await act(async () => renderer.unmount());
});
