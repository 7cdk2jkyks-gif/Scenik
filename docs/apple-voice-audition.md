# Apple voice audition — local development utility

Normal launch always starts the Capacitor Scenik application, including opt-in development builds. The canonical web source is `https://www.goscenik.com`. The audition screen itself uses native Apple speech and local results only; it does not make provider requests.

## Development boundary and explicit access

Both native audition files and the debugger entry require `DEBUG && SCENIK_VOICE_AUDITION`. Ordinary Debug and Release builds exclude them. The project always uses `App/Info.plist` and its Main storyboard. The legacy audition plist also retains Main; the old `SCENIK_APP_INFO_PLIST` setting is no longer used.

Build with existing local signing and cached packages:

```sh
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Debug \
  -destination 'generic/platform=iOS' \
  -derivedDataPath /tmp/scenik-launch-debug \
  -clonedSourcePackagesDirPath /path/to/existing/SourcePackages \
  -disableAutomaticPackageResolution \
  SCENIK_APP_SWIFT_FLAGS=SCENIK_VOICE_AUDITION build
```

Launch normally. In Xcode, attach the debugger, pause on the main thread while the app is foregrounded, and explicitly invoke:

```text
expr -l objc -- [(id)[UIApplication sharedApplication].delegate openAppleVoiceAuditionForDeveloper]
continue
```

This method presents a native modal over the existing Capacitor controller. Tap **Done** to stop playback and dismiss it. There is no lifecycle call to this method, no launch argument, URL, query parameter, localStorage setting, remote flag, customer setting, or JavaScript bridge. `--audition-all` no longer starts playback; use the native **Audition all** button after explicit entry. Release excludes the method and tool even if the optional application flag is supplied.

The historical physical results document describes the previous installed binary; it is not the current launch architecture. See `native-launch-routing-retest.md` for this correction and device verification status.

## Audition controls

- Native `AVSpeechSynthesisVoice.speechVoices()` inventory, with native quality and gender. No quality inference from identifiers or names.
- Primary filter: `en-GB`, including explicitly British regional variants. Other English locales are retained only for emergency fallback and exported separately; they are not labelled British.
- Premium first, Enhanced next, Default last. Each voice has both exact supplied sample texts.
- Rate starts at Apple's default (`0.5` on the tested device), with bounds 90–110% of that default. Pitch starts at `1.0`, bounded to `0.9–1.1`.
- Reset natural settings, individual Play controls, persistent navigation-bar Stop, and Audition all.
- Direct audition re-resolves the requested identifier and never substitutes a different voice silently.
- One synthesizer/utterance at a time. Stop cancels speech and pending autoplay. Identity checks reject stale callbacks. Interruptions, backgrounding and output-device disconnection stop playback; a timeout reports incomplete playback.
- `.playback` / `.spokenAudio` audio session follows the current speaker, Bluetooth or AirPlay route. It does not record audio. The physical run verifies speaker output only; Bluetooth compatibility still needs hardware testing.
- Listening notes are written to a local JSON report. No subjective score or final winner is generated. Temporary slot preferences stay in memory and reset on relaunch.

## Temporary fallback architecture

Public slots remain `voice_1` and `voice_2`; neither is permanently mapped to an Apple identifier. Each can temporarily hold a preferred Premium and preferred Enhanced identifier.

Selection ranks usable English voices in this order:

1. Chosen British Premium.
2. Chosen British Enhanced.
3. Another British Premium.
4. Another British Enhanced.
5. British Default.
6. Another available English voice.

Malformed, unavailable and non-English candidates are excluded. Wrong-quality or non-British preferred identifiers do not jump the queue. Selection resolves the candidate on the device again, so a removed asset is skipped. An empty inventory remains safely silent. The two **Test voice_N fallback** buttons play both samples using this selection.

## Device inventory and downloads

The device evidence is in `apple-voice-audition-results.md` and `apple-voice-audition-device-results.json`. Apple exposes available voices to the app, not a complete catalogue of missing downloads. A resolvable identifier is reported as available; actual native completion is recorded separately. A complete list of uninstalled voices cannot be truthfully reconstructed from this API.

For more voices, inspect the phone's Accessibility speech voice settings, download an offered Enhanced/Premium English (UK) voice yourself, then return and tap **Refresh installed voices**. This utility never initiates downloads. [Apple's voice quality documentation](https://developer.apple.com/documentation/avfaudio/avspeechsynthesisvoicequality) explains the downloaded quality tiers.

## Local evidence

`Documents/apple-voice-audition.json` is updated after inventory and playback events. It records the voice identifier, native quality/gender/locale, availability, each sample's latest result, actual utterance rate/pitch, output type, and listening note. A completed callback proves native completion, not voice preference or perceived sound quality. The user separately confirmed audible speaker playback.

The report's Export button opens the standard share sheet; nothing is sent automatically. For local collection:

```sh
xcrun devicectl device copy from --device YOUR_DEVICE_ID \
  --domain-type appDataContainer --domain-identifier com.GoScenik \
  --source Documents/apple-voice-audition.json \
  --destination /tmp/apple-voice-audition.json
```

## Focused tests

```sh
xcrun swiftc -D DEBUG -D SCENIK_VOICE_AUDITION \
  -module-cache-path /tmp/scenik-apple-swift-cache \
  ios/App/App/AppleVoiceAuditionModel.swift ios/VoiceAuditionTests/main.swift \
  -o /tmp/scenik-apple-voice-tests
/tmp/scenik-apple-voice-tests
```

This runs 26 checks against native quality constants and synthetic inventories, including exact fallback priority, missing preferences, malformed identifiers, British filtering and unassigned stable slots. It does not depend on the developer Mac's installed voice inventory. `src/lib/apple-voice-audition-boundary.test.ts` adds launch, canonical-source and development-boundary checks. Release exclusion was also checked by compiling the source files without Debug/audition flags and verifying the absence of audition symbols.

The full neutral harness runs outside this repository's Bun configuration, links the current source tree, changes the working directory back for source assertions, blocks `fetch`, and supplies `SCENIK_ELEVENLABS_SPEND_DISABLED=true`. It runs all 77 test files without provider calls. The frozen routing subset comprises scenic-score, scenic-score.v2, route-selection, route-coherence, route-duration-refinement, route-evidence-association, route-generation-diagnostics, corridor-exploration and scenic-waypoint tests.
