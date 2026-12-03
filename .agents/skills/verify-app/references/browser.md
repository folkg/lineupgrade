# Browser fixtures

Import `test`, `expect`, and sign-in helpers from `e2e/support.ts`. `signUp(page, "owner")` creates a real email-code account and follows the application’s post-sign-in route; `signIn(page, account)` uses an existing account. Assert the actual landing behavior rather than assuming a domain page. Browser claims must cross controls and visible outcomes.

`newUser("other")` creates another page/context and client address; authenticate with `signUp(page)` to retain its name. Primary defaults to `primary`. Names label evidence, never authority; real sessions identify Users. The fixture closes contexts and retains recordings when enabled.

Name actors in assertion steps: `Result: [owner] sees the saved item`. [Service reads](services.md) may corroborate persistence but cannot replace browser actions.

Call `captureCheckpoint(page, info, name)` from `e2e/verify/capture.ts` **after assertions**. It retains a screenshot, ARIA snapshot including dialogs, and persona label; video also holds the screen briefly. An attached PNG alone is not a checkpoint. Follow shared [privacy and evidence rules](harness.md#evidence-privacy).

## Effect UI diagnostics

During `bun run verify` runs (`VERIFICATION_DIR` set), the browser fixture enables `@effect/ui`'s `MessageLog.makeMemory` and `Renderer.slowPhases` via `window.__LINEUPGRADE_VERIFY_UI_LOG__` (zero overhead in normal production traffic, which stays on `MessageLog.noop`). At the end of each browser test, `e2e/verify/uiDevtools.ts` attaches `ui-devtools-primary.json` containing the Schema-encoded `MessageLog` entries, slow-phase timings, and an anomaly summary (`failedCount`, `droppedCount`, `appShellRemounts`, `slowPhaseCount`). Inspect this attachment when verifying browser transitions, hydration, or query caching; do not treat a clean log as behavioral proof — keep assertions and checkpoints authoritative.
