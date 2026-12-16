# Next physical iPhone review

This UI batch is local only; it has not been deployed.

- Verify question layouts, including all eight Mood/Theme options and Discover with food subtype, at default and maximum text sizes. Continue has a separate safe-area footer; question content can scroll when necessary.
- Physical horizontal movement remains unproven. Local layout widths do not establish what WKWebView does during a real finger gesture. Enable `?scenikOverflow=1` or set `sessionStorage['scenik:overflow-diagnostics']='1'` and reload. Inspect `window.__scenikOverflow.latest` and `.samples` during/after movement. Reports include document/client widths, visual viewport offset/scale, root/body scroll positions, box position/transform and map/slider classification. Native bounce settings are explicitly unknown to JavaScript. No content, form values or credentials are collected; nothing is uploaded.
- Verify internal action long presses no longer show website previews, while inputs, legal prose and external links retain appropriate behavior.
- Voice descriptions are neutral slot identities. The provider resolves `ELEVENLABS_VOICE_1_ID` and `ELEVENLABS_VOICE_2_ID`; no verified descriptive metadata is available in the application configuration. No accent, gender or style is inferred. Provider configuration and Full Guide authority are unchanged.
- External provider links retain Capacitor's existing system-browser handoff, which supplies system navigation rather than app-drawn browser chrome.

## Future product cleanup only

Settings still contains Rewards and “Badges you've earned by exploring, saving, and sharing routes.” Leave it unchanged until the separate decision about Your Scenik history, Scenic Miles and sponsor-funded rewards. This batch adds no gamification.
