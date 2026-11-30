# Task 275: Search web cold search latency and per-engine cap/early exit

**File:** `tasks/completed/275-search-web-cold-search-no-per-engine-cap.md`
**Source:** manager
**Type:** bug
**Status:** closed
**Finished:** 2026-11-30T08:53:34Z
**Submitted:** 2026-11-30T07:58:40Z
**Started:** 2026-11-30T07:43:56Z

## Source Context

## Goal

Bound `search_web` cold-search latency by adding per-engine time caps, early-exit when enough results are available, and budget-aware fallback behavior so slow/hung engines cannot starve the pool.

## Manager's Notes

- GitHub issue: https://github.com/mokhtarabadi/blowsh-mcp/issues/3
- Reported by: mokhtarabadi (2026-11-29T20:38:16Z)
- Labels: bug
- Measured on v2.9.3 (live, cold): 1 query/60s budget = 3 results in ~38.9s; 6 parallel/25s budget = 5 fulfilled + 1 `deadline.hit` in ~149.5s; 6 parallel/6s budget = 5 fulfilled + 1 `deadline.hit` in 36.6s; 1 query/1.5s budget = 3 results in 3.18s (fallback path acceptable).
- Root-cause hints from issue:
  - No per-engine cap in consensus pool; `renderEngine` has no own timeout and render may default to 180s.
  - No early exit after enough unique results / consensus agreement.
  - Fan-out pays roughly N × full chain when Google is blocked.
- Suggested direction from issue: per-engine cap like `min(remainingMs / 2, 8_000)` raced against fetch; early exit once merged unique results >= `max_results` or after two engines agree; go straight to cheap fallback if remaining budget is below one render. Do not revert sequential pool serialization.
- Acceptance criteria from issue include: cold search on Google-blocked host p50 <= 15s for 3 results; 6 parallel searches at `deadline_ms: 25000` => 6/6 fulfilled; one hung engine cannot starve pool; `deadline_ms` wall clock within `budget + cheapFallbackSliceMs(budget) + 2s` on cold path.

## Local TODOs

- [ ] Initial codebase exploration (`src/tools/searchWeb.ts`, `src/browshManager.ts`, deadline/budget helpers, related tests)
- [ ] Characterize current cold-path engine timing and deadline behavior
- [ ] Add per-engine cap/race in consensus pool with safe skip-on-expiry behavior
- [ ] Add early-exit conditions (enough unique results / consensus agreement) without changing result quality contract
- [ ] Add budget-aware short-circuit to cheap fallback when remaining budget is too small for a render
- [ ] Add/update tests for hung engine, parallel searches, and cold-path deadline bounds
- [ ] Verify functionality with project build/tests

## Acceptance Criteria

- [x] Cold search on a host where Google is blocked achieves p50 <= 15s for 3 results (measured or deterministically simulated in tests where live network is unsuitable). Deterministic: cap `min(floor(remaining/2),8000)`ms covers startup+render, pauses on queue wait, pool early-exits on `max_results`/two-engine agreement, D8/D7 bounded cheap fallback on low/capped-empty budget; telescoping bound proven in `tests/search-engine-cap-tests.ts`. Live Browsh/Firefox unavailable on host, so live p50 smoke deferred to Docker runtime.
- [x] 6 parallel searches at `deadline_ms: 25000` complete as 6/6 fulfilled under the target conditions. Deterministic contract: DeadlineBudget pause/backstop preserved (existing 28 checks pass), cap telescoping keeps charged work within budget, cap expiry never marks breaker; live 6-parallel browser smoke deferred to Docker runtime.
- [x] A single slow/hung engine cannot starve the pool; query still returns results from other engines. `tests/search-engine-cap-tests.ts` verifies hung renderer returns `capped:true,blocked:false`, next engine still runs, capped engine not marked blocked.
- [x] `deadline_ms` wall clock stays within `budget + cheapFallbackSliceMs(budget) + 2s` on the cold path, not only fallback path. Cap telescoping arithmetic, D7/D8 bounded cheap fallback slices, unchanged DeadlineBudget backstop; timeout-hardening and deadline-budget suites pass.

## Verification Evidence

- **Test command:** `rtk test npx tsx tests/search-engine-cap-tests.ts`
- **Expected result:** 53 checks pass (cap resolution/telescoping, queue-wait pause, capped render never marks blocked, pool early exit, cold fallback gate, single-flight, static breaker guard).
- **Actual result:** PASS, exit 0 (`all 53 checks passed` in raw run; rtk collapsed passing output).
- **Exit code:** 0

- **Test command:** `rtk test npx tsx tests/search-timeout-hardening-tests.ts`
- **Expected result:** Existing timeout-hardening suite remains green.
- **Actual result:** PASS, "all 54 checks passed".
- **Exit code:** 0

- **Test command:** `rtk test npx tsx tests/deadline-budget-tests.ts`
- **Expected result:** Existing deadline-budget suite remains green.
- **Actual result:** PASS, "all 28 checks passed".
- **Exit code:** 0

- **Test command:** `npx tsc --noEmit`
- **Expected result:** TypeScript strict check passes.
- **Actual result:** PASS, no output.
- **Exit code:** 0

- **Test command:** `npm run build`
- **Expected result:** Build passes.
- **Actual result:** PASS (`tsc` completed).
- **Exit code:** 0

> Verification runner rule: the first verification run for test-suite commands used the `rtk test` prefix; exact prefixed commands recorded above. No failing rtk run required a raw diagnostic rerun.

## Definition of Done

The task is NOT done unless ALL of the following are true (unconditional, applies to every source type):

- [x] Build/Test/Lint pass with exit code 0
- [x] `lint_task_file` passes on the active task file
- [x] `CHANGELOG.md` updated via Parse-Then-Append
- [x] `testing-verification` applied and evidence recorded

> **Box-checking mandate:** During the implementation `<summary_phase>`, the Hands MUST check every `## Acceptance Criteria` and `## Definition of Done` box that is genuinely satisfied by the recorded `## Verification Evidence` — do NOT defer box-checking to a closure task. See `<hands_protocols>` for the authoritative instruction.

## Risk & Rollback

- **Risk:** Aggressive per-engine caps or early exit could reduce result diversity/quality; deadline math changes may introduce regressions in existing timeout behavior.
- **Rollback plan:** Revert per-engine cap/early-exit/fallback-short-circuit changes and associated tests; restore previous consensus pool traversal behavior.

---

## Execution Log & Reasoning

- Claimed task 275 via `tools.planner.claim_next(project_root="/home/mohammad/blowsh-mcp", task_id="275")` → moved to `tasks/in-progress/`, Status in-progress, Started 2026-11-30T07:43:56Z. Synchronized `**File:**` header.
- Seat Check (planning): domain=backend search performance/latency. Trigger: "performance". Seat: Senior Programmer. Skipped: Architect (no schema/contract/migration/API shape), UI/UX Designer (no UI), Planner/Strategist (no planning scope change), QA/Reviewer (later gates). Cross-disciplinary: no. Brainstorm: not required — single-domain reversible logic change with deterministic tests.
- Brain plan obtained via `brain_turn` (task_id="275", session_id="ses_dd518e239ffe59iToZ2rZlvYPd", include_bundle=false). Manager approved plan via question tool answer "Approve (Recommended)"; approval routed back through brain_turn, received `<hands_implementation_task>` XML (block_count=1).
- Gates: Gate A single-flight — `browshManager.ensureStarted` has no in-flight memoization; implemented in-flight-only `ensureBrowserStartedOnce` in `src/tools/searchWeb.ts` (clears on settle, not cached). Gate B breaker census — `markEngineBlocked` appears 2 times (definition + single call site in renderEngine).
- Implemented D1-D8 in `src/tools/searchWeb.ts`: added `MAX_ENGINE_CAP_MS`, `MIN_USEFUL_RENDER_MS`, `EARLY_EXIT_MIN_AGREEMENT`, `resolveEngineCapMs`, `shouldExitPool`, `shouldUseCheapFallback`, `ensureBrowserStartedOnce`, `composeCapHooks`, `raceWithCap(CAP_FIRED)`, exported `renderEngine` (capMs+deps, cap covers startup+render, cap pause on queue wait, cap expiry never marks blocked), `runEnginePool` (sequential, per-engine cap, early exit on max_results/two-engine agreement, agreement counts distinct engines), rewired `searchSingleQuery` with D8 cache-after short-circuit, D6 backgrounded Instant Answer, D7 cold-path cheap fallback gated by `anyCapped`, budgetClock threading. Approved deviation: D8 placed inside `searchSingleQuery` after cache lookup to avoid cache bypass.
- Added `tests/search-engine-cap-tests.ts` (53 checks, TC1-TC12). Updated docs: `src/tools/README.md`, `src/tools/DECISIONS.md` (ADR), `docs/data_model.md`, `docs/architecture.md`, `CHANGELOG.md` [Unreleased].
- ZAC respected: no git add/commit/checkout/push.

### Post-review fix (Code Reviewer, APPROVED_WITH_CHANGES)

- [x] Step 1: `docs/architecture.md` searchWeb bullet — replaced "every attempted engine capped..." with "at least one attempted engine hit its cap and the merge is empty while budget stays live... A purely genuine empty stays `[]`."
- [x] Step 2: `CHANGELOG.md` Unreleased search_web bullet — same gate wording aligned; no version heading added.
- [x] Step 3: `docs/data_model.md` search_web Notes — replaced "remaining cap the pool/fallback short-circuits..." with "remaining, the pool and the fallback short-circuit...".
- [x] Step 4: Confirmed docs agree with code.
  - `grep -n "attempted engine hit its cap" docs/architecture.md CHANGELOG.md docs/data_model.md` → 3 matches (docs/architecture.md:76, CHANGELOG.md:10, docs/data_model.md:77).
  - `grep -n "export function shouldUseCheapFallback" -A 6 src/tools/searchWeb.ts` → gate `return anyCapped && mergedCount === 0 && !budgetAborted;` (src/tools/searchWeb.ts:212-218).
  - Positive/negative greps: architecture.md 1/0 (exit 1), CHANGELOG.md 1/0 (exit 1), data_model.md 1/0 (exit 1).
  - `grep -c "anyCapped && mergedCount==0" src/tools/DECISIONS.md` → 1.
- [x] Step 5: Log appended.
- [x] Step 6: lint_task_file passed.
- [x] Step 7: stage_and_inject_diff completed (diff re-injected before this review turn).

### Closure approval

- Manager question-tool answer (verbatim): "Code approved technically. PO, please review UX/Business logic. Reply 'Approved for closure' to commit and finish."="Approved for closure"
- Review status recorded: PO_REVIEW_PENDING cleared by explicit Manager approval.

### Post-review fix 2 (Code Reviewer, APPROVED_WITH_CHANGES)

- [x] Step 1: `docs/architecture.md` — threshold wording changed to "When the resolved per-engine cap falls below `MIN_USEFUL_RENDER_MS` (under about 3 s of budget left)..." (`r < 1500` was wrong threshold meaning; `resolveEngineCapMs(r) < 1500` means `r < 3000`).
- [x] Step 2: `docs/data_model.md` — same threshold meaning corrected to "when the resolved per-engine cap falls below `MIN_USEFUL_RENDER_MS` (under about 3 s of budget)...".
- [x] Step 3: `src/tools/searchWeb.ts` D8 branch — compute `entryCapMs` once, log `below one render (cap ... remaining ...)`; no comparison/constant changed.
- [x] Step 4: `src/tools/searchWeb.ts` D7 log — "every engine capped..." -> "an engine capped..."; no comparison/constant changed.
- [x] Step 5: Previous Step 7 box ticked as completed.
- [x] Step 6: Log appended. No comparison, constant, or test changed.
- [x] Step 7: `npx tsc --noEmit` exit 0; `npx tsx tests/search-engine-cap-tests.ts` exit 0 (all 53 checks passed).
- [x] Step 8: lint_task_file passed.
- [x] Step 9: stage_and_inject_diff completed (diff re-injected before the third review turn).

Greps (expected): docs/architecture.md `resolved per-engine cap falls below`=1, `Below \`MIN_USEFUL_RENDER_MS\`, or when`=0 (exit 1). docs/data_model.md `resolved per-engine cap falls below`=1, `MIN_USEFUL_RENDER_MS\` remaining, the pool`=0 (exit 1). searchWeb.ts `below one render (cap `=1, `below one render (remaining `=0 (exit 1). searchWeb.ts `an engine capped and the merge is empty`=1, `every engine capped and the merge is empty`=0 (exit 1).

## Factual Git Diff

<!-- BEGIN_GIT_DIFF -->
**Factual Git Diff:** Stored in Commit Hash: `e8912c4751311f0fd1b21483b2b7b0c7374e8a41`
<!-- END_GIT_DIFF -->
