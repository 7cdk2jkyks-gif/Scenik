import { recordNavigationTiming, type NavigationTimingReason } from "@/lib/navigation-timing";
import { remainingRouteSeconds } from "@/lib/navigation-eta";
import { highlightDiscovery, type DiscoveryMapPlace } from "@/lib/discovery-map-highlight";
import { createGuidanceValidity } from "@/lib/navigation-guidance-validity";
import { recordMarkerDiagnostic } from "@/lib/marker-diagnostics";
import { haversineMeters, snapToPath, routeBearing } from "@/lib/navigation-geometry";
import { useEffect, useRef, useState } from "react";
import { loadGoogleMaps } from "@/lib/google-maps-loader";
import { decodePolyline } from "@/lib/polyline";
import {
  createPositionPresenter,
  positionIcon,
  reliableCourse,
  shortestAngle,
  type CourseFix,
} from "@/lib/navigation-position";
import {
  positionedManeuver,
  verifiedManeuverPositions,
  freshLocation,
  arrivalEligible,
  observeDeviation,
  initialDeviation,
} from "@/lib/navigation-guidance";
import { getLocationAuthority, nativeLocationGranted } from "@/lib/location-authority";
import { startNavigationLocation } from "@/lib/navigation-location";
import { WifiOff } from "lucide-react";

type LatLngLiteral = { lat: number; lng: number };

let latestKnownUserLocation: LatLngLiteral | null = null;

declare global {
  interface Window {
    google?: {
      maps: {
        LatLngBounds: new () => { extend: (p: LatLngLiteral) => void };
        Map: new (
          el: HTMLElement,
          opts: Record<string, unknown>,
        ) => {
          getHeading?: () => number | undefined;
          setHeading?: (heading: number) => void;
          fitBounds: (b: unknown, padding?: number) => void;
          panTo: (p: LatLngLiteral) => void;
          setCenter: (p: LatLngLiteral) => void;
          setZoom: (z: number) => void;
          setOptions: (opts: Record<string, unknown>) => void;
          addListener: (
            ev: string,
            cb: (e: { latLng?: { lat: () => number; lng: () => number } }) => void,
          ) => { remove?: () => void };
        };
        Marker: new (opts: Record<string, unknown>) => {
          setMap: (m: unknown | null) => void;
          setPosition: (p: LatLngLiteral) => void;
          setIcon: (icon: Record<string, unknown>) => void;
          setTitle: (title: string) => void;
          addListener?: (ev: string, cb: () => void) => void;
        };
        Polyline: new (opts: Record<string, unknown>) => { setMap: (m: unknown | null) => void };
        Circle: new (opts: Record<string, unknown>) => {
          setMap: (m: unknown | null) => void;
          setCenter: (p: LatLngLiteral) => void;
          setRadius: (r: number) => void;
        };
        TrafficLayer: new () => { setMap: (m: unknown | null) => void };
        InfoWindow: new (opts?: Record<string, unknown>) => {
          open: (opts: Record<string, unknown>) => void;
          close: () => void;
          setContent: (c: string | HTMLElement) => void;
        };
        Point: new (x: number, y: number) => unknown;
        Size: new (w: number, h: number) => unknown;
        SymbolPath: { CIRCLE: number };
        event: { removeListener: (l: unknown) => void };
        geometry?: {
          encoding: {
            decodePath: (encoded: string) => Array<{ lat: () => number; lng: () => number }>;
          };
        };
      };
    };
  }
}

export interface RoadReportMarker {
  id: string;
  kind: "camera" | "closure" | "works" | "hazard";
  lat: number;
  lng: number;
  note?: string;
  mine?: boolean;
}

export interface MapPoint {
  lat: number;
  lng: number;
  label?: string;
  kind?: "start" | "end" | "waypoint";
}

export interface DirectionStep {
  instruction: string;
  distance: string;
  duration: string;
}

export interface RouteSummary {
  distance: string;
  duration: string;
  steps: DirectionStep[];
}

export type LocationPermission = "prompt" | "granted" | "denied" | "unsupported" | "error";

export interface RouteProgress {
  onRoute: boolean;
  percent: number; // 0-100
  remainingMeters: number;
  remainingSeconds: number;
  etaRemainingSeconds?: number | null;
  distanceFromRouteMeters: number;
  arrivalEligible?: boolean;
  timestamp?: number;
}

export interface NavStepInput {
  distanceMeters: number;
  durationSeconds?: number;
  instruction?: string;
  maneuver?: string;
  startLat?: number;
  startLng?: number;
  endLat?: number;
  endLng?: number;
}

export interface StepProgress {
  fixTimestamp?: number;
  stepIndex: number;
  distanceToManeuverMeters: number;
  step: NavStepInput;
}

export function ScenicMap({
  points,
  encodedPolyline,
  className,
  onError,
  showUserLocation = false,
  onLocationStatus,
  routeDistanceMeters,
  routeDurationSeconds,
  onProgress,
  navMode = false,
  steps,
  onStepChange,
  showTraffic = false,
  reports = [],
  onMapClick,
  onReportDelete,
  onLocationTick,
  initialUserLocation,
  onUserLocationChange,
  locationRetryKey = 0,
  offline = false,
  onOffRoute,
  highlightedDiscovery,
  minimumFixTimestamp = 0,
}: {
  /** Recovery requires a sensor fix acquired after explicit Resume. */
  minimumFixTimestamp?: number;
  highlightedDiscovery?: DiscoveryMapPlace | null;
  onOffRoute?: (point: LatLngLiteral) => void;
  points: MapPoint[];
  encodedPolyline?: string;
  className?: string;
  onError?: (message: string) => void;
  showUserLocation?: boolean;
  onLocationStatus?: (status: LocationPermission, message?: string) => void;
  routeDistanceMeters?: number;
  routeDurationSeconds?: number;
  onProgress?: (p: RouteProgress | null) => void;
  navMode?: boolean;
  steps?: NavStepInput[];
  onStepChange?: (s: StepProgress | null) => void;
  showTraffic?: boolean;
  reports?: RoadReportMarker[];
  onMapClick?: (p: LatLngLiteral) => void;
  onReportDelete?: (id: string) => void;
  onLocationTick?: (p: LatLngLiteral) => void;
  initialUserLocation?: LatLngLiteral | null;
  onUserLocationChange?: (p: LatLngLiteral) => void;
  /** Bump this number to force re-requesting geolocation permission. */
  locationRetryKey?: number;
  /** Skip loading Google Maps tiles/imagery; still track GPS + progress from cached route data. */
  offline?: boolean;
}) {
  const minimumFixTimestampRef = useRef(minimumFixTimestamp);
  minimumFixTimestampRef.current = minimumFixTimestamp;
  const ref = useRef<HTMLDivElement>(null);
  const followRef = useRef(true);
  const [following, setFollowing] = useState(true);
  const [directionStatus, setDirectionStatus] = useState("Waiting for a reliable heading");
  const onOffRouteRef = useRef(onOffRoute);
  onOffRouteRef.current = onOffRoute;
  const deviationRef = useRef(initialDeviation());
  const maneuverPositionsRef = useRef<{
    steps: NavStepInput[];
    path: LatLngLiteral[];
    positions: number[] | null;
  } | null>(null);
  const mapRef = useRef<InstanceType<NonNullable<Window["google"]>["maps"]["Map"]> | null>(null);
  const userMarkerRef = useRef<InstanceType<
    NonNullable<Window["google"]>["maps"]["Marker"]
  > | null>(null);
  const positionPresenterRef = useRef<ReturnType<typeof createPositionPresenter> | null>(null);
  const courseFixRef = useRef<CourseFix | null>(null);
  const accuracyCircleRef = useRef<InstanceType<
    NonNullable<Window["google"]>["maps"]["Circle"]
  > | null>(null);
  const completedLineRef = useRef<{
    setMap: (m: unknown | null) => void;
    setPath?: (p: LatLngLiteral[]) => void;
  } | null>(null);
  const pathRef = useRef<LatLngLiteral[]>([]);
  const cumDistRef = useRef<number[]>([]);
  const totalPathDistRef = useRef<number>(0);
  const onProgressRef = useRef(onProgress);
  onProgressRef.current = onProgress;
  const onStepChangeRef = useRef(onStepChange);
  onStepChangeRef.current = onStepChange;
  const stepCumRef = useRef<number[]>([]);
  const stepsRef = useRef<NavStepInput[] | undefined>(steps);
  stepsRef.current = steps;
  const routeDistanceMetersRef = useRef(routeDistanceMeters);
  routeDistanceMetersRef.current = routeDistanceMeters;
  const routeDurationSecondsRef = useRef(routeDurationSeconds);
  routeDurationSecondsRef.current = routeDurationSeconds;
  const navModeRef = useRef(navMode);
  navModeRef.current = navMode;
  const cameraInitRef = useRef(false);
  const noRoutePannedRef = useRef(false);
  const onLocationTickRef = useRef(onLocationTick);
  onLocationTickRef.current = onLocationTick;
  const onUserLocationChangeRef = useRef(onUserLocationChange);
  onUserLocationChangeRef.current = onUserLocationChange;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onLocationStatusRef = useRef(onLocationStatus);
  onLocationStatusRef.current = onLocationStatus;
  const initialUserLocationRef = useRef(initialUserLocation);
  initialUserLocationRef.current = initialUserLocation;
  const pointsRef = useRef(points);
  pointsRef.current = points;
  const reportsRef = useRef(reports);
  reportsRef.current = reports;
  const lastTickAtRef = useRef<number>(0);
  // GPS smoothing state
  const smoothedRef = useRef<{ lat: number; lng: number; accuracy: number; t: number } | null>(
    null,
  );
  const lastDisplayRef = useRef<LatLngLiteral | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const [mapReady, setMapReady] = useState(false);
  useEffect(() => {
    const map = mapRef.current;
    const maps = window.google?.maps;
    if (!mapReady || !map || !maps) return;
    return highlightDiscovery(
      map,
      (options) => new maps.Marker(options),
      highlightedDiscovery,
      navMode,
      offline,
    );
  }, [mapReady, highlightedDiscovery, navMode, offline]);

  const pointsKey = points
    .map((point) => `${point.kind ?? "waypoint"}:${point.lat}:${point.lng}:${point.label ?? ""}`)
    .join("|");

  useEffect(() => {
    let cancelled = false;
    const markers: Array<{ setMap: (m: unknown | null) => void }> = [];
    let polyline: { setMap: (m: unknown | null) => void } | null = null;

    // Offline branch: skip Google Maps entirely (no tile requests) but still
    // populate path refs from the cached polyline so GPS progress + step
    // tracking keep working. Tiles are never cached — Google ToS-compliant.
    if (offline) {
      if (encodedPolyline) {
        try {
          const latLngs = decodePolyline(encodedPolyline);
          if (latLngs.length >= 2) {
            pathRef.current = latLngs;
            const cum: number[] = [0];
            let total = 0;
            for (let i = 1; i < latLngs.length; i++) {
              total += haversineMeters(latLngs[i - 1], latLngs[i]);
              cum.push(total);
            }
            cumDistRef.current = cum;
            totalPathDistRef.current = total;
          }
        } catch {
          /* noop — progress will simply be inert */
        }
      }
      return () => {
        cancelled = true;
        pathRef.current = [];
        cumDistRef.current = [];
        totalPathDistRef.current = 0;
      };
    }

    loadGoogleMaps()
      .then(() => {
        if (cancelled || !ref.current || !window.google) return;
        const g = window.google;

        // When entering nav mode with a known last position, boot the map
        // already centred+zoomed on the user so there's no visible camera jump.
        const knownUserLocation =
          lastDisplayRef.current ?? latestKnownUserLocation ?? initialUserLocationRef.current;
        const bootAtUser = navModeRef.current && knownUserLocation;
        const center = bootAtUser
          ? knownUserLocation!
          : (pointsRef.current[0] ?? { lat: 37.7749, lng: -122.4194 });
        const map = new g.maps.Map(ref.current, {
          center: { lat: center.lat, lng: center.lng },
          zoom: navModeRef.current ? 17 : 8,
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: false,
          gestureHandling: "greedy",
          renderingType: "VECTOR",
          headingInteractionEnabled: true,
          zoomControl: false,
          cameraControl: false,
          // Cloud styling belongs to this Map ID; inline styles are incompatible.
          mapId: "c56890f211e11a3c8a731e1a",
        });
        mapRef.current = map;

        const mapPoints = pointsRef.current;
        if (mapPoints.length > 0) {
          const bounds = new g.maps.LatLngBounds();
          mapPoints.forEach((p) => bounds.extend({ lat: p.lat, lng: p.lng }));

          mapPoints.forEach((p, i) => {
            const isStart = p.kind === "start";
            const isEnd = p.kind === "end";
            const m = new g.maps.Marker({
              map,
              position: { lat: p.lat, lng: p.lng },
              label: isStart ? "A" : isEnd ? "B" : String(i),
              title: p.label,
            });
            markers.push(m);
          });

          if (encodedPolyline && g.maps.geometry?.encoding) {
            try {
              const path = g.maps.geometry.encoding.decodePath(encodedPolyline);
              const latLngs = path.map((p) => ({ lat: p.lat(), lng: p.lng() }));
              latLngs.forEach((p) => bounds.extend(p));
              // Outer soft glow (wide, low opacity) — gives the line a clean halo on any basemap
              new g.maps.Polyline({
                map,
                path: latLngs,
                strokeColor: "#ffffff",
                strokeWeight: 13,
                strokeOpacity: 0.55,
                geodesic: true,
                clickable: false,
                zIndex: 48,
              });
              // Dark casing for crisp edges
              new g.maps.Polyline({
                map,
                path: latLngs,
                strokeColor: "#7a1f0d",
                strokeWeight: 9,
                strokeOpacity: 0.95,
                geodesic: true,
                clickable: false,
                zIndex: 49,
              });
              // Main route stroke
              polyline = new g.maps.Polyline({
                map,
                path: latLngs,
                strokeColor: "#ff6a44",
                strokeWeight: 5,
                strokeOpacity: 1,
                geodesic: true,
                clickable: false,
                zIndex: 50,
              });
              // Cache path + cumulative distances for progress tracking
              pathRef.current = latLngs;
              const cum: number[] = [0];
              let total = 0;
              for (let i = 1; i < latLngs.length; i++) {
                total += haversineMeters(latLngs[i - 1], latLngs[i]);
                cum.push(total);
              }
              cumDistRef.current = cum;
              totalPathDistRef.current = total;
              // Completed (traveled) overlay — starts empty, drawn in deep green
              completedLineRef.current = new g.maps.Polyline({
                map,
                path: [],
                strokeColor: "#1f7a3a",
                strokeWeight: 5,
                strokeOpacity: 1,
                geodesic: true,
                clickable: false,
                zIndex: 51,
              }) as { setMap: (m: unknown | null) => void; setPath?: (p: LatLngLiteral[]) => void };
            } catch {
              onErrorRef.current?.("Unable to draw route on map.");
            }
          }

          // In nav mode, stay locked on the user — do not fit the whole route bounds.
          if (!navModeRef.current) map.fitBounds(bounds, 60);
        }
        setMapReady(true);
      })
      .catch((err) => {
        console.error(err);
        onErrorRef.current?.("Unable to load map. Please try again.");
      });

    return () => {
      cancelled = true;
      markers.forEach((m) => m.setMap(null));
      if (polyline) polyline.setMap(null);
      completedLineRef.current?.setMap(null);
      completedLineRef.current = null;
      userMarkerRef.current?.setMap(null);
      accuracyCircleRef.current?.setMap(null);
      userMarkerRef.current = null;
      accuracyCircleRef.current = null;
      pathRef.current = [];
      cumDistRef.current = [];
      totalPathDistRef.current = 0;
      setMapReady(false);
      mapRef.current = null;
    };
  }, [pointsKey, encodedPolyline, offline]);

  // Heading presentation has its own bounded animation; it never changes camera or route state.
  useEffect(() => {
    const map = mapRef.current;
    const g = window.google;
    if (!mapReady || !showUserLocation || !map || !g) return;
    const presenter = createPositionPresenter(
      (icon, title) => {
        userMarkerRef.current?.setIcon(icon);
        userMarkerRef.current?.setTitle(title);
        setDirectionStatus(title);
      },
      g.maps.SymbolPath.CIRCLE,
      () => map.getHeading?.() ?? 0,
      undefined,
      (bearing) => {
        if (followRef.current && Math.abs((map.getHeading?.() ?? 0) - bearing) > 0.1) {
          map.setHeading?.(bearing);
          recordNavigationTiming({ event: "camera", state: "bearing" });
        }
      },
      recordMarkerDiagnostic,
    );
    positionPresenterRef.current = presenter;
    presenter.setNavigation(navModeRef.current);
    presenter.update(courseFixRef.current);
    const listener = map.addListener("heading_changed", presenter.cameraChanged);
    const heading = (event: Event) => {
      const fix = (event as CustomEvent<{ heading: number; accuracy: number; timestamp: number }>)
        .detail;
      if (fix) presenter.deviceHeading(fix.heading, fix.accuracy, fix.timestamp);
    };
    const bridge = (
      window as unknown as {
        webkit?: {
          messageHandlers?: { scenikNavigationHeading?: { postMessage: (x: unknown) => void } };
        };
      }
    ).webkit?.messageHandlers?.scenikNavigationHeading;
    window.addEventListener("scenik:heading", heading);
    let headingDisposed = false;
    const resume = () => {
      // The heading bridge must not become a second native permission prompt.
      void nativeLocationGranted().then((granted) => {
        if (!headingDisposed && granted && navModeRef.current)
          bridge?.postMessage({ action: "start" });
      });
    };
    resume();
    window.addEventListener("scenik:foreground", resume);
    return () => {
      headingDisposed = true;
      g.maps.event.removeListener(listener);
      window.removeEventListener("scenik:heading", heading);
      window.removeEventListener("scenik:foreground", resume);
      bridge?.postMessage({ action: "stop" });
      presenter.destroy();
      positionPresenterRef.current = null;
    };
  }, [mapReady, showUserLocation, pointsKey, encodedPolyline]);

  useEffect(() => {
    positionPresenterRef.current?.setNavigation(navMode);
  }, [navMode]);

  // User location tracking — start the browser GPS watch as soon as the caller
  // asks for location, even if Google Maps is still loading.
  useEffect(() => {
    if (!showUserLocation) return;
    let lastTimestamp = -Infinity;
    let previousTravel: { meters: number; timestamp: number } | null = null;
    let disposed = false;
    let firstFix = true;
    const hasRoute = pointsRef.current.length > 0;
    noRoutePannedRef.current = false;

    let invalidationReason: NavigationTimingReason = "expired";
    const guidance = createGuidanceValidity(() => {
      if (disposed || !navModeRef.current) return;
      recordNavigationTiming({ event: "gps", state: "invalidated", reason: invalidationReason });
      courseFixRef.current = null;
      positionPresenterRef.current?.update(null);
      onStepChangeRef.current?.(null);
      onProgressRef.current?.(null);
      completedLineRef.current?.setPath?.([]);
      deviationRef.current = { ...deviationRef.current, since: null, samples: 0 };
      setDirectionStatus("Updating location — wait for fresh GPS");
    });
    const rejectGuidance = (reason: NavigationTimingReason) => {
      invalidationReason = reason;
      guidance.reject();
    };
    const updatePosition = (pos: GeolocationPosition) => {
      if (disposed) return;
      if (!freshLocation(pos.timestamp, lastTimestamp, Date.now())) {
        rejectGuidance("stale");
        return;
      }
      if (navModeRef.current && pos.timestamp < minimumFixTimestampRef.current) {
        rejectGuidance("stale");
        return;
      }
      const rawPt = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      if (
        !Number.isFinite(rawPt.lat) ||
        !Number.isFinite(rawPt.lng) ||
        Math.abs(rawPt.lat) > 90 ||
        Math.abs(rawPt.lng) > 180 ||
        !Number.isFinite(pos.coords.accuracy) ||
        pos.coords.accuracy < 0
      ) {
        rejectGuidance("invalid");
        return;
      }

      const rawAccuracy = pos.coords.accuracy ?? 30;
      const nowMs = Date.now();

      // --- GPS smoothing: reject wild jumps, blend with previous via accuracy-weighted EMA ---
      // Drop low-quality readings (very large accuracy) unless we have no fix yet
      if (rawAccuracy > (navModeRef.current ? 50 : 150)) {
        positionPresenterRef.current?.update(null, "POSITION_REJECTED_ACCURACY");
        courseFixRef.current = null;
        rejectGuidance("accuracy");
        return;
      }

      let smoothedPt: LatLngLiteral;
      let accuracy: number;
      if (!smoothedRef.current || nowMs - smoothedRef.current.t > 5000) {
        smoothedPt = rawPt;
        accuracy = rawAccuracy;
      } else {
        const prev = smoothedRef.current;
        const dt = Math.max(0.1, (nowMs - prev.t) / 1000);
        const dist = haversineMeters(prev, rawPt);
        // Reject impossible jumps (> 60 m/s ≈ 216 km/h) — likely a fix glitch
        if (dist / dt > 60) {
          positionPresenterRef.current?.update(null, "POSITION_REJECTED_JUMP");
          courseFixRef.current = null;
          rejectGuidance("jump");
          return;
        }
        // Accuracy-weighted blend: trust the more accurate of (prediction, new reading)
        const predVar = prev.accuracy * prev.accuracy + Math.min(900, dt * dt * 4); // process noise
        const measVar = rawAccuracy * rawAccuracy;
        const k = predVar / (predVar + measVar); // Kalman gain
        smoothedPt = navModeRef.current
          ? rawPt
          : {
              lat: prev.lat + k * (rawPt.lat - prev.lat),
              lng: prev.lng + k * (rawPt.lng - prev.lng),
            };
        accuracy = Math.sqrt((1 - k) * predVar);
      }
      lastTimestamp = pos.timestamp;
      if (navModeRef.current) {
        invalidationReason = "expired";
        guidance.accept(pos.timestamp);
        recordNavigationTiming({ event: "gps", state: "accepted", fixAt: pos.timestamp });
      }
      // Capacitor exposes true/magnetic heading separately from GPS course.
      // Never interpret its generic (possibly magnetic) heading as true course.
      const nativeDirection = pos.coords as typeof pos.coords & {
        course?: number | null;
        trueHeading?: number | null;
        headingAccuracy?: number | null;
      };
      courseFixRef.current = {
        heading:
          "course" in nativeDirection ? (nativeDirection.course ?? null) : pos.coords.heading,
        speed: pos.coords.speed,
        accuracy: rawAccuracy,
        timestamp: pos.timestamp,
      };
      positionPresenterRef.current?.update(courseFixRef.current);
      if (nativeDirection.trueHeading != null && nativeDirection.headingAccuracy != null) {
        positionPresenterRef.current?.deviceHeading(
          nativeDirection.trueHeading,
          nativeDirection.headingAccuracy,
          pos.timestamp,
        );
      }
      smoothedRef.current = { ...smoothedPt, accuracy, t: nowMs };
      latestKnownUserLocation = smoothedPt;
      onUserLocationChangeRef.current?.(smoothedPt);

      if (firstFix) {
        firstFix = false;
        onLocationStatusRef.current?.("granted");
      }

      // Notify callers immediately on GPS fixes, even while the map is still booting.
      const nowTick = Date.now();
      if (onLocationTickRef.current && nowTick - lastTickAtRef.current > 15000) {
        lastTickAtRef.current = nowTick;
        try {
          onLocationTickRef.current(smoothedPt);
        } catch {
          /* noop */
        }
      }

      const g = window.google;
      const map = mapRef.current;
      const pt = smoothedPt;

      const renderPosition = (displayPt: LatLngLiteral) => {
        // Map-dependent rendering (marker, accuracy circle, panning, camera).
        // Skipped entirely when Google Maps hasn't loaded (offline mode or
        // still-booting map) — progress tracking below still runs.
        if (g && map) {
          // --- Smooth marker animation between fixes ---
          const startPt = lastDisplayRef.current ?? displayPt;
          const endPt = displayPt;
          const animStart = nowMs;
          const animDur = navModeRef.current ? 0 : 800; // Active presentation uses one accepted frame.
          if (animFrameRef.current != null) cancelAnimationFrame(animFrameRef.current);
          const step = () => {
            const t = animDur === 0 ? 1 : Math.min(1, (Date.now() - animStart) / animDur);
            const e = t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t; // easeInOutQuad
            const interp = {
              lat: startPt.lat + (endPt.lat - startPt.lat) * e,
              lng: startPt.lng + (endPt.lng - startPt.lng) * e,
            };
            if (!userMarkerRef.current) {
              userMarkerRef.current = new g.maps.Marker({
                map,
                position: interp,
                title: "Your location",
                zIndex: 9999,
                icon: positionIcon(
                  navModeRef.current ? "neutral" : "planning",
                  0,
                  g.maps.SymbolPath.CIRCLE,
                ),
              });
              positionPresenterRef.current?.cameraChanged();
              accuracyCircleRef.current = new g.maps.Circle({
                map,
                center: interp,
                radius: accuracy,
                fillColor: "#1a73e8",
                fillOpacity: 0.15,
                strokeColor: "#1a73e8",
                strokeOpacity: 0.3,
                strokeWeight: 1,
              });
            } else {
              userMarkerRef.current.setPosition(interp);
              accuracyCircleRef.current?.setCenter(interp);
              accuracyCircleRef.current?.setRadius(accuracy);
            }
            if (navModeRef.current && followRef.current) {
              map.setCenter(interp);
              recordNavigationTiming({ event: "camera", state: "center", fixAt: pos.timestamp });
            }
            lastDisplayRef.current = interp;
            if (t < 1) animFrameRef.current = requestAnimationFrame(step);
            else animFrameRef.current = null;
          };
          if (navModeRef.current) step();
          else animFrameRef.current = requestAnimationFrame(step);

          if (!hasRoute && !noRoutePannedRef.current) {
            noRoutePannedRef.current = true;
            map.panTo(displayPt);
          }

          // Navigation camera: zoom in on first nav fix (panning handled by animation loop)
          if (navModeRef.current && !cameraInitRef.current) {
            cameraInitRef.current = true;
            map.setCenter(displayPt);
            map.setZoom(17);
          }
        } else {
          // No map yet — still record the display point so any future map init
          // can boot centred on the user.
          lastDisplayRef.current = displayPt;
        }
      };

      // Route progress
      if (pathRef.current.length >= 2 && totalPathDistRef.current > 0) {
        const snap = snapToPath(
          pt,
          pathRef.current,
          cumDistRef.current,
          previousTravel
            ? {
                min: Math.max(0, previousTravel.meters - 80),
                max:
                  previousTravel.meters +
                  Math.max(80, ((pos.timestamp - previousTravel.timestamp) / 1000) * 55),
              }
            : undefined,
        );
        const currentRouteDistanceMeters = routeDistanceMetersRef.current;
        const currentRouteDurationSeconds = routeDurationSecondsRef.current;
        const totalRouteMeters =
          currentRouteDistanceMeters && currentRouteDistanceMeters > 0
            ? currentRouteDistanceMeters
            : totalPathDistRef.current;
        const traveled = (snap.traveledMeters / totalPathDistRef.current) * totalRouteMeters;
        const remaining = Math.max(0, totalRouteMeters - traveled);
        const percent = Math.max(0, Math.min(99, (traveled / totalRouteMeters) * 100));
        const movingCourse = reliableCourse(courseFixRef.current!, nowMs);
        const wrongWay =
          !!movingCourse &&
          Math.abs(
            shortestAngle(
              movingCourse.heading,
              routeBearing(
                pathRef.current[snap.segmentIndex],
                pathRef.current[snap.segmentIndex + 1],
              ),
            ),
          ) > 110;
        const onRoute = !wrongWay && snap.distanceMeters < Math.max(35, rawAccuracy * 1.5);
        if (onRoute) previousTravel = { meters: snap.traveledMeters, timestamp: pos.timestamp };
        const arrival = arrivalEligible({
          accuracy: rawAccuracy,
          destinationDistance: haversineMeters(rawPt, pathRef.current[pathRef.current.length - 1]),
          remaining,
          onRoute,
          segment: snap.segmentIndex,
          segmentCount: pathRef.current.length - 1,
        });
        if (navModeRef.current) {
          const deviation = observeDeviation(
            deviationRef.current,
            wrongWay ? Math.max(100, snap.distanceMeters) : snap.distanceMeters,
            rawAccuracy,
            pos.timestamp,
          );
          deviationRef.current = deviation.state;
          if (deviation.reroute) onOffRouteRef.current?.(rawPt);
        }
        const remainingSec =
          currentRouteDurationSeconds && totalRouteMeters > 0
            ? (remaining / totalRouteMeters) * currentRouteDurationSeconds
            : 0;

        renderPosition(navModeRef.current && onRoute ? snap.snapped : pt);

        if (onRoute && completedLineRef.current?.setPath) {
          const completed = pathRef.current.slice(0, snap.segmentIndex + 1).concat([snap.snapped]);
          completedLineRef.current.setPath(completed);
        } else if (!onRoute && completedLineRef.current?.setPath) {
          completedLineRef.current.setPath([]);
        }

        onProgressRef.current?.({
          onRoute,
          percent,
          remainingMeters: remaining,
          remainingSeconds: remainingSec,
          etaRemainingSeconds: remainingRouteSeconds(
            remaining,
            totalRouteMeters,
            currentRouteDurationSeconds ?? 0,
            stepsRef.current,
            onRoute,
          ),
          distanceFromRouteMeters: snap.distanceMeters,
          arrivalEligible: arrival,
          timestamp: pos.timestamp,
        });

        // Step tracking
        const stepArr = stepsRef.current;
        const stepCum = stepCumRef.current;
        if (stepArr && stepArr.length > 0 && stepCum.length === stepArr.length) {
          if (
            maneuverPositionsRef.current?.steps !== stepArr ||
            maneuverPositionsRef.current?.path !== pathRef.current
          ) {
            maneuverPositionsRef.current = {
              steps: stepArr,
              path: pathRef.current,
              positions: verifiedManeuverPositions(stepArr, pathRef.current, cumDistRef.current),
            };
          }
          const next = onRoute
            ? positionedManeuver(
                stepArr,
                maneuverPositionsRef.current.positions,
                snap.traveledMeters,
              )
            : null;
          if (navModeRef.current)
            recordNavigationTiming({
              event: "step",
              state: next ? "selected" : "unavailable",
              reason: next ? undefined : !onRoute ? "off_route" : "unverified_steps",
              step: next?.stepIndex,
              fixAt: pos.timestamp,
            });
          onStepChangeRef.current?.(next ? { ...next, fixTimestamp: pos.timestamp } : null);
        } else if (navModeRef.current) {
          recordNavigationTiming({
            event: "step",
            state: "unavailable",
            reason: "missing_steps",
            fixAt: pos.timestamp,
          });
        }
      } else renderPosition(pt);
    };

    const handleError = (err: GeolocationPositionError) => {
      rejectGuidance("location_error");
      positionPresenterRef.current?.update(
        null,
        err.code === 1 ? "PERMISSION_DENIED" : "LOCATION_UNAVAILABLE",
      );
      courseFixRef.current = null;
      positionPresenterRef.current?.update(null);
      if (err.code === err.PERMISSION_DENIED) {
        // The browser reports PERMISSION_DENIED for two very different reasons:
        //  1) the user actually blocked location for this origin, or
        //  2) the page runs in a context that isn't allowed to request location
        //     (e.g. an iframe without allow="geolocation", or non-secure origin).
        // Ask the Permissions API which one it is so we can show an accurate message.
        const nav = typeof navigator !== "undefined" ? navigator : null;
        const permQuery = nav?.permissions?.query?.({ name: "geolocation" as PermissionName });
        if (permQuery && typeof permQuery.then === "function") {
          permQuery
            .then((status) => {
              if (status.state === "denied") {
                onLocationStatusRef.current?.(
                  "denied",
                  "Location permission is blocked for this site. Enable it in your browser's site settings, then tap Try again.",
                );
              } else {
                onLocationStatusRef.current?.(
                  "denied",
                  "This page couldn't access your location. If you're viewing Scenik inside a preview or embed, open it in a new tab and try again.",
                );
              }
            })
            .catch(() =>
              onLocationStatusRef.current?.(
                "denied",
                "Location permission was denied. Tap Try again to request it once more.",
              ),
            );
        } else {
          onLocationStatusRef.current?.(
            "denied",
            "Location permission was denied. Tap Try again to request it once more.",
          );
        }
      } else if (err.code === err.POSITION_UNAVAILABLE) {
        onLocationStatusRef.current?.(
          "error",
          "Your location is unavailable right now. Tap Try again.",
        );
      } else if (err.code === err.TIMEOUT) {
        onLocationStatusRef.current?.("error", "Locating you took too long. Tap Try again.");
      } else {
        onLocationStatusRef.current?.("error", "Unable to access your location. Tap Try again.");
      }
    };

    onLocationStatusRef.current?.("prompt");
    let stopLocation = () => {};
    void getLocationAuthority()
      .then((authority) => {
        if (disposed) return;
        stopLocation = startNavigationLocation(
          authority,
          updatePosition,
          handleError,
          document,
          window,
          () => {
            rejectGuidance("foreground_reset");
            smoothedRef.current = null;
            onStepChangeRef.current?.(null);
            onProgressRef.current?.(null);
            setDirectionStatus("Updating location — wait for fresh GPS");
          },
        );
      })
      .catch(() => {
        if (!disposed) {
          rejectGuidance("location_error");
          onLocationStatusRef.current?.("unsupported", "Location is unavailable.");
        }
      });

    return () => {
      disposed = true;
      guidance.dispose();
      stopLocation();
      if (animFrameRef.current != null) cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
      userMarkerRef.current?.setMap(null);
      accuracyCircleRef.current?.setMap(null);
      userMarkerRef.current = null;
      accuracyCircleRef.current = null;
      courseFixRef.current = null;
      positionPresenterRef.current?.update(null);
      smoothedRef.current = null;
      lastDisplayRef.current = null;
    };
  }, [showUserLocation, pointsKey, locationRetryKey]);

  // If GPS returns before the map is ready, paint the latest fix immediately
  // once the map exists instead of waiting for the next watchPosition tick.
  useEffect(() => {
    if (!showUserLocation || !mapReady || !mapRef.current || !window.google) return;
    const pt = lastDisplayRef.current ?? latestKnownUserLocation ?? initialUserLocationRef.current;
    if (!pt || userMarkerRef.current) return;
    const g = window.google;
    const map = mapRef.current;
    userMarkerRef.current = new g.maps.Marker({
      map,
      position: pt,
      title: "Your location",
      zIndex: 9999,
      icon: positionIcon(navModeRef.current ? "neutral" : "planning", 0, g.maps.SymbolPath.CIRCLE),
    });
    positionPresenterRef.current?.cameraChanged();
    accuracyCircleRef.current = new g.maps.Circle({
      map,
      center: pt,
      radius: 30,
      fillColor: "#1a73e8",
      fillOpacity: 0.15,
      strokeColor: "#1a73e8",
      strokeOpacity: 0.3,
      strokeWeight: 1,
    });
    lastDisplayRef.current = pt;
    if (navModeRef.current) {
      cameraInitRef.current = true;
      map.setCenter(pt);
      map.setZoom(17);
    }
  }, [showUserLocation, mapReady, initialUserLocation?.lat, initialUserLocation?.lng]);

  // Precompute step cumulative distances
  useEffect(() => {
    if (!steps || steps.length === 0) {
      stepCumRef.current = [];
      return;
    }
    const totalSteps = steps.reduce((a, s) => a + (s.distanceMeters || 0), 0);
    const totalRoute =
      routeDistanceMeters && routeDistanceMeters > 0 ? routeDistanceMeters : totalSteps;
    const scale = totalSteps > 0 ? totalRoute / totalSteps : 1;
    const cum: number[] = [];
    let acc = 0;
    for (const s of steps) {
      acc += (s.distanceMeters || 0) * scale;
      cum.push(acc);
    }
    stepCumRef.current = cum;
  }, [steps, routeDistanceMeters]);

  // Reset camera-init flag whenever nav mode toggles
  useEffect(() => {
    if (!navMode) {
      cameraInitRef.current = false;
      return;
    }
    if (!mapReady || !mapRef.current) return;
    if (cameraInitRef.current) return;
    // If any map instance already has a location fix, jump instantly.
    const knownUserLocation =
      lastDisplayRef.current ?? latestKnownUserLocation ?? initialUserLocationRef.current;
    if (knownUserLocation) {
      cameraInitRef.current = true;
      mapRef.current.setCenter(knownUserLocation);
      mapRef.current.setZoom(17);
      return;
    }
  }, [navMode, mapReady, initialUserLocation?.lat, initialUserLocation?.lng]);

  // Wake lock during navigation
  useEffect(() => {
    if (!navMode) return;
    let lock: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & {
      wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> };
    };
    if (nav.wakeLock?.request) {
      nav.wakeLock
        .request("screen")
        .then((l) => {
          lock = l;
        })
        .catch(() => {});
    }
    const onVis = () => {
      if (document.visibilityState === "visible" && nav.wakeLock?.request && !lock) {
        nav.wakeLock
          .request("screen")
          .then((l) => {
            lock = l;
          })
          .catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      lock?.release().catch(() => {});
    };
  }, [navMode]);

  // Traffic layer toggle
  useEffect(() => {
    if (!mapReady || !mapRef.current || !window.google) return;
    if (!showTraffic) return;
    const layer = new window.google.maps.TrafficLayer();
    layer.setMap(mapRef.current);
    return () => layer.setMap(null);
  }, [showTraffic, mapReady]);

  // Map click → report callback
  useEffect(() => {
    if (!mapReady || !mapRef.current || !window.google || !onMapClick) return;
    const map = mapRef.current;
    const listener = map.addListener("click", (e) => {
      if (!e.latLng) return;
      onMapClick({ lat: e.latLng.lat(), lng: e.latLng.lng() });
    });
    return () => {
      try {
        window.google?.maps.event.removeListener(listener);
      } catch {
        /* noop */
      }
    };
  }, [mapReady, onMapClick]);

  // Road report markers
  const reportsKey = reports.map((r) => `${r.id}:${r.kind}:${r.mine ? 1 : 0}`).join("|");
  useEffect(() => {
    if (!mapReady || !mapRef.current || !window.google) return;
    const g = window.google;
    const map = mapRef.current;
    const markers: Array<{ setMap: (m: unknown | null) => void }> = [];
    const info = new g.maps.InfoWindow();
    const colors: Record<RoadReportMarker["kind"], string> = {
      camera: "#dc2626",
      closure: "#7c2d12",
      works: "#ca8a04",
      hazard: "#ea580c",
    };
    const labels: Record<RoadReportMarker["kind"], string> = {
      camera: "📷",
      closure: "⛔",
      works: "🚧",
      hazard: "⚠️",
    };
    reportsRef.current.forEach((r) => {
      const m = new g.maps.Marker({
        map,
        position: { lat: r.lat, lng: r.lng },
        title: `${r.kind}${r.note ? ` — ${r.note}` : ""}`,
        label: { text: labels[r.kind], fontSize: "16px" },
        icon: {
          path: g.maps.SymbolPath.CIRCLE,
          scale: 14,
          fillColor: colors[r.kind],
          fillOpacity: 0.95,
          strokeColor: "#ffffff",
          strokeWeight: 2,
        },
        zIndex: 5000,
      });
      m.addListener?.("click", () => {
        const safeNote = (r.note ?? "").replace(
          /[<>&"']/g,
          (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
        );
        const html = `
          <div style="font-family: inherit; font-size: 12px; max-width: 200px;">
            <div style="font-weight:600; text-transform:capitalize; margin-bottom:4px;">${r.kind}</div>
            ${safeNote ? `<div style="color:#555; margin-bottom:6px;">${safeNote}</div>` : ""}
            ${r.mine && onReportDelete ? `<button id="del-${r.id}" style="background:#dc2626;color:#fff;border:0;border-radius:6px;padding:4px 8px;font-size:11px;cursor:pointer;">Remove</button>` : ""}
          </div>`;
        info.setContent(html);
        info.open({ map, anchor: m });
        if (r.mine && onReportDelete) {
          setTimeout(() => {
            const btn = document.getElementById(`del-${r.id}`);
            btn?.addEventListener(
              "click",
              () => {
                onReportDelete(r.id);
                info.close();
              },
              { once: true },
            );
          }, 0);
        }
      });
      markers.push(m);
    });
    return () => {
      markers.forEach((m) => m.setMap(null));
      try {
        info.close();
      } catch {
        /* noop */
      }
    };
  }, [mapReady, reportsKey, onReportDelete]);

  if (offline) {
    return (
      <div
        className={`${className ?? "h-full w-full"} relative flex items-center justify-center overflow-hidden rounded-2xl border border-border bg-gradient-to-br from-amber-50 via-stone-50 to-amber-100`}
        aria-label="Offline mode — map imagery unavailable"
      >
        {/* Decorative paper-map texture using CSS only — no external tiles. */}
        <div
          aria-hidden
          className="absolute inset-0 opacity-30"
          style={{
            backgroundImage:
              "repeating-linear-gradient(45deg, rgba(120,80,40,0.08) 0 1px, transparent 1px 22px), repeating-linear-gradient(-45deg, rgba(120,80,40,0.08) 0 1px, transparent 1px 22px)",
          }}
        />
        <div className="relative z-10 mx-4 max-w-sm rounded-xl border border-amber-500/50 bg-background/95 px-5 py-4 text-center shadow-paper">
          <WifiOff className="mx-auto h-6 w-6 text-amber-700" strokeWidth={2} />
          <div className="mt-2 font-serif text-base font-semibold text-ink">Offline Mode</div>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Map imagery unavailable. Navigation continues using saved route data.
          </p>
        </div>
      </div>
    );
  }
  return (
    <div
      className={`${className ?? "h-full w-full rounded-2xl border bg-muted"} relative flex min-h-0 flex-col`}
    >
      <div
        ref={ref}
        className="min-h-0 w-full flex-1"
        onPointerDown={() => {
          if (navMode) {
            followRef.current = false;
            setFollowing(false);
          }
        }}
        onWheel={() => {
          if (navMode) {
            followRef.current = false;
            setFollowing(false);
          }
        }}
      />

      {navMode && (
        <div className="active-navigation-map-status flex flex-col items-end gap-2 text-xs">
          <span
            role="status"
            className={
              directionStatus === "Your position and heading"
                ? "sr-only"
                : "rounded-xl bg-background/95 px-3 py-2 shadow-paper"
            }
          >
            {directionStatus}
          </span>
          {!following && (
            <button
              type="button"
              className="min-h-11 shrink-0 rounded-xl border bg-background px-3"
              onClick={() => {
                followRef.current = true;
                setFollowing(true);
                if (lastDisplayRef.current) mapRef.current?.setCenter(lastDisplayRef.current);
                mapRef.current?.setZoom(17);
                positionPresenterRef.current?.resumeFollowing();
              }}
            >
              Re-centre
            </button>
          )}
        </div>
      )}
    </div>
  );
}
