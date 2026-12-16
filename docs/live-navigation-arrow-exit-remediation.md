# Live navigation arrow and exit controls — 12 September 2026

## 1–2. Why the arrow was absent and the blue dot remained

The installed canonical wrapper targets `https://www.goscenik.com`. Read-only inspection of its publicly served `index-CRxXIyNg.js` confirms that it contains the old blue current-location marker and **none** of the new arrow path (`M 0,-14`), direction-of-travel title, or last-known-direction strings. Uncommitted local web work is not included merely by rebuilding this hosted native wrapper. The earlier isolated arrow preview was not verification of the hosted active-route screen.

Both hosted and local navigation use `PlanPage → ActiveNavigationMap → ScenicMap → google.maps.Map/Marker`. `PlanPage` passes navigation mode and location tracking to the active instance. This is Google's JavaScript map with a custom Scenik-created blue Marker, not an enabled native Google my-location puck. There is no built-in location UI switch to disable, and no second native-map implementation was found on this path. The ordinary planner has its own map instance outside the fullscreen dialog.

The local arrow logic was already connected to the active path. This task additionally eliminates the initial blue icon during marker construction and makes active-mode props mandatory at the wrapper boundary. It does not pretend a missing physical heading can be replaced with route bearing.

## 3–4. Arrow correction and result

- `ActiveNavigationMap` now owns `navMode` and `showUserLocation`; callers cannot omit/override them through its typed interface.
- Both current-location marker creation paths in `ScenicMap` select orange neutral while navigating and blue only while planning, before the presenter can update the icon.
- The same existing presenter receives real GPS course, speed, accuracy and timestamp. Reliable moving fixes use the orange arrow; uncertain/stopped fixes use the conservative held/neutral fallback.
- No new marker, GPS watcher, permission bypass, provider call, or route-geometry heading was introduced. Existing accuracy circle preserved.
- Mounted real PlanPage/ActiveNavigationMap/ScenicMap test confirms orange presentation and an arrow at 90° from a synthetic moving GPS fix. Shortest-angle and map-bearing tests continue to pass. These are not physical driving results.

## 5–7. Header X and final exit behavior

The hosted X is the shared Radix `DialogPrimitive.Close` in `src/components/ui/dialog.tsx`. It has a real Radix close handler: the hosted dialog's `onOpenChange` calls the same terminal close transition used by End. There is no missing handler in the inspected source.

The hosted fullscreen dialog begins at viewport top zero, has no safe-area padding, and places its X at `top: 8px`. That is unsafe placement in the iPhone status-bar/notch region. It is a concrete layout defect consistent with the failed tap, but the original physical event interception was not directly traced; it must not be reported as conclusively proven solely from code.

Current navigation lifetime depends on `navOpen`: speech/progress effects and the navigation map are owned by that view. A dismiss-only X would require a separate supported background-navigation state. Rather than invent hidden navigation, this fix follows the brief's explicit fallback: **remove the redundant X from this navigation dialog only**.

`ActiveNavigationDialog` provides one labelled **End navigation** button in a safe-area-aware header, at least 44 × 44 CSS pixels, with immediate pressed feedback. It replaces the duplicate map End button. End calls the existing terminal transition, stops the active session, and returns to the retained route/planner context. Other dialogs keep their normal X. Escape/Radix dismissal follows the same existing terminal close path; there is no ongoing hidden route session.

Voice, discovery-dismiss and traffic controls receive explicit accessible labels and pressed feedback; voice/discovery buttons also have minimum 44-point targets. Their actions are unchanged.

## 8. State and cleanup

Mounted tests tap End after the journey has been replaced, verify the active map unmounts and its GPS watch is cleared, retain Journey B in the planner, and restart exactly one active navigation view. Existing stale-progress/unmount guards still reject old journey callbacks. Navigation speech lifecycle tests pass. Start/end lifecycle functions and route-progress calculations are byte-for-byte unchanged from the task baseline.

Physical force-quit/reopen, movement, roundabout, stop/resume, real reroute and map rotation were not completed. Source still initializes navigation closed; no active-session persistence or route deletion was introduced.

## 9–11. Physical results

The temporary local wrapper rendered the same `ActiveNavigationDialog` and `ActiveNavigationMap` components using the real Google Maps SDK and existing public browser key. It did not generate a route or access Supabase; it was explicitly a stationary component check, not a driving route or complete authenticated PlanPage test.

- Map: physical page reported `GOOGLE_MAP_AUTH_REJECTED`. The specific key/referrer/API/billing cause was not identified; no Google setting was changed. Therefore the physical marker, duplicate-dot absence and moving arrow remain **unverified**.
- X: removed in the local navigation component by design. No dismiss-only/background-navigation behavior added.
- End: user confirmed it returns from the fullscreen view.
- Reopen: user confirmed fullscreen reopens with the Google error, but the map placeholder/background is absent. The reopen action works; map rendering remains blocked and visually inconsistent after rejection.

## 12–15. Verification

- Focused navigation/location/cleanup selection: **52 passed**, 5 files, 229 assertions, including mounted PlanPage coverage.
- Full neutral suite: **824 passed**, 87 files, 1,826 assertions; test network disabled.
- Frozen routing: **285 passed**, 9 files.
- TypeScript: passed.
- ESLint: zero errors; six existing fast-refresh warnings.
- Production web build: passed with synthetic public settings and disabled spending flags.
- Generic iOS Debug and Release: both BUILD SUCCEEDED. The Apple security patch remains applied and verified.
- `git diff --check`: passed.
- Routing/provider diff scan: no route construction, scoring, selection, maneuver, rerouting, provider-budget or provider-call changes. Public hosted assets were fetched read-only to establish the version mismatch. Local map SDK authorization failed during the physical test.

The initial test attempt used the introductory “Begin journey” label when restarting; the actual retained planner uses “Start route”. The final mounted test uses the real restart action and passes.

## 16. Exact repository files changed

- `src/components/ActiveNavigationMap.tsx`
- `src/components/ScenicMap.tsx`
- `src/components/ui/dialog.tsx`
- `src/components/ActiveNavigationDialog.tsx` (new)
- `src/routes/_authenticated/plan.tsx`
- `src/routes/-traffic-display-only.test.tsx`
- `src/lib/live-navigation-presentation.test.ts` (new)
- `docs/live-navigation-arrow-exit-remediation.md` (new)

All prior unrelated changes preserved. Temporary test page/build/wrapper/evidence live under `/tmp/scenik-live-nav`; no public test route or development activation hook was added to application source.

## 17–19. Remaining issues and verdict

P0: none identified. P1 acceptance gate: actual live-map marker and road behavior remain physically unverified because Google rejected the local test authorization. Hosted production still serves the old web implementation because deployment is prohibited. P2: original X hit-test cause is not conclusively established; the unsafe/redundant control is removed locally and End is physically functional. Physical End/reopen actions confirmed; map rendering on reopen remains blocked by the authorization error.

**Production mutations: NONE.** No deployment, migration, auth/subscription/schema/configuration changes, staging, commit or push. Canonical Capacitor source remains `https://www.goscenik.com`.

Phone restored successfully to the Apple-security-patched canonical wrapper targeting `https://www.goscenik.com`. The temporary server was stopped. This wrapper continues to display hosted production web code, not these uncommitted local fixes.

**NOT READY** for the requested driving-retest sign-off until a permitted real-map test can confirm the new marker and the remaining physical checks.
