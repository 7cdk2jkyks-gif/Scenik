# Physical navigation correctness sprint — 13 September 2026

Local implementation only. No deployment, phone installation, provider request, database operation, migration, staging, commit or push. Existing unrelated working-tree changes were preserved. The installed phone and hosted production do not contain this sprint.

## Findings and correction

1. **Left/right contradiction:** confirmed unsafe code mechanisms, not a reconstructed physical incident. ScenicMap previously selected the current segment's provider instruction while measuring distance to its end. Provider step instructions belong to the step start. Thus approaching the next left turn could retain the previous right-turn instruction. The scheduler also evaluated 20, 200 and 500 metre cues together, allowing an immediate cue to be followed by older-distance cues. No route/GPS/audio trace from the physical incident was supplied, so attributing that exact incident to one mechanism remains unproven. Provider contract reviewed at https://developers.google.com/maps/documentation/routes/understand-route-response and https://developers.google.com/maps/documentation/routes/reference/rest/v2/TopLevel/computeRoutes.
2. **Authoritative maneuver:** `upcomingManeuver` chooses the approaching provider step start; `maneuverText` supplies the same text to the visual banner, preparation and actual speech. Explicit provider LEFT/RIGHT wins over contradictory prose; no left/right is synthesized from GPS heading. Roundabout exits are retained from provider text, never guessed from geometry. Unknown actions remain conservative.
3. **Speech:** one nearest-distance cue per frame; consumed later-distance cues cannot play afterward. Cancel speech on step transition, lost guidance confidence, route replacement and terminal navigation transitions. Departure says “Join the highlighted route” rather than assuming the stationary car is facing the route. Session lifecycle now survives speech-boundary reconstruction; a mounted recovery test exposed that coupling.
4. **Off-route root cause:** the prior active boundary deliberately provided no route-replacement callback. Distance was displayed but never caused recovery. Global nearest-polyline matching could also select distant future segments. Matching now limits reachable progression; sustained accurate corridor deviation or reliably moving in the opposite direction drives recovery.
5. **Recovery:** accuracy <=40m; corridor threshold max(55m, twice accuracy); at least three accepted fixes spanning six seconds. Reverse-course disagreement over 110 degrees is also uncertain/off-route and enters the same detector. A client-wide 60-second attempt cooldown survives map replacement; only one request in flight. One authenticated server request invokes the existing subscription, rate-limit and route-generation reservation gates, then exactly one `computeDirections` call, no alternatives, no Places, no geocoding, no scenic exploration and no provider retry. Destination is unchanged. Recovery uses a direct route, dropping the original scenic waypoint itinerary; this is explicitly not a scenic re-optimization. Geometry, duration, identity and steps switch in one state update. End/unmount/session replacement invalidates late replies. Recovery failures retain a visible stop-safely message; budgets are never bypassed.
6. **Foreground tracking:** old code had a long-lived browser watch, no explicit foreground refresh, no timestamp rejection, and an unbounded cached camera request. A single lifecycle owner now renews the watch, requests a zero-cache fix and discards old-generation callbacks. Accept only newer epoch timestamps no older than five seconds. Both browser visibility and the native foreground event are handled. Refresh clears stale maneuver/progress output. At most one active browser watch; each foreground signal can issue one one-shot refresh, with obsolete replies ignored.
7. **Position/frame:** active mode no longer adds Kalman lag plus a separate 800ms marker animation. One accepted fix paints the marker and completed line using the same route projection, then publishes progress and the approaching step in the same JS turn. The mounted test asserts that each completed overlay endpoint equals the painted marker position. Planning-only animation remains separate. Poor accuracy and impossible jumps are rejected; progression matching constrains future-segment jumps.
8. **Arrival:** cap displayed progress at 99 until session arrival. Eligibility requires route confidence, accuracy <=25m, destination distance <=25m, remaining route <=30m and the final segment band. Existing observed-journey requirement and two consecutive arrival samples remain; loss of progress resets the sample streak. Near-destination travel on earlier/unreachable route segments is not arrival. Recovered routes complete navigation but do not award original-route discovery/scenic achievements.
9. **Arrow/heading-up:** every active mode uses a compact burnt-orange chevron with white outline, including held/uncertain states. No active circular fallback. Unknown heading is explicitly labelled “Direction unavailable — wait before setting off”; it is not asserted as a known bearing. The native heading bridge accepts accurate true-north device heading while active, before reliable GPS course; fresh moving GPS course takes priority. Retain last reliable bearing through poor confidence. Shortest-arc interpolation avoids north wrap spins. Device heading is phone orientation, so physical testing must align the phone with the vehicle; no sensor can establish the vehicle's stationary facing from arbitrary handset orientation.
10. **Camera/manual interaction:** request vector rendering locally (no map ID/config changes). Follow rotates the map to the presented heading; the symbol subtracts actual map heading once. Pointer/wheel map interaction suspends follow. Pan/pinch/rotation remain enabled. Vector support on the actual device is an explicit physical gate. Google documentation: https://developers.google.com/maps/documentation/javascript/map-rendering-type.
11. **Re-centre:** appears after manual interaction and restores latest accepted position, zoom 17 and heading-up. No stale camera snapshot. Built-in zoom/camera controls disabled.
12. **Speed limits:** existing source queries the first OSM highway with a maxspeed tag within 25m, without proving road identity, direction or freshness. The caller polled every 15 seconds and retained the previous value until the next result. No physical route log exists to quantify true availability; validated active-road coverage is not established. **Temporarily hidden for V1**; no speed-limit provider calls from navigation. Do not confuse unknown coverage with a measured zero-percent data-availability rate.
13. **Safe area:** existing ActiveNavigationDialog already wraps all headers, End and maneuver content in top/bottom/left/right safe-area padding, using 100dvh and no generic X. Retained that implementation; static/mounted guards remain. Current compiled version still needs physical Dynamic Island and maximum text-size verification.
14. **Discovery truth:** generation associates evidence to chosen route geometry within a 750m corridor. That establishes proximity, not driveway access, visibility, an inserted stop, or actually passing the place. Timeline data retains distance-to-route, but does not consistently carry an explicit visited-vs-nearby distinction into every surface. The planner discovery timing copy now says “Near the route”; no scenic geometry changed. Recovery removes original waypoint markers and disables original-route discovery cues/awards. Richer visited/nearby provenance remains a separate gap.
15. **Discovery narration / Sprint N2:** events are generated from geometry-associated evidence, assigned timeline/trigger/stale times, selected by estimated elapsed journey time, and scheduled through existing speech boundaries. Maneuver proximity <=700m, active navigation speech, uncertainty, mode and cadence suppress discovery speech; stale events are discarded. It is NOT a direct GPS-to-POI proximity trigger. Long maneuver suppression and cadence can prevent all events on busy roads. Sprint N2: carry explicit proximity/visit provenance and verify geographically truthful cue triggering, without redesigning providers.

## Verification and physical gate

16. Deterministic playback covers straight progress, left/right/consecutive step starts, roundabout exit wording, missed-turn/sustained-deviation detection, GPS jump, low accuracy, stale background data, fresh foreground return, destination approach, passing nearby on an earlier segment, and actual arrival. Marker/camera tests cover heading wrap, device-to-course priority, held direction, manual bearing and restoration. These are synthetic fixtures, not recorded road evidence.
17–20. Results are recorded in the verification completion entry below: focused navigation/location/arrival/provider tests, full neutral suite, frozen routing, TypeScript, ESLint, production web build, generic iOS Debug/Release and public-asset secret scan. The Apple token-storage/logging patch remains verified. Temporary logs reside under `/tmp/scenik-nav-correctness`; the web build uses synthetic server-secret canaries and disables provider spend.
21. Files changed by this sprint:
- `ios/App/App/AppDelegate.swift`
- `src/components/ScenicMap.tsx`
- `src/routes/_authenticated/plan.tsx`
- `src/routes/-traffic-display-only.test.tsx`
- `src/lib/navigation-position.ts`
- `src/lib/navigation-position.test.ts`
- `src/lib/journey-completion.ts`
- `src/lib/journey-completion.test.ts`
- `src/lib/navigation-guidance.ts` (new)
- `src/lib/navigation-guidance.test.ts` (new)
- `src/lib/navigation-geometry.ts` (new; existing projection code extracted, bounded progression and bearing added)
- `src/lib/navigation-location.ts` (new)
- `src/lib/navigation-location.test.ts` (new)
- `src/lib/navigation-playback.test.ts` (new)
- `src/lib/navigation-reroute.functions.ts` (new)
- `src/lib/navigation-reroute.server.test.ts` (new)
- `docs/navigation-correctness-sprint.md` (new)
- `docs/small-allowance-routing-defect.md` (new)
22. Provider budget impact: existing limits unchanged. Each eligible recovery consumes one existing route-generation reservation and one Routes request, including failed attempts after reservation; denied gates make zero provider calls. Recovery adds no Places/geocoding/scenic calls. Speed-limit calls removed. Navigation speech retains the existing provider architecture and preparation cache; shorter canonical wording/nearest-cue scheduling replaces the previous text. No live cost measurement or provider call was performed.

23. **Remaining physical matrix (all pending for this sprint):**

| Scenario | Required observation |
|---|---|
| Stationary start, handset aligned with vehicle | Obvious arrowhead, reliable facing before moving, confidence status truthful; no blue or orange dot |
| Pull away / straight / stop / resume / slow manoeuvre | Smooth course handoff, retained reliable direction, no spinning, accurate completed-line endpoint |
| Left / right / consecutive turns / roundabout | Every VOICE vs MAP vs REAL ROAD action agrees |
| Deliberate missed turn / reverse travel / sustained deviation | One recovery, visible state, new geometry/steps, no old speech, unchanged destination |
| GPS drift / temporary low accuracy / jump | No false completion or unnecessary recovery; uncertainty apparent |
| Background while moving / foreground | Fresh location requested; no duplicate watchers or unlabelled stale guidance |
| Manual rotate / pinch / pan / recenter | Follow suspends, relative arrow remains truthful; recenter restores heading-up/latest fix |
| Approaching / passing near / reaching destination | Below 100 until authoritative arrival; no premature completion |
| Dynamic Island / maximum Dynamic Type / End / reopen | Maneuver and End visible/usable; listeners clean up and new navigation starts |

Any spoken contradiction fails the release gate. Driving must be assessed by a passenger or controlled test observer. Do not interact with test controls while driving.

24. Remaining severity: **P0 release gate**—physical voice/map/road agreement and the original contradictory incident are not yet proven resolved on-device. **P1**—native stationary heading, vector camera rotation, foreground recovery, real-road rerouting and parallel-road arrival need physical verification. **P2 / N2**—nearby discovery provenance/geographic narration trigger; speed limits hidden until road-bound reliability is proven. No claim of physically verified safety.
25. **Production mutations: NONE.** No deployment, phone install, database writes/migrations, external configuration changes, staging, commit or push.
26. Verdict is recorded after final verification. Regardless of automated results, customer release remains blocked until the physical matrix passes.

## Frozen routing-quality follow-up

**SMALL-ALLOWANCE ROUTING DEFECT — +5/+10 ONLY** is recorded separately in `docs/small-allowance-routing-defect.md`. No small-allowance investigation or tuning was performed here. +15, +30, +60, +90 and all larger allowances remain frozen, as do scenic scoring/ranking, candidate generation and provider budgets.

## Verification completion

- Full neutral suite: **844 pass, 0 fail**, 91 files, 1,917 assertions; network disabled.
- Frozen routing: **285 pass, 0 fail**, nine files. No scenic quality algorithm/budget edits.
- Focused navigation, playback, lifecycle, speech, arrival, recovery-budget and mounted planner run: **68 pass, 0 fail**, 305 assertions across nine files.
- TypeScript: **PASS**. Repository ESLint: **PASS**, no reported warnings/errors in this run.
- Production web build: **PASS**, using synthetic server canaries and spend-disabled environment; no deployment.
- Generic iOS Debug: **PASS**. Generic iOS Release: **PASS**, code signing disabled; no installation.
- Apple native security patch check: **PASS**.
- Public build secret scan: **68 assets**, **0 server-canary occurrences**, **0 privileged credential patterns/service-role JWTs**. Pattern scanning is not a guarantee of absence of every possible secret; no real credential value was printed.
- `git diff --check`: **PASS**.

**NAVIGATION CORRECTNESS READY FOR PHYSICAL DRIVING RETEST**

This is readiness for the controlled acceptance matrix, not release approval or physical proof. The P0 physical voice/map/road agreement gate remains open. The hosted app and installed canonical wrapper were not updated in this task.
