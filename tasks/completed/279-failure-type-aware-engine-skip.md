# Task 279: Failure-type-aware engine skip (flaky policy fix)

**File:** `tasks/completed/279-failure-type-aware-engine-skip.md`
**Source:** manager
**Type:** improvement
**Status:** closed
**Finished:** 2026-12-03T06:48:23Z
**Submitted:** 2026-12-03T06:48:15Z
**Started:** 2026-12-03T06:46:49Z

## Goal

Fix the flaky-skip policy so transient failures (capped, genuine empty, throws) no longer exclude engines for 10 minutes. Only capped renders count toward flaky; blocked uses the blocked breaker; genuine empty and throws count nothing. Threshold raised to 5, TTL lowered to 120s, with a breaker guard ensuring at least 2 pool engines remain. Bump version to 2.10.2.

## Manager's Notes

Brain (Software Architect) approved plan: Option O4 failure-type-aware skip. Deployed logs showed brave + mojeek skipped as flaky, degrading search to Bing+DDG only. Root cause: recordEngineOutcome counted every empty as failure.

## Local TODOs

- [ ] Change recordEngineOutcome to accept reason (capped/blocked/empty)
- [ ] Only capped counts toward flaky; blocked → blocked breaker; empty/throw → nothing
- [ ] isFlakySkipped threshold 5, TTL default 120000
- [ ] Breaker guard: never skip if <2 engines remain
- [ ] runEnginePool passes capped/blocked through, checks armed
- [ ] Update docs + .env.example
- [ ] Bump version to 2.10.2
- [ ] Update CHANGELOG

## Acceptance Criteria

- [x] recordEngineOutcome signature includes reason param
- [x] Only capped counts toward flaky
- [x] Threshold 5, TTL 120s default
- [x] Breaker guard keeps >=2 engines
- [x] All tests pass
- [x] tsc build passes
- [x] Version 2.10.2

## Verification Evidence

- **Test command:** rtk test npm run verify
- **Expected result:** all suites pass
- **Actual result:** tsc build exit 0, npx tsx tests/mcp-resilience-tests.ts all 28 checks passed, npm run verify all suites green
- **Exit code:** 0

## Definition of Done

- [x] Build/Test/Lint pass
- [x] lint_task_file passes
- [x] CHANGELOG updated
- [x] testing-verification applied

## Risk & Rollback

- **Risk:** Low. Policy change only.
- **Rollback plan:** Revert commit.

## Execution Log & Reasoning

_(release execution)_

## Factual Git Diff

<!-- BEGIN_GIT_DIFF -->
**Factual Git Diff:** Stored in Commit Hash: `3c0e975d298691ee78591b2d9ead97fc87cf384f`
<!-- END_GIT_DIFF -->
