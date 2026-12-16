# Creating a new route

This sequence follows the current `/plan` implementation, from submitting a live journey request to optionally saving the result. Scenic exploration is condensed into a loop; autocomplete, navigation after creation, and onboarding previews are outside this flow.

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant UI as Planner UI (/plan)
    participant API as Scenik server functions
    participant Auth as Supabase Auth SDK
    participant DB as Supabase database
    participant Geo as Google Geocoding API
    participant Routes as Google Routes API
    participant Places as Google Places API

    User->>UI: Enter start, destination, optional stops, moods/themes, extra minutes
    User->>UI: Select Plan my drive / Take the fastest route
    UI->>UI: Require start and destination; normalize preferences
    UI->>UI: Clear previous result; assign request token and fingerprint; show loading
    UI->>API: POST planScenicRoute(input), authenticated Bearer token
    API->>Auth: Verify token with getClaims(token)
    Auth-->>API: Verified claims and user ID
    API->>API: Validate input schema; check provider-spend switch
    API->>DB: Read subscriptions for verified user ID
    DB-->>API: Subscription records
    API->>API: Require server-verified subscription entitlement
    API->>DB: consume_expensive_operation(route_generation, user ID)
    DB-->>API: Rate-limit decision
    API->>DB: reserve_route_generation(user ID, limit, exemption)
    DB-->>API: Atomic usage reservation result

    Note over API,DB: Access and cost-control failures stop before Google API calls.

    par Geocode starting point
        API->>Geo: Start address
        Geo-->>API: Formatted address and coordinates
    and Geocode destination
        API->>Geo: Destination address
        Geo-->>API: Formatted address and coordinates
    and Geocode optional required stops
        API->>Geo: Each stop address, when present
        Geo-->>API: Formatted addresses and coordinates
    end

    API->>Routes: computeRoutes(origin, destination, ordered stops, alternatives=false)
    Routes-->>API: Baseline polyline, steps, distance and duration
    opt No required stops
        API->>Routes: computeRoutes(origin, destination, alternatives=true)
        Routes-->>API: Alternative route candidates
    end
    API->>API: Deduplicate candidates and evaluate route shape

    alt Zero extra minutes and no mood/theme preferences
        API->>API: Use fastest-route generation path; skip Places searches
    else Zero extra minutes with mood/theme preferences
        API->>Places: Nearby searches along baseline, using preferred place types
        Places-->>API: Place IDs, coordinates, names, types and available ratings
        API->>API: Deduplicate evidence; personalize within zero extra-time allowance
    else Positive extra-time allowance
        loop Bounded scenic exploration, recovery and duration refinement
            API->>Places: Search corridor centres using preferences and fallback place types
            Places-->>API: Scenic place evidence
            API->>API: Rank evidence; construct waypoint plans preserving required-stop order
            API->>Routes: computeRoutes with proposed scenic waypoints and required stops
            Routes-->>API: Measured candidate geometry, distance and duration
            API->>API: Check duplicates, backtracking, coherence and duration; refine as needed
        end
    end

    API->>API: Associate evidence with routes; score and select eligible candidate
    API->>API: Build title, narrative, highlights, timeline and narration events
    API->>API: Optionally retain a better route requiring more time as an upgrade
    API-->>UI: Route result, directions, scores, timings, waypoints and optional upgrade
    UI->>UI: Publish only if request token and fingerprint are still current
    UI-->>User: Show journey introduction, map, summary and discoveries

    opt User chooses Save
        User->>UI: Save selected route
        UI->>API: POST saveRoute(route summary and waypoints), Bearer token
        API->>Auth: Verify token and derive user ID again
        Auth-->>API: Verified identity
        API->>API: Validate save input; enforce account-write abuse limits
        API->>DB: Read subscriptions for verified user ID
        DB-->>API: Subscription records
        API->>API: Require subscription entitlement
        API->>DB: INSERT routes with submitted fields and server-derived user_id
        DB-->>API: Saved route row
        API-->>UI: Saved route row
        UI->>UI: Prepend row to user-scoped query cache; invalidate saved-route query
        UI-->>User: Show Route saved; navigate to /routes
    end
```

## Data and failure behavior

- The planning input contains `start_address`, `end_address`, `stops` (up to eight), `mood`, `theme`, and `extra_minutes` (0–240). Identity comes from verified token claims.
- Live generation currently requires a subscription. The reservation still records usage before provider work; premium users are exempt from the legacy free-generation quota, but remain subject to rate limiting.
- Geocoding or baseline-route failure fails the request. Alternative-route, Places, and scenic-exploration failures can fall back to available candidates, including the baseline. The normal selected route respects the requested time allowance; an optional upgrade is returned separately for user acceptance.
- The response includes geometry and navigation steps, measured duration and distance, scenic scoring evidence, narrative content, and optional internal diagnostics. Titles and narrative are assembled by application code in this path; there is no LLM call in route generation.
- Generating a result does not insert a saved `routes` row. Save submits title, mood/theme, allowance, endpoint addresses and coordinates, waypoints, scenic score, narrative, and highlights. Its payload does not include the full directions or polyline.
- The client applies a 90-second planning timeout and ignores stale request publications. Subscription failures direct the user to pricing; authentication failures attempt session refresh and may direct the user to sign in. Other planning failures display an error, and save failures display a toast. A client timeout does not itself cancel server execution.

## Implementation references

- [Planner submission, result presentation, and saving](../src/routes/_authenticated/plan.tsx)
- [Planning and saving server functions](../src/lib/routes.functions.ts)
- [Authentication boundary](../src/integrations/supabase/auth-boundary.server.ts)
- [Generation access and operation ordering](../src/lib/route-generation-orchestration.server.ts)
- [Rate limiting](../src/lib/expensive-operation-rate-limit.server.ts) and [usage reservation](../src/lib/route-generation-metering.server.ts)
- [Google Maps provider requests](../src/lib/google-maps.server.ts)
- [Journey modes and request ownership](../src/lib/journey-mode.ts)
- [Candidate scoring and duration refinement](../src/lib/route-duration-refinement.ts)
- [Saved-route query cache](../src/lib/saved-routes-query.ts)
