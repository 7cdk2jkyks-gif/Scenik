import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("native audition is compiled only in an explicitly enabled Debug build", () => {
  for (const file of ["AppleVoiceAuditionModel", "AppleVoiceAuditionViewController"]) {
    const source = readFileSync(`ios/App/App/${file}.swift`, "utf8");
    assert.ok(source.startsWith("#if DEBUG && SCENIK_VOICE_AUDITION\n"));
    assert.ok(source.trimEnd().endsWith("#endif"));
  }
  const delegate = readFileSync("ios/App/App/AppDelegate.swift", "utf8");
  assert.match(
    delegate,
    /#if DEBUG && SCENIK_VOICE_AUDITION\s*[\s\S]*?@objc func openAppleVoiceAuditionForDeveloper\(\)/,
  );
  const launch = delegate.split("didFinishLaunchingWithOptions")[1].split("#if DEBUG")[0];
  assert.doesNotMatch(launch, /AppleVoiceAudition|rootViewController\s*=|makeKeyAndVisible/);
  assert.equal((delegate.match(/openAppleVoiceAuditionForDeveloper/g) ?? []).length, 1);
  assert.doesNotMatch(delegate, /#if !SCENIK_VOICE_AUDITION/);
  const project = readFileSync("ios/App/App.xcodeproj/project.pbxproj", "utf8");
  assert.doesNotMatch(project, /SWIFT_ACTIVE_COMPILATION_CONDITIONS[^;]*SCENIK_VOICE_AUDITION/);
});

test("legacy plist retains normal startup and the tool has no web entry or automatic playback", () => {
  const plist = readFileSync("ios/App/App/VoiceAudition-Info.plist", "utf8");
  assert.match(plist, /<key>UIMainStoryboardFile<\/key>\s*<string>Main<\/string>/);
  const project = readFileSync("ios/App/App.xcodeproj/project.pbxproj", "utf8");
  assert.doesNotMatch(project, /SCENIK_APP_INFO_PLIST/);
  assert.match(project, /INFOPLIST_FILE = App\/Info.plist/);
  const screen = readFileSync("ios/App/App/AppleVoiceAuditionViewController.swift", "utf8");
  assert.doesNotMatch(screen, /URLSession|WKWebView\(|RevenueCat|ElevenLabs|Supabase|https:\/\//);
  assert.doesNotMatch(screen, /ProcessInfo|--audition-all/);
  assert.match(screen, /dismiss\(animated: true\)/);
  assert.match(screen, /AVSpeechSynthesisVoice\.speechVoices\(\)/);
  assert.match(screen, /active === utterance/);
  assert.match(screen, /willResignActiveNotification/);
});

test("canonical native source remains hosted Scenik", () => {
  const config = JSON.parse(readFileSync("ios/App/App/capacitor.config.json", "utf8"));
  assert.equal(config.server.url, "https://www.goscenik.com");
  assert.match(readFileSync("capacitor.config.ts", "utf8"), /url: "https:\/\/www.goscenik.com"/);
});
