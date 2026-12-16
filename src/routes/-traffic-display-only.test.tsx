import { AddressAutocomplete as RealAddressAutocomplete } from "../components/AddressAutocomplete";
import assert from "node:assert/strict";
import { afterAll, beforeAll, beforeEach, describe, it, mock } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement, Fragment, StrictMode, useState, type ReactNode } from "react";
import TestRenderer, { act, type ReactTestInstance } from "react-test-renderer";
import { clearPlannerSession, readPlannerSession } from "../lib/planner-session";
import {
  armPlannerContinuation,
  readPlannerContinuation,
  postponePlannerContinuation,
} from "../lib/planner-continuation";
import { onboardingPlannerDefaults } from "../lib/planner-defaults";
import type { RouteProgress } from "../components/ScenicMap";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

type ServerFunctionName =
  | "recoverNavigationRoute"
  | "planScenicRoute"
  | "recomputeDirections"
  | "saveRoute"
  | "fetchSpeedLimit"
  | "reverseGeocode"
  | "recommendThemesFn"
  | "saveSearch"
  | "listSavedSearches"
  | "deleteSavedSearch"
  | "clearAllSavedSearches"
  | "createRoadReport"
  | "listRoadReports"
  | "deleteRoadReport";

type ServerFunctionToken = { testName: ServerFunctionName };
type TransportCall = { name: ServerFunctionName; payload: unknown };

const planSource = readFileSync(
  fileURLToPath(new URL("./_authenticated/plan.tsx", import.meta.url)),
  "utf8",
);
const OriginalAddressAutocomplete = RealAddressAutocomplete;
const transportCalls: TransportCall[] = [];
let premium = true;
let ownerTesting: { userId: string; authorized: boolean } | undefined;
const navigations: unknown[] = [];
let providerCalls = 0;
let refineLocation: (() => Promise<import("@/lib/location-authority").LocationFix>) | null = null;
let reverseResult: () => Promise<{ address: string }> = async () => ({
  address: "Test address",
});
const geolocationWatches: Array<{
  id: number;
  success(position: GeolocationPosition): void;
}> = [];
const clearedWatchIds: number[] = [];
const trafficLayerMaps: unknown[] = [];
const locationIcons: Array<Record<string, unknown>> = [];
let synchronizedFrames = 0;
const paintedMarkers = new Map<unknown, unknown>();
let fakeNow = 1_000_000;
const originalDateNow = Date.now;

const serverFunctions = Object.fromEntries(
  [
    "recoverNavigationRoute",
    "planScenicRoute",
    "recomputeDirections",
    "saveRoute",
    "fetchSpeedLimit",
    "reverseGeocode",
    "recommendThemesFn",
    "saveSearch",
    "listSavedSearches",
    "deleteSavedSearch",
    "clearAllSavedSearches",
    "createRoadReport",
    "listRoadReports",
    "deleteRoadReport",
  ].map((testName) => [testName, { testName }]),
) as Record<ServerFunctionName, ServerFunctionToken>;

const journeyBPayload = {
  title: "Journey B",
  scenic_score: 72,
  selectedRouteDurationSeconds: 4_800,
  measuredExtraTimeSeconds: 1_200,
  directions: {
    encodedPolyline: "geometry-b",
    distance: "75 km",
    duration: "1 hr 20 min",
    distanceMeters: 75_000,
    durationSeconds: 4_800,
    steps: [{ instruction: "Turn right", distanceMeters: 700, durationSeconds: 80 }],
  },
};

const journeyAResult = {
  title: "Journey A",
  mood: "Peaceful",
  theme: "Countryside",
  extra_minutes: 30,
  scenic_score: 64,
  narrative: "A connected test journey.",
  highlights: [],
  badges: [],
  start: { address: "Start A", lat: 51.5, lng: -0.1 },
  end: { address: "End A", lat: 51.65, lng: -0.1 },
  waypoints: [
    { name: "First", lat: 51.55, lng: -0.1 },
    { name: "Second", lat: 51.6, lng: -0.1 },
  ],
  directions: {
    encodedPolyline: "geometry-a",
    distance: "70 km",
    duration: "1 hr",
    distanceMeters: 70_000,
    durationSeconds: 3_600,
    steps: [{ instruction: "Continue", distanceMeters: 500, durationSeconds: 60 }],
  },
  selectedRouteDurationSeconds: 3_600,
  fastestRouteDurationSeconds: 2_400,
  measuredExtraTimeSeconds: 1_200,
  fullAllowanceSearchCompleted: true,
  timeTargetOutcome: "TARGET_MET",
  journeyTimeline: [],
  narrationEvents: [],
  routeUpgradeCandidate: {
    available: true,
    additionalMinutesBeyondSelectedRoute: 20,
    currentScenicScore: 64,
    upgradeScenicScore: 72,
    verifiedReasons: ["More verified natural evidence"],
    payload: journeyBPayload,
  },
};

function responseFor(name: ServerFunctionName) {
  if (name === "planScenicRoute") {
    return import("../lib/route-generation-orchestration.server").then(
      ({ executeRouteGenerationOrchestration }) =>
        executeRouteGenerationOrchestration({
          verifiedUserId: "11111111-1111-4111-8111-111111111111",
          internalTester: false,
          readPremium: async () => premium,
          dependencies: {
            rateLimit: async () => {},
            reserve: async () => {},
            generateRoute: async () => {
              providerCalls++;
              return journeyAResult;
            },
          },
        }),
    );
  }
  if (name === "recomputeDirections") return journeyBPayload.directions;
  if (name === "recoverNavigationRoute") return journeyBPayload.directions;
  if (name === "fetchSpeedLimit") return { kmh: 50 };
  if (name === "listSavedSearches" || name === "listRoadReports") return [];
  if (name === "recommendThemesFn") return { themes: [] };
  if (name === "reverseGeocode") return reverseResult();
  return { ok: true };
}

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  Date.now = () => fakeNow;
  class MapPrimitive {
    readonly active: boolean;
    constructor(_element: unknown, options: Record<string, unknown>) {
      this.active = options.zoom === 17;
    }
    fitBounds() {}
    panTo() {}
    setCenter() {}
    setZoom() {}
    setOptions() {}
    addListener() {
      return { remove() {} };
    }
  }
  class OverlayPrimitive {
    constructor(private options: Record<string, unknown> = {}) {
      if (options.zIndex === 9999) paintedMarkers.set(options.map, options.position);
    }
    setMap() {}
    setPosition(point: unknown) {
      if (this.options.zIndex === 9999) paintedMarkers.set(this.options.map, point);
    }
    setIcon(icon: Record<string, unknown>) {
      locationIcons.push(icon);
    }
    setTitle() {}
    setCenter() {}
    setRadius() {}
    setPath(points: unknown[]) {
      if (
        this.options.zIndex === 51 &&
        points.length &&
        (this.options.map as { active?: boolean })?.active
      ) {
        assert.deepEqual(points.at(-1), paintedMarkers.get(this.options.map));
        synchronizedFrames++;
      }
    }
    addListener() {}
  }
  class TrafficLayerPrimitive {
    setMap(map: unknown) {
      trafficLayerMaps.push(map);
    }
  }
  Object.assign(globalThis, {
    window: Object.assign(globalThis, {
      addEventListener() {},
      removeEventListener() {},
      matchMedia: () => ({
        matches: true,
        addEventListener() {},
        removeEventListener() {},
      }),
      requestAnimationFrame: (callback: FrameRequestCallback) => {
        queueMicrotask(() => {
          fakeNow += 1_000;
          callback(fakeNow);
        });
        return 1;
      },
      cancelAnimationFrame() {},
      __scenicMapReady: true,
      google: {
        maps: {
          Map: MapPrimitive,
          Marker: OverlayPrimitive,
          Polyline: OverlayPrimitive,
          Circle: OverlayPrimitive,
          TrafficLayer: TrafficLayerPrimitive,
          LatLngBounds: class {
            extend() {}
          },
          InfoWindow: class {
            open() {}
            close() {}
            setContent() {}
          },
          Point: class {},
          Size: class {},
          SymbolPath: { CIRCLE: 0 },
          event: { removeListener() {} },
          geometry: {
            encoding: {
              decodePath: (encoded: string) => {
                const coordinates =
                  encoded === "geometry-b"
                    ? [
                        { lat: 51.5, lng: -0.1 },
                        { lat: 51.575, lng: -0.095 },
                        { lat: 51.65, lng: -0.1 },
                      ]
                    : [
                        { lat: 51.5, lng: -0.1 },
                        { lat: 51.55, lng: -0.1 },
                        { lat: 51.6, lng: -0.1 },
                        { lat: 51.65, lng: -0.1 },
                      ];
                return coordinates.map((coordinate) => ({
                  lat: () => coordinate.lat,
                  lng: () => coordinate.lng,
                }));
              },
            },
          },
        },
      },
    }),
    localStorage: {
      getItem: (key: string) => (key === "scenik.locationDisclosed" ? "1" : null),
      setItem() {},
      removeItem() {},
    },
    navigator: {
      permissions: { query: async () => ({ state: "prompt" }) },
      geolocation: {
        watchPosition: (success: (position: GeolocationPosition) => void) => {
          const id = geolocationWatches.length + 41;
          geolocationWatches.push({ id, success });
          return id;
        },
        clearWatch: (id: number) => clearedWatchIds.push(id),
        getCurrentPosition: (success: (position: GeolocationPosition) => void) =>
          success(position(51.5, -0.1)),
      },
      share: undefined,
      clipboard: { writeText: async () => undefined },
    },
  });
  const documentHead = { appendChild() {} };
  Object.assign(globalThis, {
    document: {
      head: documentHead,
      visibilityState: "visible",
      addEventListener() {},
      removeEventListener() {},
      getElementById: () => null,
      getElementsByTagName: (tagName: string) => (tagName === "head" ? [documentHead] : []),
      createElement: () => ({ setAttribute() {}, appendChild() {} }),
      createTextNode: () => ({}),
    },
  });

  mock.module("@tanstack/react-router", () => ({
    createFileRoute: () => (config: unknown) => config,
    getRouteApi: () => ({
      useRouteContext: () => ({
        cacheOwnerActivated: true,
        user: { id: "11111111-1111-4111-8111-111111111111" },
      }),
    }),
    RouterProvider: () => null,
    useNavigate: () => (destination: unknown) => {
      navigations.push(destination);
    },
    Link: ({ children }: { children?: ReactNode }) => createElement(Fragment, null, children),
  }));
  mock.module("@tanstack/react-start", () => ({
    createMiddleware: () => ({ server: () => ({}) }),
    createServerFn: () => {
      const definition = {
        middleware: () => definition,
        inputValidator: () => definition,
        handler: () => definition,
      };
      return definition;
    },
    useServerFn: (token: ServerFunctionToken) => async (payload?: unknown) => {
      if (!token.testName) return { authorized: premium };
      transportCalls.push({ name: token.testName, payload });
      return responseFor(token.testName);
    },
  }));
  mock.module("@tanstack/react-query", () => ({
    useQueryClient: () => ({ invalidateQueries: () => undefined }),
    useQuery: ({ queryKey }: { queryKey: string[] }) => ({
      data: queryKey[0] === "theme-reco" ? { themes: [] } : [],
      isLoading: false,
    }),
    useMutation: (options: Record<string, (...args: unknown[]) => unknown>) => {
      const [isPending, setPending] = useState(false);
      const [isSuccess, setSuccess] = useState(false);
      const mutate = (variables?: unknown) => {
        if (isPending) return;
        setPending(true);
        Promise.resolve(options.mutationFn?.(variables))
          .then((value) => {
            options.onSuccess?.(value, variables);
            setSuccess(true);
            options.onSettled?.(value, null, variables);
          })
          .catch((error) => {
            options.onError?.(error, variables);
            options.onSettled?.(undefined, error, variables);
          })
          .finally(() => setPending(false));
      };
      return {
        mutate,
        mutateAsync: async (value?: unknown) => options.mutationFn?.(value),
        isPending,
        isSuccess,
      };
    },
  }));
  mock.module("@/lib/routes.functions", () => serverFunctions);
  mock.module("@/lib/navigation-reroute.functions", () => ({
    recoverNavigationRoute: serverFunctions.recoverNavigationRoute,
  }));
  mock.module("@/lib/searches.functions", () => ({
    saveSearch: serverFunctions.saveSearch,
    listSavedSearches: serverFunctions.listSavedSearches,
    deleteSavedSearch: serverFunctions.deleteSavedSearch,
    clearAllSavedSearches: serverFunctions.clearAllSavedSearches,
  }));
  mock.module("@/lib/reports.functions", () => ({
    createRoadReport: serverFunctions.createRoadReport,
    listRoadReports: serverFunctions.listRoadReports,
    deleteRoadReport: serverFunctions.deleteRoadReport,
  }));
  mock.module("@/components/AddressAutocomplete", () => ({
    AddressAutocomplete: (props: Record<string, unknown>) =>
      createElement("address-autocomplete", props),
  }));
  mock.module("@/components/ui/dialog", () => ({
    Dialog: ({ open, children }: { open?: boolean; children?: ReactNode }) =>
      open ? createElement(Fragment, null, children) : null,
    DialogContent: ({ children }: { children?: ReactNode }) =>
      createElement("dialog-content", null, children),
    DialogHeader: ({ children }: { children?: ReactNode }) =>
      createElement(Fragment, null, children),
    DialogTitle: ({ children }: { children?: ReactNode }) => createElement("h2", null, children),
    DialogFooter: ({ children }: { children?: ReactNode }) =>
      createElement(Fragment, null, children),
    DialogDescription: ({ children }: { children?: ReactNode }) =>
      createElement("p", null, children),
  }));
  mock.module("@/components/ui/alert-dialog", () => ({
    AlertDialog: ({ children }: { children?: ReactNode }) =>
      createElement(Fragment, null, children),
    AlertDialogAction: ({ children }: { children?: ReactNode }) =>
      createElement("button", null, children),
    AlertDialogCancel: ({ children }: { children?: ReactNode }) =>
      createElement("button", null, children),
    AlertDialogContent: ({ children }: { children?: ReactNode }) =>
      createElement(Fragment, null, children),
    AlertDialogDescription: ({ children }: { children?: ReactNode }) =>
      createElement(Fragment, null, children),
    AlertDialogFooter: ({ children }: { children?: ReactNode }) =>
      createElement(Fragment, null, children),
    AlertDialogHeader: ({ children }: { children?: ReactNode }) =>
      createElement(Fragment, null, children),
    AlertDialogTitle: ({ children }: { children?: ReactNode }) =>
      createElement(Fragment, null, children),
    AlertDialogTrigger: ({ children }: { children?: ReactNode }) =>
      createElement(Fragment, null, children),
  }));
  mock.module("@/components/ui/dropdown-menu", () => ({
    DropdownMenu: ({ children }: { children?: ReactNode }) =>
      createElement(Fragment, null, children),
    DropdownMenuTrigger: ({ children }: { children?: ReactNode }) =>
      createElement(Fragment, null, children),
    DropdownMenuContent: ({ children }: { children?: ReactNode }) =>
      createElement(Fragment, null, children),
    DropdownMenuCheckboxItem: ({ children, ...props }: { children?: ReactNode }) =>
      createElement("planner-option", props, children),
  }));
  mock.module("@/components/ui/slider", () => ({
    Slider: (props: object) => createElement("planner-slider", props),
  }));
  mock.module("@/lib/units", () => ({
    useUnits: () => "km",
    formatDistance: (metres: number) => `${metres} m`,
    formatSpeed: (speed: number) => ({ value: String(speed), unit: "km/h" }),
  }));
  mock.module("@/integrations/supabase/client", () => ({
    supabase: {
      auth: {
        getUser: async () => ({ data: { user: { id: "test-user" } } }),
        getSession: async () => ({ data: { session: {} } }),
        refreshSession: async () => ({ data: { session: {} } }),
      },
    },
  }));
  mock.module("@/hooks/useSubscription", () => ({
    useSubscription: () => ({
      data: { isPremium: premium, ownerTesting },
      isEntitlementResolved: true,
    }),
  }));
  mock.module("@/hooks/useOnlineStatus", () => ({
    useOnlineStatus: () => true,
  }));
  mock.module("@/lib/analytics/client", () => ({ capture: () => undefined }));
  mock.module("@/lib/geolocation", () => ({
    getFastLocation: async () => ({
      lat: 51.5,
      lng: -0.1,
      accuracy: 100,
      timestamp: Date.now(),
      source: "native",
    }),
    getLocationFix: async () => {
      if (refineLocation) return refineLocation();
      throw new Error("No refined fix in this fixture");
    },
  }));
  mock.module("@/lib/native", () => ({
    getPlatform: () => "web",
    isNativePlatform: () => false,
  }));
  mock.module("@/lib/haptics", () => ({ playHaptic: async () => undefined }));
  mock.module("@/lib/offline-cache", () => ({
    saveLastPlan: () => undefined,
    loadLastPlan: async () => null,
  }));
  mock.module("@/components/InternalRouteDiagnostics", () => ({
    InternalRouteDiagnostics: () => null,
  }));
  mock.module("@/components/OfflineBanner", () => ({
    OfflineBanner: () => null,
  }));
  mock.module("@/components/OfflineUpgradeBanner", () => ({
    OfflineUpgradeBanner: () => null,
  }));
  mock.module("@/components/LocationDisclosure", () => ({
    LocationDisclosure: () => null,
  }));
});

beforeEach(() => {
  refineLocation = null;
  premium = true;
  ownerTesting = undefined;
  reverseResult = async () => ({ address: "Test address" });
  providerCalls = 0;
  navigations.length = 0;
  clearPlannerSession();
  transportCalls.length = 0;
  geolocationWatches.length = 0;
  clearedWatchIds.length = 0;
  trafficLayerMaps.length = 0;
  locationIcons.length = 0;
  fakeNow = 1_000_000;
});

afterAll(() => {
  mock.module("@/components/AddressAutocomplete", () => ({
    AddressAutocomplete: OriginalAddressAutocomplete,
  }));
  Date.now = originalDateNow;
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  mock.restore();
});

function textOf(node: ReactTestInstance): string {
  return node.children.map((child) => (typeof child === "string" ? child : textOf(child))).join("");
}

function button(root: ReactTestInstance, label: RegExp) {
  return root.find((node) => node.type === "button" && label.test(textOf(node)));
}

function position(lat: number, lng: number, accuracy = 5): GeolocationPosition {
  return {
    coords: {
      latitude: lat,
      longitude: lng,
      accuracy,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
      toJSON: () => ({}),
    },
    timestamp: fakeNow,
    toJSON: () => ({}),
  };
}

function routeReplacementCalls() {
  return transportCalls.filter(
    (call) => call.name === "planScenicRoute" || call.name === "recomputeDirections",
  );
}

it("autocomplete entitlement permits subscribers and the matching owner without admitting other grants", async () => {
  const { PlanPage } = await import("./_authenticated/plan");
  const { SurpriseForm } = await import("./_authenticated/surprise");
  // The route context is authenticated as this owner. The separate getUser()
  // fixture returns "test-user"; it must not override the route's identity.
  const owner = "11111111-1111-4111-8111-111111111111";
  for (const [paid, grant, allowed] of [
    [true, undefined, true],
    [false, { userId: owner, authorized: true }, true],
    [false, { userId: "another-account", authorized: true }, false],
    [false, { userId: owner, authorized: false }, false],
    [false, undefined, false],
  ] as const) {
    premium = paid;
    ownerTesting = grant;
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(<PlanPage />, {
        createNodeMock: () => ({ scrollIntoView() {} }),
      });
    });
    const fields = renderer.root.findAll((n) => (n.type as unknown) === "address-autocomplete");
    assert.ok(fields.length >= 2);
    assert.ok(fields.every((field) => field.props.providerEnabled === allowed));
    await act(async () => renderer.unmount());
    await act(async () => {
      renderer = TestRenderer.create(<SurpriseForm ownerId={owner} />);
    });
    const surpriseFields = renderer.root.findAll(
      (n) => (n.type as unknown) === "address-autocomplete",
    );
    assert.equal(surpriseFields.length, 1);
    assert.equal(surpriseFields[0].props.providerEnabled, allowed);
    await act(async () => renderer.unmount());
  }
});

describe("mounted Production PlanPage navigation safety", () => {
  it("keeps navigation observational through the connected useServerFn transport", async () => {
    const { PlanPage } = await import("./_authenticated/plan");
    const { ScenicMap } = await import("../components/ScenicMap");
    const { ActiveNavigationMap } = await import("../components/ActiveNavigationMap");
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(<PlanPage />, {
        createNodeMock: () => ({ scrollIntoView() {} }),
      });
    });

    const addresses = renderer.root.findAll(
      (node) => (node.type as unknown) === "address-autocomplete",
    );
    await act(async () => {
      addresses.find((node) => node.props.id === "start")!.props.onChange("Start A");
      addresses.find((node) => node.props.id === "end")!.props.onChange("End A");
    });
    await act(async () => {
      renderer.root.findByType("form").props.onSubmit({ preventDefault() {} });
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    assert.deepEqual(
      transportCalls.map((call) => call.name),
      ["planScenicRoute"],
    );

    await act(async () => button(renderer.root, /Begin journey/).props.onClick());
    const journeyA = renderer.root
      .findAllByType(ScenicMap)
      .find((node) => node.props.navMode)!.props;
    const journeyAIdentity = renderer.root.findByType(ActiveNavigationMap).props.journeyIdentity;
    assert.equal(journeyA.encodedPolyline, "geometry-a");
    assert.equal(journeyA.routeDurationSeconds, 3_600);
    assert.deepEqual(journeyA.steps, journeyAResult.directions.steps);
    assert.deepEqual(journeyA.points, [
      { lat: 51.5, lng: -0.1, label: "Start A", kind: "start" },
      { lat: 51.55, lng: -0.1, label: "First", kind: "waypoint" },
      { lat: 51.6, lng: -0.1, label: "Second", kind: "waypoint" },
      { lat: 51.65, lng: -0.1, label: "End A", kind: "end" },
    ]);
    assert.equal("onReroute" in journeyA, false);
    assert.ok(geolocationWatches.length >= 1);
    const journeyAWatch = geolocationWatches.at(-1)!;
    assert.equal(locationIcons.at(-1)?.fillColor, "#b6532b");
    const fix = position(51.5, -0.1);
    const movingFix = {
      ...fix,
      coords: { ...fix.coords, heading: 90, speed: 10 },
    };
    await act(async () => journeyAWatch.success(movingFix));
    assert.equal(locationIcons.at(-1)?.fillColor, "#b6532b");
    assert.equal(typeof locationIcons.at(-1)?.path, "string");
    assert.equal(locationIcons.at(-1)?.rotation, 90);
    assert.ok(synchronizedFrames > 0, "mounted completed line must use the painted marker frame");

    transportCalls.length = 0;
    const gpsObservations = [
      position(51.51, -0.1),
      position(51.52, -0.12),
      position(51.52, -0.12),
      position(51.57, -0.12),
      position(51.62, -0.12),
      position(51.58, -0.12),
    ];
    for (const observation of gpsObservations) {
      fakeNow += 120_000;
      await act(async () => journeyAWatch.success(observation));
    }
    assert.equal(routeReplacementCalls().length, 0);
    assert.ok(transportCalls.every((call) => call.name === "fetchSpeedLimit"));
    assert.equal(transportCalls.length, 0); // Unverified speed limits are disabled.
    for (const call of transportCalls) {
      const payload = call.payload as {
        data?: { lat?: unknown; lng?: unknown };
      };
      assert.equal(Number.isFinite(payload.data?.lat), true);
      assert.equal(Number.isFinite(payload.data?.lng), true);
    }
    const postGpsJourneyA = renderer.root
      .findAllByType(ScenicMap)
      .find((node) => node.props.navMode)!.props;
    assert.equal(postGpsJourneyA.encodedPolyline, "geometry-a");
    assert.equal(postGpsJourneyA.routeDurationSeconds, 3_600);
    assert.deepEqual(postGpsJourneyA.steps, journeyAResult.directions.steps);
    assert.deepEqual(postGpsJourneyA.points, journeyA.points);
    assert.equal(
      renderer.root.findByType(ActiveNavigationMap).props.journeyIdentity,
      journeyAIdentity,
    );
    assert.match(textOf(renderer.root), /Navigate: Journey A/);
    assert.ok(trafficLayerMaps.some((map) => map !== null));
    transportCalls.length = 0;

    await act(async () => button(renderer.root, /^Traffic map$/).props.onClick());
    assert.equal(
      renderer.root.findAllByType(ScenicMap).find((node) => node.props.navMode)!.props.showTraffic,
      false,
    );
    assert.equal(trafficLayerMaps.at(-1), null);
    assert.equal(transportCalls.length, 0);

    await act(async () => button(renderer.root, /Take the better route/).props.onClick());
    const journeyB = renderer.root
      .findAllByType(ScenicMap)
      .find((node) => node.props.navMode)!.props;
    assert.equal(journeyB.encodedPolyline, "geometry-b");
    assert.equal(journeyB.routeDurationSeconds, 4_800);
    assert.deepEqual(journeyB.steps, journeyBPayload.directions.steps);
    assert.deepEqual(journeyB.points, journeyA.points);
    assert.notEqual(
      renderer.root.findByType(ActiveNavigationMap).props.journeyIdentity,
      journeyAIdentity,
    );
    assert.equal(clearedWatchIds.includes(journeyAWatch.id), true);
    const journeyBWatch = geolocationWatches.at(-1)!;
    assert.notEqual(journeyBWatch.id, journeyAWatch.id);
    fakeNow += 120_000;
    await act(async () => journeyAWatch.success(position(51.54, -0.13)));
    const journeyBAfterStale = renderer.root
      .findAllByType(ScenicMap)
      .find((node) => node.props.navMode)!.props;
    assert.equal(journeyBAfterStale.encodedPolyline, "geometry-b");
    assert.equal(journeyBAfterStale.routeDurationSeconds, 4_800);
    assert.deepEqual(journeyBAfterStale.steps, journeyBPayload.directions.steps);
    assert.deepEqual(journeyBAfterStale.points, journeyA.points);
    fakeNow += 120_000;
    await act(async () => journeyBWatch.success(position(51.53, -0.1)));
    assert.match(textOf(renderer.root), /Navigate: Journey B/);
    assert.match(textOf(renderer.root), /Off route/); // Wrong-road fixes cannot retain maneuver guidance.
    assert.equal(routeReplacementCalls().length, 0);
    assert.ok(transportCalls.every((call) => call.name === "fetchSpeedLimit"));

    const activeDialog = renderer.root.findByType(
      (await import("../components/ActiveNavigationDialog")).ActiveNavigationDialog,
    );
    assert.equal(activeDialog.props.open, true);
    const end = renderer.root
      .findAllByType("button")
      .find((node) => node.props["aria-label"] === "End navigation")!;
    assert.ok(end);
    await act(async () => end.props.onClick());
    assert.equal(renderer.root.findAllByType(ActiveNavigationMap).length, 0);
    assert.equal(clearedWatchIds.includes(journeyBWatch.id), true);
    assert.match(textOf(renderer.root), /Journey B/);
    assert.equal(routeReplacementCalls().length, 0);
    await act(async () => button(renderer.root, /Start route/).props.onClick());
    assert.equal(renderer.root.findAllByType(ActiveNavigationMap).length, 1);
    assert.equal(
      renderer.root.findAllByType(ScenicMap).filter((node) => node.props.navMode).length,
      1,
    );

    await act(async () => renderer.unmount());
    assert.equal(clearedWatchIds.includes(journeyBWatch.id), true);
    for (const watch of geolocationWatches) {
      assert.equal(clearedWatchIds.includes(watch.id), true);
    }
    transportCalls.length = 0;
    fakeNow += 120_000;
    await act(async () => journeyBWatch.success(position(51.54, -0.1)));
    assert.equal(routeReplacementCalls().length, 0);
  });

  it("keeps the ActiveNavigationMap identity and unmount guard independently covered", async () => {
    const { ActiveNavigationMap } = await import("../components/ActiveNavigationMap");
    const { ScenicMap } = await import("../components/ScenicMap");
    const journeyAEvents: RouteProgress[] = [];
    const journeyBEvents: RouteProgress[] = [];
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <ActiveNavigationMap
          journeyIdentity="a"
          points={[]}
          encodedPolyline="a"
          onProgress={(event) => event && journeyAEvents.push(event)}
        />,
        { createNodeMock: () => ({}) },
      );
    });
    const stale = renderer.root.findByType(ScenicMap).props.onProgress;
    await act(async () => {
      renderer.update(
        <ActiveNavigationMap
          journeyIdentity="b"
          points={[]}
          encodedPolyline="b"
          onProgress={(event) => event && journeyBEvents.push(event)}
        />,
      );
    });
    const current = renderer.root.findByType(ScenicMap).props.onProgress;
    const progress = {
      onRoute: true,
      percent: 1,
      remainingMeters: 1,
      remainingSeconds: 1,
      distanceFromRouteMeters: 1,
    };
    await act(async () => {
      stale(progress);
      current(progress);
    });
    assert.deepEqual(journeyAEvents, []);
    assert.deepEqual(journeyBEvents, [progress]);
    await act(async () => renderer.unmount());
    await act(async () => current(progress));
    assert.deepEqual(journeyBEvents, [progress]);
  });

  it("atomically recovers the active route without replaying scenic generation", async () => {
    const { PlanPage } = await import("./_authenticated/plan");
    const { ActiveNavigationMap } = await import("../components/ActiveNavigationMap");
    clearPlannerSession();
    transportCalls.length = 0;
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(<PlanPage />, {
        createNodeMock: () => ({ scrollIntoView() {} }),
      });
    });
    const fields = renderer.root.findAll(
      (node) => (node.type as unknown) === "address-autocomplete",
    );
    await act(async () => {
      fields.find((node) => node.props.id === "start")!.props.onChange("Start A");
      fields.find((node) => node.props.id === "end")!.props.onChange("End A");
    });
    await act(async () => {
      renderer.root.findByType("form").props.onSubmit({ preventDefault() {} });
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    await act(async () => button(renderer.root, /Begin journey/).props.onClick());
    transportCalls.length = 0;
    const old = renderer.root.findByType(ActiveNavigationMap).props;
    await act(async () => {
      await old.onOffRoute({ lat: 51.51, lng: -0.11 });
    });
    const next = renderer.root.findByType(ActiveNavigationMap).props;
    assert.equal(
      next.encodedPolyline,
      "geometry-b",
      JSON.stringify({
        calls: transportCalls,
        status: textOf(renderer.root).match(/Rerouting|Route recovery unavailable|Route updated/),
      }),
    );
    assert.deepEqual(next.steps, journeyBPayload.directions.steps);
    assert.notEqual(next.journeyIdentity, old.journeyIdentity);
    assert.deepEqual(
      transportCalls.map((x) => x.name),
      ["recoverNavigationRoute"],
    );
    await act(async () => {
      await next.onOffRoute({ lat: 51.51, lng: -0.11 });
    });
    assert.equal(transportCalls.length, 1);
    await act(async () => renderer.unmount());
  });

  it("retains a repository-wide forbidden-symbol backstop", () => {
    assert.doesNotMatch(planSource, /recomputeDirections|handleReroute|onReroute/);
    assert.doesNotMatch(planSource, /alternateRoutes|onAlternateClick|savedSeconds/);
    assert.doesNotMatch(planSource, /Switch route|saves \d+ min|avoids traffic/);
    assert.match(planSource, /planScenicRoute/);
    assert.match(planSource, /<ActiveNavigationMap/);
  });
});

describe("mounted planner personalisation defaults", () => {
  it("opens personalised and idle, carries differences only on Generate, and never reapplies after edits", async () => {
    const { PlanPage } = await import("./_authenticated/plan");
    const ownerId = "11111111-1111-4111-8111-111111111111";
    const profiles = [
      {
        preferredMoods: ["Peaceful"],
        preferredThemes: ["Forest"],
        preferredExtraTime: 30,
      },
      {
        preferredMoods: ["Adventurous"],
        preferredThemes: ["Coastal"],
        preferredExtraTime: 60,
      },
    ];
    for (const profile of profiles) {
      clearPlannerSession();
      transportCalls.length = 0;
      const defaults = onboardingPlannerDefaults(profile);
      let renderer!: TestRenderer.ReactTestRenderer;
      await act(async () => {
        renderer = TestRenderer.create(<PlanPage accountDefaults={{ ownerId, defaults }} />, {
          createNodeMock: () => ({ scrollIntoView() {} }),
        });
      });
      assert.deepEqual(readPlannerSession(ownerId)?.planner.moods, profile.preferredMoods);
      assert.deepEqual(readPlannerSession(ownerId)?.planner.themes, profile.preferredThemes);
      assert.equal(
        readPlannerSession(ownerId)?.planner.requestedExtraMinutes,
        profile.preferredExtraTime,
      );
      assert.equal(transportCalls.length, 0);
      const addresses = renderer.root.findAll(
        (node) => (node.type as unknown) === "address-autocomplete",
      );
      await act(async () => {
        addresses.find((node) => node.props.id === "start")!.props.onChange("Start A");
        addresses.find((node) => node.props.id === "end")!.props.onChange("End A");
      });
      await act(async () => {
        renderer.root.findByType("form").props.onSubmit({ preventDefault() {} });
        await Promise.resolve();
        await Promise.resolve();
      });
      const request = transportCalls.find((call) => call.name === "planScenicRoute")?.payload;
      assert.ok(request && typeof request === "object" && "data" in request);
      assert.ok(request.data && typeof request.data === "object");
      assert.equal("mood" in request.data && request.data.mood, profile.preferredMoods.join(", "));
      assert.equal(
        "theme" in request.data && request.data.theme,
        profile.preferredThemes.join(", "),
      );
      assert.equal(
        "extra_minutes" in request.data && request.data.extra_minutes,
        profile.preferredExtraTime,
      );
      const generated = readPlannerSession(ownerId)?.result;
      const moodButton = renderer.root
        .findAll(
          (node) =>
            node.type === "button" && node.props.title === `Remove ${profile.preferredMoods[0]}`,
        )
        .at(-1)!;
      await act(async () => {
        moodButton.props.onClick();
        renderer.root
          .find((node) => (node.type as unknown) === "planner-slider")
          .props.onValueChange([20]);
      });
      await act(async () =>
        renderer.update(
          <PlanPage
            accountDefaults={{
              ownerId,
              defaults: onboardingPlannerDefaults(profiles[1]),
            }}
          />,
        ),
      );
      assert.deepEqual(readPlannerSession(ownerId)?.planner.moods, []);
      assert.equal(readPlannerSession(ownerId)?.planner.requestedExtraMinutes, 20);
      assert.equal(readPlannerSession(ownerId)?.result, generated);
      await act(async () => renderer.unmount());
      await act(async () => {
        renderer = TestRenderer.create(<PlanPage accountDefaults={{ ownerId, defaults }} />, {
          createNodeMock: () => ({ scrollIntoView() {} }),
        });
      });
      assert.deepEqual(readPlannerSession(ownerId)?.planner.moods, []);
      assert.equal(readPlannerSession(ownerId)?.planner.requestedExtraMinutes, 20);
      assert.equal(readPlannerSession(ownerId)?.result, generated);
      await act(async () => renderer.unmount());
    }
    clearPlannerSession();
  });
});

describe("free planner paywall boundary", () => {
  it("configures every selection locally, preserves Not now, and resumes once after activation", async () => {
    premium = false;
    const ownerId = "11111111-1111-4111-8111-111111111111";
    const { PlanPage } = await import("./_authenticated/plan");
    let renderer!: TestRenderer.ReactTestRenderer;
    const mount = async () => {
      await act(async () => {
        renderer = TestRenderer.create(
          <StrictMode>
            <PlanPage
              accountDefaults={{
                ownerId,
                defaults: {
                  moods: ["Peaceful"],
                  themes: ["Countryside"],
                  requestedExtraMinutes: 20,
                },
              }}
            />
          </StrictMode>,
          { createNodeMock: () => ({ scrollIntoView() {} }) },
        );
      });
    };
    await mount();
    assert.equal(navigations.length, 0);
    await act(async () => {
      await button(renderer.root, /Use my current location/).props.onClick();
    });
    assert.equal(readPlannerSession(ownerId)?.planner.start, "51.5,-0.1");
    assert.deepEqual(
      transportCalls.map((c) => c.name),
      ["reverseGeocode"],
    );
    assert.deepEqual(readPlannerSession(ownerId)?.planner.moods, ["Peaceful"]);
    const addresses = renderer.root.findAll(
      (node) => (node.type as unknown) === "address-autocomplete",
    );
    assert.ok(addresses.every((node) => node.props.providerEnabled === false));
    assert.equal(addresses.find((node) => node.props.id === "start")!.props.value, "Test address");
    await act(async () => {
      addresses.find((node) => node.props.id === "start")!.props.onChange("Oxford");
      addresses.find((node) => node.props.id === "end")!.props.onChange("Bath");
      renderer.root
        .find((node) => (node.type as unknown) === "planner-option" && textOf(node) === "Romantic")
        .props.onCheckedChange();
      renderer.root
        .find((node) => (node.type as unknown) === "planner-option" && textOf(node) === "Coastal")
        .props.onCheckedChange();
      renderer.root
        .find((node) => (node.type as unknown) === "planner-slider")
        .props.onValueChange([45]);
    });
    assert.deepEqual(
      transportCalls.map((c) => c.name),
      ["reverseGeocode"],
    );
    assert.equal(providerCalls, 0);
    const configured = readPlannerSession(ownerId)!.planner;
    assert.equal(configured.start, "Oxford");
    assert.equal(configured.end, "Bath");
    assert.ok(configured.moods.includes("Romantic"));
    assert.ok(configured.themes.includes("Coastal"));
    assert.equal(configured.requestedExtraMinutes, 45);
    await act(async () => {
      const submit = renderer.root.findByType("form").props.onSubmit;
      submit({ preventDefault() {} });
      submit({ preventDefault() {} });
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    assert.equal(routeReplacementCalls().length, 1);
    assert.equal(providerCalls, 0);
    assert.deepEqual(navigations, [{ to: "/pricing", search: { from: "planner" } }]);
    assert.deepEqual(readPlannerContinuation(ownerId)?.planner, configured);
    await act(async () => renderer.unmount());
    postponePlannerContinuation(ownerId);
    await mount();
    assert.deepEqual(readPlannerSession(ownerId)?.planner, configured);
    assert.equal(routeReplacementCalls().length, 1);
    await act(async () => renderer.unmount());
    premium = true;
    assert.equal(armPlannerContinuation(ownerId), true);
    await mount();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    assert.equal(providerCalls, 1);
    assert.equal(routeReplacementCalls().length, 2);
    const payload = routeReplacementCalls().at(-1)!.payload as {
      data: Record<string, unknown>;
    };
    assert.equal(payload.data.start_address, "Oxford");
    assert.equal(payload.data.end_address, "Bath");
    assert.equal(payload.data.extra_minutes, 45);
    await act(async () => renderer.unmount());
    await mount();
    assert.equal(providerCalls, 1);
    assert.equal(navigations.length, 1);
    await act(async () => renderer.unmount());
  });
});

describe("current-location presentation and authority", () => {
  it("retains exact routing coordinates, reuses the name and clears authority on edit", async () => {
    const { PlanPage } = await import("./_authenticated/plan");
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(<PlanPage />, {
        createNodeMock: () => ({ scrollIntoView() {} }),
      });
    });
    const origin = () =>
      renderer.root
        .findAll((n) => (n.type as unknown) === "address-autocomplete")
        .find((n) => n.props.id === "start")!;
    await act(async () => {
      await button(renderer.root, /Use my current location/).props.onClick();
    });
    assert.equal(origin().props.value, "");
    assert.equal(origin().props.displayLabel, "Test address");
    assert.equal(
      readPlannerSession("11111111-1111-4111-8111-111111111111")?.planner.start,
      "51.5,-0.1",
    );
    await act(async () => renderer.update(<PlanPage />));
    await act(async () => {
      await button(renderer.root, /Use my current location/).props.onClick();
    });
    assert.equal(transportCalls.filter((c) => c.name === "reverseGeocode").length, 1);
    await act(async () => origin().props.onChange("Oxford"));
    assert.equal(origin().props.value, "Oxford");
    assert.equal(
      readPlannerSession("11111111-1111-4111-8111-111111111111")?.planner.start,
      "Oxford",
    );
    await act(async () => renderer.unmount());
  });
  it("late reverse-geocode completion cannot overwrite a manual origin", async () => {
    let resolve!: (value: { address: string }) => void;
    reverseResult = () =>
      new Promise((r) => {
        resolve = r;
      });
    const { PlanPage } = await import("./_authenticated/plan");
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(<PlanPage />, {
        createNodeMock: () => ({ scrollIntoView() {} }),
      });
    });
    const origin = () =>
      renderer.root
        .findAll((n) => (n.type as unknown) === "address-autocomplete")
        .find((n) => n.props.id === "start")!;
    let pending!: Promise<void>;
    await act(async () => {
      pending = button(renderer.root, /Use my current location/).props.onClick();
      await new Promise((r) => setTimeout(r, 0));
    });
    assert.equal(origin().props.value, "");
    assert.equal(origin().props.displayLabel, "Current location");
    await act(async () => origin().props.onChange("Bath"));
    await act(async () => {
      resolve({ address: "Old address" });
      await pending;
    });
    assert.equal(origin().props.value, "Bath");
    assert.equal(readPlannerSession("11111111-1111-4111-8111-111111111111")?.planner.start, "Bath");
    await act(async () => renderer.unmount());
  });
});

describe("approved free location naming", () => {
  it("quietly falls back for both tiers and does not retry on rerender", async () => {
    const { PlanPage } = await import("./_authenticated/plan");
    for (const subscribed of [false, true]) {
      premium = subscribed;
      clearPlannerSession();
      transportCalls.length = 0;
      reverseResult = async () => {
        throw new Error("GEOCODING_FAILED");
      };
      let renderer!: TestRenderer.ReactTestRenderer;
      await act(async () => {
        renderer = TestRenderer.create(<PlanPage />, {
          createNodeMock: () => ({ scrollIntoView() {} }),
        });
      });
      await act(async () => {
        await button(renderer.root, /Use my current location/).props.onClick();
      });
      const origin = renderer.root
        .findAll((n) => (n.type as unknown) === "address-autocomplete")
        .find((n) => n.props.id === "start")!;
      assert.equal(origin.props.value, "");
      assert.equal(origin.props.displayLabel, "Current location");
      assert(!textOf(renderer.root).includes("A place name isn’t available"));
      assert(!textOf(renderer.root).includes("address couldn't be loaded"));
      await act(async () => renderer.update(<PlanPage />));
      await act(async () => {
        await button(renderer.root, /Use my current location/).props.onClick();
      });
      assert.equal(transportCalls.filter((c) => c.name === "reverseGeocode").length, 1);
      assert.equal(providerCalls, 0);
      await act(async () => renderer.unmount());
    }
  });
  it("route submission receives exact coordinates rather than the presentation label", async () => {
    const { PlanPage } = await import("./_authenticated/plan");
    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(<PlanPage />, {
        createNodeMock: () => ({ scrollIntoView() {} }),
      });
    });
    await act(async () => {
      await button(renderer.root, /Use my current location/).props.onClick();
    });
    const addresses = renderer.root.findAll((n) => (n.type as unknown) === "address-autocomplete");
    await act(async () => addresses.find((n) => n.props.id === "end")!.props.onChange("Bath"));
    await act(async () => {
      renderer.root.findByType("form").props.onSubmit({ preventDefault() {} });
      await new Promise((r) => setTimeout(r, 5));
    });
    const call = transportCalls.find((c) => c.name === "planScenicRoute")!;
    assert.equal(
      (call.payload as { data: { start_address: string } }).data.start_address,
      "51.5,-0.1",
    );
    await act(async () => renderer.unmount());
  });
});

describe("current-location accuracy promotion", () => {
  it("promotes a fresh fix to stored routing coordinates and preserves subsequent manual authority", async () => {
    const { PlanPage } = await import("./_authenticated/plan");
    for (const manual of [false, true]) {
      clearPlannerSession();
      let finish!: (fix: import("@/lib/location-authority").LocationFix) => void;
      refineLocation = () =>
        new Promise((resolve) => {
          finish = resolve;
        });
      let renderer!: TestRenderer.ReactTestRenderer;
      await act(async () => {
        renderer = TestRenderer.create(<PlanPage />, {
          createNodeMock: () => ({ scrollIntoView() {} }),
        });
      });
      await act(async () => {
        await button(renderer.root, /Use my current location/).props.onClick();
      });
      if (manual)
        await act(async () =>
          renderer.root
            .findAll((n) => (n.type as unknown) === "address-autocomplete")
            .find((n) => n.props.id === "start")!
            .props.onChange("Manual origin"),
        );
      await act(async () =>
        finish({
          lat: 51.51,
          lng: -0.11,
          accuracy: 5,
          timestamp: Date.now() + 1,
          source: "native",
        }),
      );
      assert.equal(
        readPlannerSession("11111111-1111-4111-8111-111111111111")?.planner.start,
        manual ? "Manual origin" : "51.51,-0.11",
      );
      await act(async () => renderer.unmount());
    }
  });
});
