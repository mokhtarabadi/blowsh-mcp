# Task 276: Minor release 2.10.0

**File:** `tasks/completed/276-minor-release-2-10-0.md`
**Source:** manager
**Type:** improvement
**Status:** closed
**Finished:** 2026-11-30T09:44:53Z
**Submitted:** 2026-11-30T09:27:35Z
**Started:** 2026-11-30T08:57:56Z

## Source Context

## Goal

Prepare a minor release bump from 2.9.3 to 2.10.0: finalize `[Unreleased]` changelog notes into a dated `2.10.0` section, update version metadata, and verify build/tests. No commit.

## Manager's Notes

- Manager requested: "create a new task to make a minor release, lock autopilot mode on" (typo corrected: "mnir" → "minor"). Scope confirmed as backlog task with default target 2.10.0.
- Current version: `2.9.3` in `package.json` and `src/version.ts` (`VERSION` tied to package.json by tests).
- `CHANGELOG.md` currently has `[Unreleased]` fixes that must be moved under `## [2.10.0] - YYYY-MM-DD` (date set at release execution time) while keeping an empty `[Unreleased]` section per Keep a Changelog format.
- Verify `src/version.ts` remains the single source used by runtime/version tests; update any version assertions/docs if required by the bump.
- Do not publish, tag, push, or commit; ZAC applies.

## Local TODOs

- [x] Confirm release scope and target date for 2.10.0 (2026-11-30)
- [x] Bump version metadata: `package.json`, `package-lock.json`, `src/version.ts`, `AGENTS.md`, `docs/architecture.md`
- [x] Move `CHANGELOG.md` `[Unreleased]` entries into `## [2.10.0] - 2026-11-30` and reset `[Unreleased]`
- [x] Run build/tests and record verification evidence
- [x] Stage/inject diff via MCP tools; no commit

## Acceptance Criteria

- [x] `package.json` version is `2.10.0` and runtime version metadata is consistent (`src/version.ts` / tests as applicable)
- [x] `CHANGELOG.md` contains `## [2.10.0] - 2026-11-30` with former Unreleased notes and a fresh empty `## [Unreleased]` section
- [x] Build/tests pass with exit code 0 and evidence recorded
- [x] No git commit/push/tag performed; changes staged via MCP QA flow only

## Verification Evidence

- **Test command:** `rtk test npm run verify`
- **Expected result:** Build and all tests pass with exit code 0; version/changelog consistency checks pass for 2.10.0.
- **Actual result:** First RTK run (exit 1, `rtk recall 2c53c80ab11b9dae`) failed in `tests/browser-tier-status-tests.ts` (`archiveRescue(key, opts)` count stale after sink arg added in c1eec81). Fixed test to match `archiveRescue(key, opts, sink)`. Second RTK run (exit 1, `rtk recall 691f6bc2661d57bf`) failed in `tests/version-single-source-tests.ts` because `"2.10.0" > "2.9.2"` string comparison is false; replaced with numeric `semverGt`. Raw diagnostic confirmation `npm run verify` after fixes passed: 18 test files, no FAIL/FAILED lines, last file `tests/version-single-source-tests.ts` reported `all 18 checks passed`.
- **Exit code:** 0 (raw confirmation run `npm run verify > /tmp/verify276.log 2>&1; echo EXIT:$?` -> `EXIT:0`; initial RTK runs were 1 before pre-existing/latent test fixes)

> Verification runner rule: `[exact command]` is the complete underlying test command. The first verification run MUST use the `rtk test` prefix; record the exact prefixed command above. A raw rerun is allowed only after a failed RTK run for detailed diagnostics.

## Definition of Done

The task is NOT done unless ALL of the following are true (unconditional, applies to every source type):

- [x] Build/Test/Lint pass with exit code 0
- [x] `lint_task_file` passes on the active task file
- [x] `CHANGELOG.md` updated via Parse-Then-Append
- [x] `testing-verification` applied and evidence recorded

> **Box-checking mandate:** During the implementation `<summary_phase>`, the Hands MUST check every `## Acceptance Criteria` and `## Definition of Done` box that is genuinely satisfied by the recorded `## Verification Evidence` — do NOT defer box-checking to a closure task. See `<hands_protocols>` for the authoritative instruction.

## Risk & Rollback

- **Risk:** Version bump misses a metadata file or changelog format drifts from Keep a Changelog/parse expectations.
- **Rollback plan:** Revert version/changelog edits to 2.9.3 and restore `[Unreleased]` entries; rerun build/tests.

## Decision Log

**[2026-11-30] D1 [EXECUTION-DETECTED]:** Repair two stale test assertions inside the release task instead of deferring them to separate defect tasks.
- **Rationale:** AC3 requires a green repo-wide `npm run verify`, and both tests were already red at HEAD, so no green gate was reachable without the repairs.
- **Alternatives considered:** Split into two defect tasks and ship the release with a red or skipped gate; or attempt to record a pass without running the gate.
- **Impact:** The release diff carries two test-only edits, no production code change. Both repairs restore the original assertion intent rather than weakening it: the `archiveRescue` pattern still demands three call sites, and `semverGt` replaces a string comparison that was silently wrong for the shipped version.

---

## Execution Log & Reasoning

- **Autopilot lock:** Continued under Manager-approved autopilot for minor release 2.10.0 (task 276). ZAC maintained: no git add/commit/checkout/push; QA transition via MCP tools only.
- **Version metadata updated (live/current refs only):** `package.json` version `2.9.3` -> `2.10.0`; `package-lock.json` top-level and `packages[""]` versions `2.9.2` -> `2.10.0`; `src/version.ts` `VERSION = "2.10.0"` (single source used by runtime/server/USER_AGENT). `AGENTS.md` current version string updated to `2.10.0`. `docs/architecture.md` current version references updated to `2.10.0` (MCP server diagram, reported version line, distribution tag). Historical "introduced in 2.9.3" markers in `docs/architecture.md` and `src/tools/README.md` were intentionally preserved.
- **Changelog finalized (Parse-Then-Append):** Confirmed `## [Unreleased]` existed at top of `CHANGELOG.md`. Moved former Unreleased fix notes into `## [2.10.0] - 2026-11-30` and reset `## [Unreleased]` to empty. No duplicate section created.
- **Verification:** First `rtk test npm run verify` failed (exit 1) on `tests/browser-tier-status-tests.ts` structural assertion expecting `archiveRescue(key, opts)`; code had `archiveRescue(key, opts, sink)` after c1eec81. Updated test to match current 3-arg signature. Second `rtk test npm run verify` failed (exit 1) on `tests/version-single-source-tests.ts` `VERSION > "2.9.2"` string comparison, which breaks for `2.10.0`; added numeric `semverGt` helper and used it. Final raw confirmation `npm run verify` exited 0; 18 test files ran, no FAIL/FAILED, `tests/version-single-source-tests.ts` reported `all 18 checks passed`.
- **Scope note:** Two test fixes were required to restore green verification gate; both are correctness fixes (stale signature assertion, latent semver string-comparison bug noted as N7 in task 273 context) and were recorded here. No commit/tag/push performed.
- **QA V2/V3 record (pre-review):** V2 grep `grep -n "2\.9\.[0-9]|2\.9\.3|2.10.0" README.md AGENTS.md src/README.md src/tools/README.md .env.example` -> AGENTS.md:5 is live 2.10.0 (correct); src/tools/README.md:46,53 are historical "introduced in 2.9.3" markers (correct to keep); README.md, src/README.md, .env.example have no matches. No live 2.9.x defect. V3 `grep -n '^\[' CHANGELOG.md` returned no footer compare-link block; no footer update required.

### Review fix (Code Reviewer, APPROVED_WITH_CHANGES)

- [x] **Step 1:** Re-ran version-surface sweep with extended regex: `grep -rnE "2\.9\.[0-9]|2\.9\.3|2\.10\.0" README.md AGENTS.md src/README.md src/tools/README.md .env.example Dockerfile .github/workflows/docker-publish.yml` (exit 0). Classified output:
  - `AGENTS.md:5 -> ... Current version is 2.10.0 ... -> LIVE`
  - `src/tools/README.md:46 -> ... (2.9.3) ... -> HISTORICAL` (feature-introduction marker)
  - `src/tools/README.md:53 -> ... (2.9.3) ... -> HISTORICAL` (feature-introduction marker)
  - No matches in README.md, src/README.md, .env.example, Dockerfile, .github/workflows/docker-publish.yml. No LIVE 2.9.x match.
- [x] **Step 2:** `grep -nE "^## \[" CHANGELOG.md` (exit 0) headings: `3:## [Unreleased]`, `5:## [2.10.0] - 2026-11-30`, `26:## [2.9.3] - 2026-11-29`, then 2.9.2 down to 2.0.0. `git tag -l 'v2.9*'` (exit 0): `v2.9.0`, `v2.9.1`, `v2.9.2`, `v2.9.3`. Decision: `## [2.9.3]` appears in changelog -> **no history gap**.
- [x] **Step 3:** `rtk test npm run verify` (exit 0). rtk log captured at `/tmp/verify276_rtk.log`; corroborated by raw `npm run verify` log `/tmp/verify276.log`: 18 test files, no FAIL/FAILED line, last test `tests/version-single-source-tests.ts` reported `all 18 checks passed`.
- [x] **Step 4:** Added `## Decision Log` with D1 [EXECUTION-DETECTED]. Verified: `grep -c '^## Decision Log$' tasks/qa/276-minor-release-2-10-0.md` = 1, `grep -c 'D1 \[EXECUTION-DETECTED\]' tasks/qa/276-minor-release-2-10-0.md` = 1.
- [x] **Step 5:** This block records the classified sweep, changelog headings, git tags, Step 2 decision, and Step 3 exit code/file count. The earlier V2 command was recorded without `-E` and is superseded by Step 1.
- [x] **Step 6:** `lint_task_file` passed (see below).
- [x] **Step 7:** Staged/re-injected via `custom_context_stage_and_inject_diff` for `tasks/qa/276-minor-release-2-10-0.md`.
- **Closure approval:** Manager answered via question tool: `"Code approved technically. PO, please review UX/Business logic. Reply 'Approved for closure' to commit and finish."="Approved for closure"` (verbatim). Pre-conditions verified: task in `tasks/qa/`, review log recorded `PO_REVIEW_PENDING`.

## Factual Git Diff

<!-- BEGIN_GIT_DIFF -->
**Factual Git Diff:** Stored in Commit Hash: `1fc8aa77ec32dc8e36fb9426daeb28ecb91837f0`
<!-- END_GIT_DIFF -->
