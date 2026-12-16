import { afterAll, expect, mock, test } from "bun:test";
import TestRenderer, { act } from "react-test-renderer";
import { SurpriseInput, SURPRISE_THEMES } from "@/lib/surprise";
import { SCENIK_MOODS, SCENIK_THEMES } from "@/lib/journey-preferences";
Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  document: { addEventListener() {}, removeEventListener() {}, activeElement: null },
});
mock.module("@/lib/google-maps-loader", () => ({
  loadGoogleMaps: async () => {
    throw new Error("No Places work in location UI test");
  },
}));
mock.module("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: async () => {} }),
}));
const navigate = async () => {};
let resolveName: (value: { address: string }) => void;
let refine: (() => Promise<import("@/lib/location-authority").LocationFix>) | null = null;
let permissionRequested = false;
mock.module("@tanstack/react-router", () => ({
  createFileRoute: () => (o: unknown) => o,
  useNavigate: () => navigate,
}));
mock.module("@tanstack/react-start", () => ({ useServerFn: (f: unknown) => f }));
mock.module("@/lib/surprise.functions", () => ({
  planSurpriseJourney: async () => {
    throw new Error("No generation in UI tests");
  },
}));
mock.module("@/lib/routes.functions", () => ({
  reverseGeocode: () =>
    new Promise<{ address: string }>((resolve) => {
      resolveName = resolve;
    }),
}));
mock.module("@/lib/geolocation", () => ({
  getFastLocation: async (requestPermission: boolean) => {
    permissionRequested = requestPermission;
    return {
      lat: 51.38,
      lng: -2.36,
      accuracy: 100,
      timestamp: Date.now(),
      source: "native" as const,
    };
  },
  getLocationFix: async () => {
    if (refine) return refine();
    throw new Error("No refined fix in this fixture");
  },
}));
mock.module("@/components/education/EducationProvider", () => ({
  useEducation: () => ({
    snapshot: null,
    activeHint: null,
    requestHint() {},
    dismissHint() {},
    record() {},
  }),
}));
mock.module("@/lib/planner-continuation", () => ({
  readSurpriseContinuation: () => null,
  consumeSurpriseContinuation: () => null,
  saveSurpriseContinuation() {},
  clearPlannerContinuation() {},
  clearSurpriseContinuation() {},
}));
afterAll(() => mock.restore());
test("one-way slider uses accepted five-minute choices, never planner extra time", async () => {
  const { SurpriseForm } = await import("./_authenticated/surprise");
  const { Slider } = await import("@/components/ui/slider");
  const { SurprisePreferencePicker } = await import("@/components/SurprisePreferencePicker");
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(<SurpriseForm ownerId="owner" />);
  });
  const slider = r.root.findByType(Slider);
  expect([slider.props.min, slider.props.max, slider.props.step]).toEqual([15, 180, 5]);
  await act(async () => slider.props.onValueChange([45]));
  expect(r.root.findByType(Slider).props.value).toEqual([45]);
  const base = {
    request_id: "00000000-0000-4000-8000-000000000001",
    origin: "Bath",
    mood: null,
    theme: null,
  };
  for (let minutes = 15; minutes <= 180; minutes += 5)
    expect(SurpriseInput.safeParse({ ...base, requested_drive_minutes: minutes }).success).toBe(
      true,
    );
  for (const minutes of [0, 14, 16, 45.5, 205, Infinity])
    expect(SurpriseInput.safeParse({ ...base, requested_drive_minutes: minutes }).success).toBe(
      false,
    );
  const { JourneyPreferenceFields } = await import("@/components/JourneyPreferenceFields");
  const picker = r.root.findByType(JourneyPreferenceFields);
  expect(picker.props.surprise).toBe(true);
  expect(r.root.findAllByType("select")).toHaveLength(0);
  await act(async () =>
    picker.props.onChange({
      moods: [SCENIK_MOODS[0]],
      themes: [],
      discover: null,
      foodSubtype: null,
    }),
  );
  expect(r.root.findByType(JourneyPreferenceFields).props.value.moods).toEqual([SCENIK_MOODS[0]]);
  await act(async () =>
    picker.props.onChange({ moods: [], themes: [], discover: null, foodSubtype: null }),
  );
  expect(r.root.findByType(JourneyPreferenceFields).props.value.moods).toEqual([]);
  await act(async () => r.unmount());
});
test("current location resolves a place label and a late lookup cannot replace manual input", async () => {
  const { SurpriseForm } = await import("./_authenticated/surprise");
  const { LocationDisclosure } = await import("@/components/LocationDisclosure");
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(<SurpriseForm ownerId="owner" />);
  });
  await act(async () => r.root.findByType(LocationDisclosure).props.onAllow());
  expect(
    r.root.findAllByType("input").find((input) => input.props.id === "surprise-origin")!.props
      .value,
  ).toBe("Current location");
  await act(async () => resolveName({ address: "1 Market Street, Bath, UK" }));
  expect(
    r.root.findAllByType("input").find((input) => input.props.id === "surprise-origin")!.props
      .value,
  ).toBe("Market Street, Bath");
  await act(async () => r.unmount());
  await act(async () => {
    r = TestRenderer.create(<SurpriseForm ownerId="owner" />);
  });
  await act(async () => r.root.findByType(LocationDisclosure).props.onAllow());
  await act(async () =>
    r.root
      .findAllByType("input")
      .find((input) => input.props.id === "surprise-origin")!
      .props.onChange({ target: { value: "Bristol" } }),
  );
  await act(async () => resolveName({ address: "1 Market Street, Bath, UK" }));
  expect(
    r.root.findAllByType("input").find((input) => input.props.id === "surprise-origin")!.props
      .value,
  ).toBe("Bristol");
  await act(async () => r.unmount());
});

test("explicit location requests permission; a refined fix replaces origin only before a manual edit", async () => {
  const { SurpriseForm } = await import("./_authenticated/surprise");
  const { LocationDisclosure } = await import("@/components/LocationDisclosure");
  for (const manual of [false, true]) {
    let finish!: (fix: import("@/lib/location-authority").LocationFix) => void;
    refine = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    let r!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      r = TestRenderer.create(<SurpriseForm ownerId="owner" />);
    });
    await act(async () => r.root.findByType(LocationDisclosure).props.onAllow());
    expect(permissionRequested).toBe(true);
    await act(async () => resolveName({ address: "Old Street, Bath" }));
    if (manual)
      await act(async () =>
        r.root
          .findAllByType("input")
          .find((i) => i.props.id === "surprise-origin")!
          .props.onChange({ target: { value: "Manual place" } }),
      );
    await act(async () =>
      finish({ lat: 51.39, lng: -2.36, accuracy: 5, timestamp: Date.now() + 1, source: "native" }),
    );
    if (!manual) await act(async () => resolveName({ address: "New Street, Bath" }));
    expect(
      r.root.findAllByType("input").find((i) => i.props.id === "surprise-origin")!.props.value,
    ).toBe(manual ? "Manual place" : "New Street, Bath");
    await act(async () => r.unmount());
    refine = null;
  }
});
