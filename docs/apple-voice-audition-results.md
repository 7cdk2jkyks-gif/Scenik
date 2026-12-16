# Apple voice audition — physical device results

Device: **King Joe’s Iphone**, iPhone 17, iOS 26.6.1. Inventory and playback results were retrieved from the installed native development app, not a simulator or a catalogue. Evidence timestamp: **2026-09-09T20:11:52Z**.

**APPLE VOICE AUDITION READY — USER SELECTION REQUIRED** describes the installed development utility. It is not a production release sign-off. Higher-quality voice evaluation and Bluetooth testing remain outstanding; repository-wide lint/formatting also have existing failures.

## Actual British inventory

- Premium: **0 exposed to the app**.
- Enhanced: **0 exposed to the app**.
- Default: **9**, all `en-GB`, all resolvable when enumerated.
- No additional locale was labelled British without explicit `en-GB` metadata. Other English locales are included in the raw export only for safe fallback.

| Voice   | Identifier                                   | Apple gender | Apple quality | Turn sample result | Scenic sample result | Notes                                  |
| ------- | -------------------------------------------- | ------------ | ------------- | ------------------ | -------------------- | -------------------------------------- |
| Daniel  | `com.apple.voice.super-compact.en-GB.Daniel` | Male         | Default       | Native completed   | Native completed     | Available; listening judgement pending |
| Eddy    | `com.apple.eloquence.en-GB.Eddy`             | Unspecified  | Default       | Native completed   | Native completed     | Available; listening judgement pending |
| Flo     | `com.apple.eloquence.en-GB.Flo`              | Unspecified  | Default       | Native completed   | Native completed     | Available; listening judgement pending |
| Grandma | `com.apple.eloquence.en-GB.Grandma`          | Unspecified  | Default       | Native completed   | Native completed     | Available; listening judgement pending |
| Grandpa | `com.apple.eloquence.en-GB.Grandpa`          | Unspecified  | Default       | Native completed   | Native completed     | Available; listening judgement pending |
| Reed    | `com.apple.eloquence.en-GB.Reed`             | Unspecified  | Default       | Native completed   | Native completed     | Available; listening judgement pending |
| Rocko   | `com.apple.eloquence.en-GB.Rocko`            | Unspecified  | Default       | Native completed   | Native completed     | Available; listening judgement pending |
| Sandy   | `com.apple.eloquence.en-GB.Sandy`            | Unspecified  | Default       | Native completed   | Native completed     | Available; listening judgement pending |
| Shelley | `com.apple.eloquence.en-GB.Shelley`          | Unspecified  | Default       | Native completed   | Native completed     | Available; listening judgement pending |

The final unattended pass recorded **18/18** native sample completions at rate **0.5**, pitch **1.0**, output **Speaker**. The user explicitly confirmed: “Yes, I can hear them.” This confirms audible device playback during the session; no automatic sound-quality judgement or winner was assigned. Bluetooth output has not been physically tested.

## Download status and shortlist

No Enhanced or Premium voice is currently exposed by `speechVoices()` on this phone. The API cannot provide an exact list of missing downloadable voices, and no voices were downloaded or external configuration changed. Use the phone's Accessibility speech voice settings to inspect available English (UK) downloads, then Refresh installed voices in the tool. A Siri/Accessibility voice being offered by Settings does not guarantee it will be exposed to this app; refresh is the verification step.

Evidence-based male comparison shortlist: **Daniel (Default)** as the available baseline, not a winner. Evidence-based female shortlist: **none yet**; Apple reports unspecified gender for all eight other installed British voices. Their names are not used to infer gender. A shortlist of Enhanced/Premium male and female candidates requires downloading and enumerating those voices first, followed by listening. The utility supports every exposed British voice without hard-coded voice names.

## Screen and fallback result

Installed and launched **Scenik Voice DEV**, using the existing development app identity. It opens directly into the native audition screen. Manual play/tuning and the automated pass produced device evidence. The ordinary hosted app was not loaded. No permanent `voice_1` or `voice_2` mapping was saved.

Temporary per-slot preferences implement chosen Premium → chosen Enhanced → other British Premium → other British Enhanced → British Default → available English fallback. Synthetic native tests prove all tiers, missing preferred voices, malformed identifiers and empty inventories. Device fallback buttons use the same helper and re-resolve availability before speaking. Preferred high-quality fallback cannot be exercised with real assets until those assets are exposed on this device.

## Verification

| Check                                             | Result                                                                                                                                             |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Native model/quality/filter/fallback/sample tests | **26 checks passed**                                                                                                                               |
| Development boundary/no-hosted-app tests          | **2 passed**                                                                                                                                       |
| Full neutral harness, network disabled            | **770 passed, 0 failed, 77 files**                                                                                                                 |
| Frozen routing subset                             | **285 passed, 0 failed, 9 files**                                                                                                                  |
| Native iOS Debug build for physical iPhone        | **Passed**, installed and launched                                                                                                                 |
| Production web build                              | **Passed**; no audition strings/entry in public output                                                                                             |
| Release exclusion                                 | Native sources compile without audition symbols when flags are absent                                                                              |
| Changed TypeScript ESLint                         | **Passed**                                                                                                                                         |
| Changed Markdown/TypeScript/JSON Prettier         | **Passed**                                                                                                                                         |
| Full `npm run lint`                               | Failed: existing generated Xcode/dependency files and unrelated source issues; initial run also caught formatting in the new test, since corrected |
| Diagnostic lint excluding `ios/DerivedData`       | **47 errors, 6 warnings**, all in files untouched by this task                                                                                     |
| Full Prettier check                               | **15 pre-existing files** need formatting; none belong to this task                                                                                |
| `git diff --check`                                | **Passed**                                                                                                                                         |

The frozen routing subset is listed in `apple-voice-audition.md`. Verification logs are under `/tmp/scenik-apple-*`. No migrations, Production Supabase operations, deployment, staging, commits, pushes, purchases, restores or external configuration changes were performed. The only installation was the requested local development app on the paired phone.

## Exact files changed in this task

- `ios/App/App.xcodeproj/project.pbxproj` — registers the two native files and optional app-scoped debug settings.
- `ios/App/App/AppDelegate.swift` — adds the compile-gated, native-only root controller; preserves pre-existing edits.
- `ios/App/App/AppleVoiceAuditionModel.swift` — quality mapping, voice model, fallback ranking, stable temporary slots, exact samples.
- `ios/App/App/AppleVoiceAuditionViewController.swift` — native UI, enumeration, playback lifecycle, tuning and local export.
- `ios/App/App/VoiceAudition-Info.plist` — dedicated launch configuration without the hosted storyboard or URL schemes.
- `ios/VoiceAuditionTests/main.swift` — focused native tests.
- `src/lib/apple-voice-audition-boundary.test.ts` — development/production boundary tests.
- `.env.local` (ignored local file) — `SCENIK_ELEVENLABS_SPEND_DISABLED=true`.
- `docs/apple-voice-audition.md` — usage, build, architecture and verification instructions.
- `docs/apple-voice-audition-results.md` — this report.
- `docs/apple-voice-audition-device-results.json` — actual device evidence, including other English fallback voices.

Existing unrelated working-tree changes were preserved. No final voice selection was made.
