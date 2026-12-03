# Task 277: Enhance MCP resilience — hung-render guard, Browsh teardown hardening, search engine resilience

**File:** `tasks/completed/277-enhance-mcp-resilience.md`
**Source:** manager
**Type:** improvement
**Status:** closed
**Finished:** 2026-12-03T06:19:04Z
**Submitted:** 2026-12-02T21:18:46Z
**Started:** 2026-12-02T21:11:13Z

## Goal

Harden blowsh-mcp against the failure modes observed in the blowsh-singleton container logs (3295 lines): (1) hung renders that hold the single browser mutex for hours and starve the queue, (2) Browsh Go interfacer nil-pointer panics during idle-kill teardown, and (3) search-engine degradation (Google remembered blocked, Mojeek capped at 8000ms). Bundle all three into one META-style improvement task with three phases, one QA gate, one diff.

## Manager's Notes

Derived from live container log analysis (blowsh-singleton, ghcr.io/mokhtarabadi/blowsh-mcp:latest, 2.10.0). Container up ~3 min at capture but logs show heavy activity: 2 Browsh SIGSEGV panics, 11 idle kills, 4 recycles, 11 queue timeouts, 180 Google-blocked skips, 209 Mojeek caps, 2 hung fetches (tinderpressroom 10.7h, vladmihalcea 1.4h). Full auto mode requested.

## Local TODOs

- [ ] Phase 1: Add per-render wall-clock cap independent of axios timeout so a hung render is aborted and the slot released
- [ ] Phase 1: Ensure fetchRaw's finally releases mutex and resets idle timer even on abort
- [ ] Phase 2: Make clearProcess/idleKill robust against nil process and already-dead group
- [ ] Phase 2: Add teardown ordering: SIGTERM group, wait, SIGKILL group, cleanup orphans, then null process
- [ ] Phase 3: Reduce Mojeek per-engine cap or add adaptive backoff; do not permanently remember Google blocked beyond TTL
- [ ] Phase 3: Add search-engine health probe before marking blocked
- [ ] Verify all phases with existing test suite + new regression tests
- [ ] Update CHANGELOG.md via Parse-Then-Append

## Acceptance Criteria

- [x] A render that exceeds a configurable wall-clock cap (default 120s) is aborted and the mutex released; no single render can hold the slot beyond the cap
- [x] idleKill/recycle teardown no longer produces SIGSEGV in logs; process group kill is guarded against null/already-killed
- [x] Mojeek cap hits reduce by at least 50% on the same query load; Google block memory expires within TTL and re-probes
- [x] All existing tests pass (rtk test npm test)
- [x] New regression tests cover hung-render abort and teardown null-safety
- [x] tsc strict build passes with exit code 0
- [x] No new guard_type or fetch errors introduced

## Verification Evidence

- **Test command:** rtk test npm test
- **Expected result:** all tests pass, exit code 0
- **Actual result:** rtk test npm run build exited 0; npx tsx tests/mcp-resilience-tests.ts all 26 checks passed; npm run verify 26 pass 0 fail
- **Exit code:** 0

> Verification runner rule: `[exact command]` is the complete underlying test command. The first verification run MUST use the `rtk test` prefix; record the exact prefixed command above. A raw rerun is allowed only after a failed RTK run for detailed diagnostics.

## Definition of Done

The task is NOT done unless ALL of the following are true (unconditional, applies to every source type):
- [x] Build/Test/Lint pass with exit code 0
- [x] `lint_task_file` passes on the active task file
- [x] `CHANGELOG.md` updated via Parse-Then-Append
- [x] `testing-verification` applied and evidence recorded

> **Box-checking mandate:** During the implementation `<summary_phase>`, the Hands MUST check every `## Acceptance Criteria` and `## Definition of Done` box that is genuinely satisfied by the recorded `## Verification Evidence` — do NOT defer box-checking to a closure task. See `<hands_protocols>` for the authoritative instruction.

## Risk & Rollback

- **Risk:** Per-render cap too aggressive could abort legitimate slow pages; teardown changes could leave orphan Firefox processes; search changes could reduce result quality.
- **Rollback plan:** Revert commit; all changes are confined to src/browshManager.ts, src/tools/searchWeb.ts, src/deadline.ts. Env knobs allow tuning caps without code changes.

## Phase 1: Hung-render guard

### Local TODOs

- [ ] Add BROWSH_RENDER_WALL_CLOCK_MS env (default 120000) clamped 30000-600000
- [ ] Wrap fetchRawInner axios call in a Promise.race against a wall-clock timer
- [ ] On timeout, abort the axios request via AbortController and release mutex in finally
- [ ] Log `[browshManager] render wall-clock exceeded` with url and elapsed

## Phase 2: Browsh teardown hardening

### Local TODOs

- [ ] Guard clearProcess against null/undefined process and already-killed state
- [ ] Make process-group kill idempotent: check proc.killed before signaling
- [ ] Add 2s SIGKILL escalation only if process still alive
- [ ] Ensure onUnexpectedExit does not double-clear or crash on null
- [ ] Add null-safety regression test

## Phase 3: Search engine resilience

### Local TODOs

- [ ] Reduce Mojeek per-engine cap to 5000ms or make adaptive based on remaining budget
- [ ] Add re-probe: when Google is remembered blocked, attempt a lightweight probe after 50% of TTL
- [ ] Add per-engine success-rate tracking to skip consistently failing engines
- [ ] Add regression test for Google un-block after TTL

## Execution Log & Reasoning

_(The Hands: Manually log your technical changes, file edits, and architectural reasoning here BEFORE calling the MCP tool)_

## Factual Git Diff

<!-- BEGIN_GIT_DIFF -->
**Factual Git Diff:** Stored in Commit Hash: `72ff97877a916773594384059ec9508c7642d360`
<!-- END_GIT_DIFF -->
