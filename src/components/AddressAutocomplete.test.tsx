import { afterAll, beforeAll, beforeEach, expect, mock, test } from "bun:test";
import { createElement } from "react";
import TestRenderer, { act } from "react-test-renderer";
let loads = 0;
beforeEach(() => {
  loads = 0;
});
beforeAll(() => {
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    window: globalThis,
    document: { addEventListener() {}, removeEventListener() {} },
  });
  mock.module("@/lib/google-maps-loader", () => ({
    loadGoogleMaps: async () => {
      loads++;
    },
  }));
});
afterAll(() => mock.restore());
test("eligible queries render all place categories, debounce, and resume on the first edit after selection", async () => {
  const { AddressAutocomplete } = await import("./AddressAutocomplete");
  const requests: Array<{ input: string; sessionToken: unknown }> = [];
  const examples = [
    "Newquay",
    "10 Fore Street, Newquay",
    "TR7 1BD",
    "Fistral Beach",
    "Newquay Zoo",
  ];
  const oldGoogle = globalThis.google;
  Object.assign(globalThis, {
    google: {
      maps: {
        importLibrary: async () => ({
          AutocompleteSessionToken: class {},
          AutocompleteSuggestion: {
            fetchAutocompleteSuggestions: async (request: {
              input: string;
              sessionToken: unknown;
            }) => {
              requests.push(request);
              return {
                suggestions: [
                  {
                    placePrediction: {
                      placeId: "fixture",
                      text: { toString: () => request.input },
                    },
                  },
                ],
              };
            },
          },
        }),
      },
    },
  });
  let renderer!: TestRenderer.ReactTestRenderer;
  const changes: string[] = [];
  try {
    await act(async () => {
      renderer = TestRenderer.create(
        createElement(AddressAutocomplete, {
          id: "end",
          label: "Heading to",
          value: "",
          providerEnabled: true,
          onChange: (value: string) => changes.push(value),
        }),
      );
    });
    for (const [index, query] of examples.entries()) {
      await act(async () => {
        const input = renderer.root.findByType("input");
        input.props.onChange({ target: { value: query.slice(0, 2) } });
        input.props.onChange({ target: { value: query } });
        await new Promise((resolve) => setTimeout(resolve, 220));
      });
      expect(requests).toHaveLength(index + 1);
      expect(Object.keys(requests[index]).sort()).toEqual(["input", "sessionToken"]);
      expect(renderer.root.findByType("button").children).toEqual([query]);
      await act(async () => renderer.root.findByType("button").props.onClick());
      expect(renderer.root.findAllByType("ul")).toHaveLength(0);
      expect(changes.at(-1)).toBe(query);
    }
    await act(async () => {
      renderer.root.findByType("input").props.onChange({ target: { value: "N" } });
      await new Promise((resolve) => setTimeout(resolve, 220));
    });
    expect(requests).toHaveLength(examples.length);
    expect(renderer.root.findAllByType("ul")).toHaveLength(0);
  } finally {
    if (renderer) await act(async () => renderer.unmount());
    Object.assign(globalThis, { google: oldGoogle });
  }
});

test("selecting a suggestion invalidates an outstanding response", async () => {
  const { AddressAutocomplete } = await import("./AddressAutocomplete");
  const oldGoogle = globalThis.google;
  let complete!: (value: unknown) => void;
  let count = 0;
  const result = {
    suggestions: [{ placePrediction: { placeId: "town", text: { toString: () => "Newquay" } } }],
  };
  Object.assign(globalThis, {
    google: {
      maps: {
        importLibrary: async () => ({
          AutocompleteSessionToken: class {},
          AutocompleteSuggestion: {
            fetchAutocompleteSuggestions: async () =>
              ++count === 1
                ? result
                : new Promise((resolve) => {
                    complete = resolve;
                  }),
          },
        }),
      },
    },
  });
  let renderer!: TestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = TestRenderer.create(
        createElement(AddressAutocomplete, {
          id: "end",
          label: "Heading to",
          value: "",
          onChange() {},
        }),
      );
    });
    for (const value of ["Newquay", "Newquay H"])
      await act(async () => {
        renderer.root.findByType("input").props.onChange({ target: { value } });
        await new Promise((resolve) => setTimeout(resolve, 220));
      });
    await act(async () => renderer.root.findByType("button").props.onClick());
    await act(async () => {
      complete(result);
      await Promise.resolve();
    });
    expect(renderer.root.findAllByType("ul")).toHaveLength(0);
  } finally {
    if (renderer) await act(async () => renderer.unmount());
    Object.assign(globalThis, { google: oldGoogle });
  }
});

test("free address editing never loads Google or requests Places suggestions", async () => {
  const { AddressAutocomplete } = await import("./AddressAutocomplete");
  let typed = "";
  let renderer!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = TestRenderer.create(
      createElement(AddressAutocomplete, {
        id: "origin",
        label: "Origin",
        value: "",
        providerEnabled: false,
        onChange: (value: string) => {
          typed = value;
        },
      }),
    );
  });
  await act(async () => {
    renderer.root.findByType("input").props.onChange({ target: { value: "Oxford" } });
    await new Promise((resolve) => setTimeout(resolve, 220));
  });
  expect(typed).toBe("Oxford");
  expect(loads).toBe(0);
  await act(async () => renderer.unmount());
});

test("device label clears visually on focus without changing routing authority until typing", async () => {
  const { AddressAutocomplete } = await import("./AddressAutocomplete");
  const changes: string[] = [];
  let renderer!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = TestRenderer.create(
      createElement(AddressAutocomplete, {
        id: "start",
        label: "Starting from",
        value: "",
        displayLabel: "Current location",
        providerEnabled: false,
        onChange: (v: string) => changes.push(v),
      }),
    );
  });
  expect(renderer.root.findByType("input").props.value).toBe("Current location");
  await act(async () => renderer.root.findByType("input").props.onFocus());
  expect(renderer.root.findByType("input").props.value).toBe("");
  expect(changes).toEqual([]);
  await act(async () => renderer.root.findByType("input").props.onBlur());
  expect(renderer.root.findByType("input").props.value).toBe("Current location");
  await act(async () => {
    renderer.root.findByType("input").props.onFocus();
    renderer.root.findByType("input").props.onChange({ target: { value: "B" } });
  });
  expect(changes).toEqual(["B"]);
  await act(async () => renderer.unmount());
});
