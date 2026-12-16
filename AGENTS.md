# Scenik repository instructions

## Scope and evidence

- Read [docs/REGRESSION_CHECKLIST.md](docs/REGRESSION_CHECKLIST.md) before changing product behavior. Select only the affected sections and their direct dependencies; do not turn a focused task into a broad audit.
- Diagnose before fixing. Distinguish observed device/server evidence, reproducible code defects, and hypotheses. A plausible code defect is not proof that it caused the reported physical symptom.
- Preserve existing uncommitted work. Do not reset, reformat, stage, or include unrelated changes.
- Keep Codex usage minimal: batch targeted reads, reuse evidence, and run the smallest meaningful checks. No full suite, repeated passing checks, agents, or broad searches unless the task requires them.
- Do not make provider calls, mutate remote data/configuration, replay webhooks, run migrations, build, install, or deploy unless the current task authorizes those actions. Use local fixtures and provider mocks by default. Never print secrets or raw sensitive account/location logs.

## Required change-impact check

Before editing, identify the trigger, expected behavior, affected authority/state/layout boundaries, and neighboring behavior that must remain unchanged. For access changes, trace authenticated identity → server decision → client gate. For iOS layout changes, distinguish document layout, internal scrolling, visual viewport, and native WebView movement.

Add or extend a focused regression that reproduces the defect where feasible, then run affected tests and lint on changed code. Test both the intended success and relevant denial/preservation cases. Do not weaken assertions or add speculative fallbacks to obtain a pass. Documentation-only changes need link/content review, not product tests or builds.

## Permanent invariants

Preserve the checklist's routing quality and budgets; server-owned subscriptions and owner grants; introductory/DeviceCheck limits; verified account isolation; truthful location and navigation; onboarding handoff; working iOS keyboard height; vertical scrolling and inner map/slider/pinch gestures; horizontal containment; and eligibility-gated autocomplete.

Client flags, cached state, RevenueCat CustomerInfo, URL parameters, tester labels, and platform strings must never grant server access. An `owner_testing` grant remains separate from paid Premium and must not silently broaden unrelated paid provider access.

## Reporting and handoff

Report three statuses separately:

1. **Local:** exact changes, checks, runner, failures/skips, and limitations.
2. **Deployed:** deployment ID, environment/domain, and what was verified there; otherwise explicitly not deployed or unknown.
3. **Physical:** device/wrapper, tested scenario, observed result, and date; otherwise pending.

Never infer deployment from a local pass or physical success from a deployment, mock, screenshot, or build. A runner that exits without executing tests is not a pass. If an alternate runner is used, disclose it and its limits. Qualify “ready” as ready for review, deployment, physical retest, or release. Keep unresolved issues open until evidence closes them; update the checklist when new evidence changes their status. Historical reports are dated evidence, not current release certification.
