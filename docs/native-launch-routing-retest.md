# Native launch routing correction — 10 September 2026

Verdict: physical Welcome checks pending. No deployment, migrations, Production Supabase operations, purchases, restores, external configuration changes, staging, commits or pushes were performed.

## Cause and correction

The previous dedicated audition Debug binary used the normal `com.GoScenik` identity. Under `DEBUG && SCENIK_VOICE_AUDITION`, `didFinishLaunchingWithOptions` constructed a new UIWindow and UINavigationController rooted at AppleVoiceAuditionViewController, made it visible, and returned before normal setup. Its alternate plist omitted Main. Thus tapping Scenik reopened the intentionally installed audition binary; this was native root replacement, not web routing.

Removed that automatic launch branch. All builds now retain Main/Capacitor startup and the existing Dynamic Type and speech bridges. The project pins `App/Info.plist`; the obsolete custom plist override is removed. The retained legacy plist also specifies Main so it no longer represents an audition-root configuration. URL/auth delegate forwarding is unchanged.

## Explicit development tool access

Both tool source files and `AppDelegate.openAppleVoiceAuditionForDeveloper()` require `DEBUG && SCENIK_VOICE_AUDITION`. Ordinary Debug excludes them. Opt-in Debug still launches Scenik normally. An attached debugger must explicitly invoke the native method on the main thread while the application is active; no lifecycle code calls it. It presents a modal over Capacitor. Done stops audio and dismisses it. The old `--audition-all` automatic playback trigger is removed.

No public URL, query parameter, localStorage, remote flag, customer Settings, release gesture or hosted-JavaScript bridge exposes the utility. See [developer instructions](apple-voice-audition.md).

## Release proof

Generic Release build passed with `SCENIK_APP_SWIFT_FLAGS=SCENIK_VOICE_AUDITION` deliberately supplied. Release application compilation has no DEBUG condition, so the tool and entry are excluded even with that optional flag. `nm` finds no audition symbols; the entry selector, tool title and model type are absent from the executable. A raw byte scan finds only Swift source-filename/debug-map metadata for the conditionally empty compilation units, not executable audition implementation. Conversely, the opt-in Debug binary contains the native entry symbols.

Release bundled plist: Scenik / Main. Release bundled server URL: `https://www.goscenik.com`. Scanned 52 generated `.output/public` files and two native public files: no audition hook/title/launch argument. No customer web files were changed in this correction.

## Physical results

Device: King Joe’s Iphone, paired iPhone 17, development identity `com.GoScenik`.

- Canonical corrected Debug wrapper installed and launched successfully after one transient connection reset. User confirmed **normal** Scenik hosted UI. Automatic audition launch is cleared.
- Canonical bundle verified as `https://www.goscenik.com`, Main storyboard. This hosted version does not contain the uncommitted Welcome work.
- Temporary LAN wrapper built, installed and launched successfully, bundled URL `http://192.168.1.213:4317`. Uses current working-tree Vite server, placeholder Supabase credentials/loopback backend URL, and disabled provider/ElevenLabs spending. No account or subscription actions requested.
- Physical Welcome → Make Scenik yours → first preference question → force-quit/relaunch: awaiting user observations. Browser verification independently passed all these transitions and reload restoration to question 1; that is not a substitute for physical evidence.
- Canonical repository config was restored in a `finally` block immediately after the temporary build; `capacitor.config.ts` was never changed. Both saved canonical and temporary binaries have separately verified server URLs.
- Final installed target: temporary LAN pending physical test and canonical reinstall.

## Verification

| Check                                                                                                       | Result                         |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------ |
| Focused Welcome/onboarding/Dynamic Type/native speech/dev boundary/auth/subscription/native storage/runtime | 141 passed, 0 failed, 15 files |
| Native Apple voice model                                                                                    | 26 checks passed               |
| Full neutral suite, fetch blocked                                                                           | 781 passed, 0 failed, 78 files |
| Frozen routing                                                                                              | 285 passed, 0 failed, 9 files  |
| Production web build                                                                                        | Passed                         |
| Generic iOS opt-in Debug build, existing development signing                                                | Passed                         |
| Temporary local iOS Debug build                                                                             | Passed                         |
| Generic iOS Release build, signing disabled                                                                 | Passed                         |
| Changed TypeScript lint                                                                                     | Passed                         |
| git diff --check                                                                                            | Passed                         |

An initial neutral invocation additionally set the global provider-spend kill switch, which caused ten mock-orchestration tests to short-circuit before their expected mocked calls. Reran the established neutral harness with fetch blocked and ElevenLabs spending disabled: all 781 pass. No product code was changed to accommodate the test environment.

Browser check: local home hydrated to Welcome with no browser errors; Continue led to Make Scenik yours; Shape my Scenik led to “What makes a drive worth taking?”, 1/7; reload resumed 1/7. Browser closed afterward. Physical results must be reported separately above.

Logs and built artifacts: `/tmp/scenik-launch-*`. Prior worktree modifications were preserved.

## Exact files changed in this correction

1. `ios/App/App/AppDelegate.swift` — remove root replacement and add explicit guarded debugger entry; restore normal active lifecycle in opt-in builds.
2. `ios/App/App/AppleVoiceAuditionViewController.swift` — Done/dismiss and remove launch-argument autoplay.
3. `ios/App/App/VoiceAudition-Info.plist` — retain Main and normal name in legacy plist.
4. `ios/App/App.xcodeproj/project.pbxproj` — pin canonical application plist in Debug/Release.
5. `src/lib/apple-voice-audition-boundary.test.ts` — replace obsolete audition-root expectations with launch and canonical-source protections.
6. `docs/apple-voice-audition.md` — current development access/build instructions.
7. `docs/native-launch-routing-retest.md` — this report.

Xcode also updated its ignored per-user `project.xcworkspace/xcuserdata/joelewis.xcuserdatad/UserInterfaceState.xcuserstate`; this is local UI metadata, not an intentional source change. Native model, web welcome, auth/security, storage, subscription, payment, route algorithms and provider architecture are unchanged from task start. Temporary native JSON configuration was restored byte-for-byte.

## Remaining severity

- P0: none identified in the source correction.
- P1: physical Welcome sequence and force-quit confirmation still required before the requested final verdict.
- P2: explicit debugger entry is compiled/guarded but has not been manually exercised in this corrected binary. Historical voice inventory/playback results remain available; no voice-provider behavior was changed.
