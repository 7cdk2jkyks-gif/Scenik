# Scenik onboarding → subscription redesign

Implemented locally on 22 September 2026. Production and the installed canonical iPhone app remain unchanged.

[Open the nine iPhone-sized previews](/Users/joelewis/.codex/visualizations/2026/09/18/01a0b567-0953-74e0-a2e4-9599642c289e/scenik-onboarding-review/index.html).

1. **Extra time:** shorter question, removed decorative curve, equal unselected cards, explicit selection required. +10/+20/+30/+45/+60 retained. Continue stays at the safe bottom of the question scroller. Existing preference schema/default and real-planner projection remain intact; an optional draft-progress field records whether the user actually chose extra time, including deliberate deselection.
2. **Loading:** selected moods, themes, priorities and extra time resolve progressively, accompanied by a landscape/route drawing and “Shaping your Scenik…”. No spinner; reduced motion shows the content without animation.
3. **A/B/C illustration:** dotted grey A→C versus burnt-orange A→B→C. B has a theme-specific landscape symbol and a clearly labeled reason to detour. The Scenik leader connects to the orange path. Accessible text explains the comparison.
4. **Root cause:** `OnboardingExperience` rendered a literal “Woodland & Heritage Escape” title, summary, score, duration and discovery list. Preferences changed the preceding summary but never the result.
5. **Personalization:** a pure deterministic function now produces title, summary, character, discovery examples, visual context and detour label from the selected profile. Five core landscape templates plus compatible legacy-theme mappings; moods and priorities alter the output. No routing, Places, AI or paid provider requests. Fabricated scores and measured journey times were removed. “Illustrative journey” and the explicit not-a-generated-route disclosure remain visible.
6. **Contrasting examples:**

   | Profile                                                           | Title                            | Character / illustrative discoveries                                 | Allowance    |
   | ----------------------------------------------------------------- | -------------------------------- | -------------------------------------------------------------------- | ------------ |
   | A: Peaceful, Coastal, Beautiful scenery, Peace and quiet          | Peaceful · Coastal Horizons      | Peaceful; sea views, sheltered coves, coastal villages               | Up to 30 min |
   | B: Adventurous, Forest, Great driving roads, Something unexpected | Adventurous · Woodland Ways      | Adventurous; woodland clearings, tree-lined roads, forest viewpoints | Up to 60 min |
   | C: Curious, Historic, Places worth discovering                    | Curious · Stories Along the Road | Curious; village squares, local heritage, old stone lanes            | Up to 20 min |

   Summaries mention the selected mood, landscape and driving priorities. Identical inputs reproduce identical output. Multi-selected moods/themes/priorities remain in the reveal; unselected alternatives are absent.

7. **Ready reveal:** composed illustrated preference summary, “Built around the roads you actually want to drive”, “Now let’s put it on the road”, and “Unlock my Scenik”. Removed the generic success checkmark.
8. **Drive Differently:** the single value page groups supported benefits around making more of every drive, choosing extra time/multi-stop planning, discoveries/Scenic Narration, and keeping saved journeys. Public community browsing is not misrepresented as a subscription-exclusive benefit.
9. **Choose plan:** compact monthly/annual cards with native radio semantics, localized StoreKit metadata on native, unchanged web prices, selected-plan renewal/purchase copy, cancellation, restore and legal links. Savings use matching-currency numerical store prices; £4.99/£49.99 gives a conservative 16% comparison. Unknown prices/eligibility never invent an offer. Existing native purchase gating is retained.
10. **Repetition:** the normal forward flow goes from questions → personalization → illustrated explanation/result → existing narration sample/auth handoff → ready → value page → pricing. Removed the redundant intermediate profile/summary screens from that forward transition and removed the sales feature inventory from pricing. Older screen names remain compatible with saved progress.
11. **Default layout:** all nine reviewed screens fit 402×874 with simulated 62px top and 34px bottom safe areas. At 375×812, extra-time options and Continue fit without scrolling; plan choice/purchase CTA fit; the ready CTA finishes at y=772 within the y=778 safe boundary. Smaller screens may scroll the supporting legal/value content. Optional analytics consent stays out of onboarding/purchase, matching the existing welcome treatment; consent logic is unchanged.
12. **Accessibility:** 200% root-text stress checks show no horizontal overflow; enlarged content scrolls. Actual scrolling reaches +60 and Continue without overlap. Native Dynamic Type tests pass, keyboard-operable radio inputs retain a visible focus treatment, diagram has an accessible explanation, and reduced-motion computed animations are `none`. Browser simulation is not physical VoiceOver/Dynamic Type certification.
13. **Planner handoff:** regression passes; existing mood/theme/requested-extra-time projection and user-edit precedence are unchanged.
14. **Subscription authority:** purchase, restore, cancellation/resume and portal handlers are byte-for-byte unchanged from the task-start snapshot. Product IDs, prices, entitlement, trial eligibility, webhook authority and sandbox rejection code are unchanged. RevenueCat regression passes.
15. **Focused tests:** 146 pass, 0 fail across 18 files, including onboarding, contrasting profiles, plan presentation, auth, RevenueCat, planner and Dynamic Type.
16. **Full neutral suite:** 904 pass, 0 fail across 97 files, 2,245 assertions; external fetch blocked.
17. **Frozen routing:** 285 pass, 0 fail across nine files. Task-start hash comparison confirms routing, scoring, provider budgets, auth implementation, entitlement implementation, migrations and native source unchanged.
18. **Build/type/lint:** production web build PASS with original repository build configuration; TypeScript PASS; ESLint 0 errors / six pre-existing Fast Refresh warnings; iOS Debug and Release PASS with signing disabled, no install; `git diff --check` PASS. Final public build canaries do not leak. Actual-value/pattern scan covers 382 public/iOS/config files: zero secret, privileged-variable-name or old-project matches. No source maps in scanned release artifacts.
19. **Exact repository files changed this sprint:**

- `src/components/onboarding/JourneySketch.tsx`
- `src/components/onboarding/OnboardingExperience.tsx`
- `src/components/onboarding/OnboardingReview.tsx` (new, development review only)
- `src/components/onboarding/PersonalizedJourney.tsx` (new)
- `src/components/subscription/PlanChoices.tsx` (new)
- `src/lib/dynamic-type.test.ts`
- `src/lib/illustrative-journey.test.tsx` (new)
- `src/lib/illustrative-journey.ts` (new)
- `src/lib/onboarding-domain.ts`
- `src/lib/onboarding-personalisation-audit.test.ts`
- `src/lib/onboarding-review-profiles.ts` (new, synthetic fixtures)
- `src/lib/subscription-presentation.ts` (new)
- `src/lib/revenuecat-client-gate.test.ts`
- `src/routes/-onboarding-preview.test.ts`
- `src/routes/onboarding-preview.tsx`
- `src/routes/pricing.tsx`
- `src/styles.css`
- `docs/onboarding-subscription-redesign.md`

All pre-existing dirty-worktree changes were preserved. Screenshot/gallery artifacts are outside the repository at the link above; logs and isolated build workspaces are under `/tmp/scenik-ux`.

20. **Remaining P0/P1/P2:** no new P0/P1 found within this sprint. Physical owner review is still required; previews are browser captures, not actual phone screenshots. No screenshot images were attached with the request, so comparison used the written physical findings. Known +5/+10 behavior remains out of scope. P2: the existing development setup serves an unencoded TanStack virtual client-entry URL as 404; the isolated preview workspace used a temporary URL-rewrite adapter only. Repository Vite configuration and the production build were not changed. Six existing lint warnings remain.
21. **Production mutations:** NONE. No Supabase/RevenueCat/Vercel configuration changes, migrations or provider operations.
22. **Deployment performed:** NO. No app installation, staging, commit or push. No authentication, OTP, webhook event, purchase or restore.
23. **Final verdict:** SCENIK ONBOARDING + SUBSCRIPTION EXPERIENCE READY FOR PHYSICAL REVIEW.

## Review instructions

The gallery contains the extra-time screen, loading sequence, A/B/C explanation, three contrasting results, ready reveal, value page and plan-choice preview. The purchase preview deliberately uses synthetic store metadata and disabled transaction controls. The production screen still uses the real store offering and existing authorization handlers.

The development-only route `/onboarding-preview?review=true` provides the same onboarding presentation components with synthetic A/B/C profiles. Its screen selector is excluded from screenshots, the review chunk is absent from the production bundle, and the route redirects away in production. The installed canonical wrapper still loads the existing hosted version until a separately authorized deployment; the successful native builds here are compile checks only.

## Free planner addendum

The later paywall-timing correction is implemented and verified in [free-planner-paywall-correction.md](./free-planner-paywall-correction.md). It supersedes the earlier planner-entry redirect: free authenticated users now configure locally, and the server gates the final live-generation action.
