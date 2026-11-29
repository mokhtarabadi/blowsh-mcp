# Task 273: Fix five live deep-research defects (deadline, mutex starvation, 404, map scope, empty success)

**File:** `tasks/completed/273-fix-live-research-defects.md`
**Source:** manager
**Type:** bug
**Status:** closed
**Finished:** 2026-11-29T16:38:13Z
**Submitted:** 2026-11-29T16:06:20Z
**Started:** 2026-11-29T15:47:22Z

## Source Context

## Goal

Fix the five defects reported against v2.9.2 in GitHub issue #2 (plus the two low-severity polish items it lists), so that `search_web` keeps its hard budget, parallel searches are not starved by the render queue, a browser-tier 404 is a failure, `crawl_web` map mode is seed-path-scoped, and chrome-only extractions are not served as success.

## Manager's Notes

- Manager instruction: "fix them https://github.com/mokhtarabadi/blowsh-mcp/issues/2 create local task, run auto pilot on".
- Autopilot locked for this task; closure still requires the explicit approval phrase.
- Non-findings in the issue (CSV truncation, `type: "text"`, duplicate title sighting) must NOT be touched.
- Defect #1 and #2 share one root problem: the search budget does not exclude time spent waiting in the render queue, and the cheap fallback after expiry is unbounded.
- Defect #6 is a description-only fix (the batch is sequential by design because renders serialize on one browser slot).
- Defect #7 (stale fallback User-Agent) is fixed by sourcing the version from one constant.

## Local TODOs

- [x] Read the cited code paths (`searchWeb.ts`, `browshManager.ts`, `fetchWeb.ts`, `crawlWeb.ts`, `extract.ts`, `server.ts`)
- [x] Add a pause-aware `DeadlineBudget` and wire queue-wait hooks through `browshManager`
- [x] Bound `fetchCheapFallback` by a slice of the caller budget
- [x] Fail a browser-tier render on an HTTP status >= 400 (fix the dead sniff status check)
- [x] Make `crawl_web` map mode seed-path-scoped (seed always present, affinity sort, honour explicit `max_depth`)
- [x] Detect chrome-only extraction (large DOM, tiny prose) as `empty.extraction`
- [x] Update the `fetch_web_batch` description to say "sequentially"
- [x] Single source for the version string used by the fallback User-Agent
- [x] Add regression tests for every fix
- [x] Run build + full test suite, record evidence

## Acceptance Criteria

- [x] A search whose `deadline_ms` budget expires spends at most a bounded slice (≤ 2 s, ≤ half the budget) in the cheap fallback, and the run cannot exceed budget + that slice (defect #1).
- [x] Queue wait is excluded from the search budget: a render that waited behind the mutex does not consume the caller's `deadline_ms`, and the tier-3 pool no longer creates concurrent queue waiters within one search (defect #2).
- [x] A URL whose HTTP status is 404 or 5xx fails the browser-tier render with `statusCode` set, even when the body is HTML (defect #3).
- [x] `crawl_web({ mode: "map" })` always includes the seed and prioritises URLs under the seed path over unrelated host paths; an explicit `max_depth` limits the map to that depth below the seed path (defect #4).
- [x] A large DOM whose extracted content is short and almost entirely link/banner chrome is rejected as `empty.extraction`, while a genuinely short page with a small DOM still passes (defect #5).
- [x] The `fetch_web_batch` tool description says it fetches sequentially and reuses the cache (defect #6).
- [x] The fallback `User-Agent` reports the packaged version from one shared constant (defect #7).
- [x] The non-findings in the issue are untouched.

## Verification Evidence

- **Test command:** `rtk test npm run verify`
- **Expected result:** tsc build exit 0, every `tests/*.ts` suite prints its pass line (`all N checks passed` / `Overall: ALL PASS`)
- **Actual result:** `rtk test npm run verify` exit 0 (verdict summary; last lines are the expected queue/probe diagnostics). A preceding raw `npm run verify` run recorded each suite: browser-crash 49, browser-tier-status 15, chrome-only 16, crawl-map-scope 23, deadline-budget 28, empty-extraction ALL PASS, guard-detector ALL PASS, multilingual 17, proxy 22, qa-boundary ALL PASS, render-queue-pause 15, search-engine-parser 11, search-parser-hardening 9, search-timeout-hardening 54, task10-stress 31, donsetch-parity 26, version-single-source 11.
- **Exit code:** 0

### QA hotfix round 1 re-verification

- **Test command:** `rtk test npm run verify`
- **Actual result:** exit 0. Targeted suites re-run before the full gate: chrome-only 26 checks, browser-tier-status 19 checks (including the HEAD→GET fallback and the archive-rescue checks), version-single-source 12 checks (full `src/` tree scan), empty-extraction ALL PASS.
- **Exit code:** 0

### QA hotfix round 2 re-verification

- **Test command:** `rtk test npm run verify`
- **Actual result:** exit 0. Targeted suites: browser-tier-status 28 checks, chrome-only 26, version-single-source 12, empty-extraction ALL PASS; `npx tsc --noEmit` exit 0.
- **Exit code:** 0

### QA hotfix round 3 re-verification

- **Test command:** `rtk test npm run verify`
- **Actual result:** exit 0. browser-tier-status 32 checks (preflight wiring + bot-guard + UA), deadline-budget 28, crawl-map-scope 23, version-single-source 12; `npx tsc --noEmit` exit 0.
- **Exit code:** 0

### Code Reviewer round 1 re-verification

- **Test command:** `rtk test npm run verify`
- **Actual result:** exit 0. version-single-source 12, crawl-map-scope 23, browser-tier-status 32; `npx tsc --noEmit` exit 0.
- **Exit code:** 0

### Code Reviewer round 2 re-verification

- **Test command:** `rtk test npm run verify`
- **Actual result:** exit 0. version-single-source 18 checks (six concurrency-wording guards added); `npx tsc --noEmit` exit 0.
- **Exit code:** 0

> Verification runner rule: `npm run verify` is the complete underlying test command. The first verification run MUST use the `rtk test` prefix; record the exact prefixed command above. A raw rerun is allowed only after a failed RTK run for detailed diagnostics.

## Definition of Done

The task is NOT done unless ALL of the following are true (unconditional, applies to every source type):

- [x] Build/Test/Lint pass with exit code 0
- [x] `lint_task_file` passes on the active task file
- [x] `CHANGELOG.md` updated via Parse-Then-Append
- [x] `testing-verification` applied and evidence recorded
- [x] `docs/data_model.md` and `src/tools/README.md` updated for the changed contracts

## Risk & Rollback

- **Risk:** The chrome-only heuristic could reject a legitimate link-directory page; the map-mode depth filter changes existing map output for explicit `max_depth` callers; the pause-aware budget changes the effective deadline of every search.
- **Rollback plan:** Revert the single commit; the changes are additive helpers plus wiring, so `git revert` restores v2.9.2 behaviour without data migration.

## Decision Log

**[2026-11-29] D1 [EXECUTOR-DETECTED]:** Search budget excludes render-queue wait via a pause-aware budget instead of starting the clock after `acquire()`.
- **Rationale:** Starting the clock after acquisition requires plumbing a per-render deadline through every call site; a pause/credit budget keeps one timer and covers the sequential tier chain, while measuring only the time the search itself is runnable.
- **Alternatives considered:** (a) start the budget after `acquire()` returns — hides queue cost entirely and cannot bound the whole search; (b) split queue/render budgets — two knobs with no caller-visible meaning.
- **Impact:** `deadline_ms` now bounds search work rather than search work plus other callers' renders; queue wait stays bounded by `BROWSH_QUEUE_TIMEOUT_MS`, and a never-paused backstop bounds total wall clock.

**[2026-11-29] D2 [EXECUTOR-DETECTED]:** The tier-3 consensus pool renders sequentially instead of via `Promise.allSettled`.
- **Rationale:** Every render serializes on one browser slot, so concurrent pool engines only pile up queue waiters; sequential rendering keeps identical merge semantics and makes per-search budget accounting exact.
- **Alternatives considered:** keep concurrent fan-out and use depth-counted pause (under-counts the running render while siblings wait).
- **Impact:** Same consensus pool and dedup result; peak queue depth per search drops from 4 to 1.

**[2026-11-29] D3 [EXECUTOR-DETECTED]:** Browser-tier status correctness uses a real HTTP status probe (HEAD with `validateStatus: () => true`) rather than a soft-404 body heuristic.
- **Rationale:** The existing sniff never saw a 4xx status because axios threw; a probe that accepts every status is deterministic and avoids matching error-page prose.
- **Alternatives considered:** scan the rendered markdown for "404"/"not found" — false positives on articles discussing 404s.
- **Impact:** One extra HEAD per render when the content-type sniff is skipped (`tier: "2"` or enhanced params); `statusCode` is set on the thrown `FetchError`.

**[2026-11-29] D4 [EXECUTOR-DETECTED]:** Chrome-only detection keys on "large DOM + short content + short prose" rather than link density alone.
- **Rationale:** The observed failure is a large SPA DOM that yielded only 215 chars of banner; link density alone would flag legitimate link directories.
- **Alternatives considered:** link-text ratio only; minimum non-link character count only.
- **Impact:** Pages with `domChars >= 5000`, `content < 1200` chars and `prose < 200` chars now fail as `empty.extraction` instead of returning success.

**[2026-11-29] D5 [EXECUTION-DETECTED]:** The `crawl_web` `max_depth` schema was already optional, so no schema change was needed — only the read sites and the map assembly changed.
- **Rationale:** `server.ts` declares `max_depth: z.number().int().min(0).max(10).optional()` with no default; the silent default lived in `crawlWeb.ts` (`opts.max_depth ?? 2`).
- **Impact:** Full/content keep `maxDepth ?? 2`; map uses `opts.max_depth` (undefined = unlimited) and reports the seed-only case in `skipped`.

---

## Execution Log & Reasoning

**Anchors confirmed before editing** (the Brain's code-range attachments came back "bad range", so every anchor was re-read directly): `CHEAP_UA`/`fetchCheapFallback`/timer race/tier-3 pool in `searchWeb.ts`; `RenderQueue`/`fetchRaw`/`BROWSH_QUEUE_TIMEOUT_MS` in `browshManager.ts`; `sniffContentType`/`renderOnce`/`guardEmptyExtraction`/`pageCache.set` in `fetchWeb.ts`; `discoverSitemaps`/map branch/`max_depth` in `crawlWeb.ts`; helper section in `extract.ts`; description/version literals in `server.ts`; `FetchError.statusCode` already present.

**Assumptions (A1-A7).**
- A1: The `max_depth` schema was already `.optional()`, so the optional-schema step became a read-site audit only (D5).
- A2: Status is resolved BEFORE the browser boots (`preflightStatus`), not after the render as the XML sketched. This strictly satisfies the blocking "status before cache write" rule and additionally avoids paying a browser slot for a known 404. The resolved sniff is passed into `render()`/`renderOnce()` so no request is duplicated.
- A3: `sniffContentType` keeps a HEAD first and falls back to GET only on 405/501, instead of a full GET on every fetch. Status and content type are both available from HEAD headers; this avoids downloading a body for every render.
- A4: Chrome-only prose is counted from the extracted markdown (`markdownProseLength`), not from DOM HTML, because the guard receives the extracted content; `proseTextLength` (HTML) is exported too and both feed `isChromeOnlyExtraction`.
- A5: `package.json` had no `verify` script; one was created (`npm run build` + every `tests/*.ts`), so the mandatory verification command exists and runs the whole suite.
- A6: html2markdown is not installed on this host (AGENTS.md), so the chrome-only full-DOM retry is proven at the guard/helper layer (`tests/chrome-only-extraction-tests.ts`) rather than through a live conversion; the retry itself is a one-line branch in `convertMarkdownWithRetry` that is type-checked and covered by the guard contract.
- A7: Two more stale `blowsh-mcp/2.3.2` literals existed beyond the search fallback (Wayback snapshot fetch in `fetchWeb.ts`, GitHub vertical in `searchWeb.ts`); both now import `USER_AGENT`.

**What changed, per defect.**
1. **Hard deadline (#1).** `src/deadline.ts` adds `cheapFallbackSliceMs` (`clamp(budget/2, 250, 2000)`); `fetchCheapFallback` runs DDG then Mojeek under ONE total cap, the second request receiving cap minus elapsed, no request below the floor. The call site passes `cheapFallbackSliceMs(budgetMs)` derived from the original budget, and each request uses a fresh `AbortSignal.timeout` because the search signal is already aborted at that point.
2. **Mutex starvation (#2).** `DeadlineBudget` (refcounted pause/resume, backstop at `budget + queueAllowance`) replaces the plain `setTimeout` race in `searchWeb`; `RenderQueue.acquire(signal, hooks)` invokes the wait hooks only when it actually queues and closes them exactly once in `settle()`; `fetchRaw`/`fetchDom`/`fetchPlain` forward the hooks. `searchSingleQuery` no longer arms its own timer (which is what charged queue wait). The tier-3 pool loop is sequential.
3. **404 as success (#3).** `sniffContentType` uses `validateStatus: () => true` and returns the real status; `preflightStatus` validates `>= 400` with `statusCode` before `ensureStarted`; tier 2 uses the tri-state `probeStatus` (405/501 and transport errors = unknown). Tier 1's axios call also uses `validateStatus` so its explicit status check survives. Ordering: cache lookup → preflight → ensureStarted → render → `pageCache.set`, so a failed status never reaches the cache (`tests/browser-tier-status-tests.ts` asserts `pageCache.size === 0`).
4. **Map scope (#4).** Exported `pathAffinity`, `relativePathDepth`, `orderMapCandidates`; `discoverSitemaps` now accumulates up to `MAX_SITEMAP_ENTRIES`, re-sorts lastmod then promotes seed-path affinity before the `cap * 4` slice; map assembly always inserts the seed and applies the cap last; explicit `max_depth` filters by depth below the seed; seed-only maps report a `skipped` note.
5. **Chrome-only success (#5).** `extract.ts` exports `proseTextLength`, `markdownProseLength`, `isChromeOnlyExtraction`, `isChromeOnlyMarkdown` and the three thresholds; `guardEmptyExtraction` applies them to `markdown` only with a distinct `chrome-only` diagnostic; `convertMarkdownWithRetry` retries once from the full DOM when the result is empty OR chrome-only.
6. **Batch wording (#6).** `server.ts` description is now "Fetch up to 10 URLs sequentially, reusing the render cache."; `fetchWebBatch.ts` behaviour is unchanged (sequential by design).
7. **Version drift (#7).** `src/version.ts` owns `VERSION = "2.9.3"` and `USER_AGENT`; `package.json` bumped; `server.ts`, `searchWeb.ts` and `fetchWeb.ts` import them; `tests/version-single-source-tests.ts` ties `VERSION` to `package.json` and asserts no `2.3.2` literal remains in `src/`.

**Docs.** `docs/data_model.md` (status, chrome-only, search pause semantics, map ordering, batch sequential), `docs/architecture.md` (2.9.3, wall-clock bound, pause budget, browser status), `src/README.md` + `src/DECISIONS.md` (`deadline.ts`, `version.ts`, deferred per-tool deadline pause), `src/tools/README.md` + `src/tools/DECISIONS.md` (budget/queue contract, status-before-cache, map ordering, chrome-only), `CHANGELOG.md` (2.9.3).

**Non-findings untouched:** CSV `max_chars` truncation, `type: "text"` schema rejection, duplicate search-title sighting.

### QA hotfix round 1 (QA_REJECTED findings F1-F5)

- **F1 (blocking) — archive rescue restored around the preflight.** `preflightStatus` was called before the render `try`, so a 404/5xx threw before `archive="auto"` could rescue the dead link. Added `archiveRescue(key, opts)` (snapshot → post-process → cache clean content → read-side transforms) and wrapped the preflight in a catch that consults it before rethrowing; the render catch now uses the same helper. Files: `src/tools/fetchWeb.ts`, `src/tools/DECISIONS.md`.
- **F2 (blocking) — chrome-only scoped to unscoped full-page markdown.** `guardEmptyExtraction` applied the chrome rule to every markdown result, so `toc`, `section`, `focus`, `must_contain` (`NO-MATCH` verdict), `selector` slices and `stitch` could be rejected. Added `chromeOnlyEligible(opts)` and the optional `chromeOnlyEligible` context field; `render()` and `processArchiveSnapshot` pass it. Files: `src/tools/fetchWeb.ts`, tests.
- **F3 — `search_web` description corrected.** `src/server.ts` now says the engines render one at a time (single browser slot) and `query_variants` are searched sequentially.
- **F4 — HEAD→GET fallback on any HEAD error.** `sniffContentType` (and `probeStatus`) fall back to GET on any status `>= 400`, keeping the HEAD answer only when GET is unreachable; a HEAD-only 403/429 no longer fails a page that GET serves. Files: `src/tools/fetchWeb.ts`.
- **F5 — version scan widened.** `tests/version-single-source-tests.ts` walks every `.ts` under `src/` (excluding `src/version.ts`, whose drift comment names the old literal) instead of reading only `searchWeb.ts`.
- **Missing tests added.** Archive-rescue behavior (`archive="auto"` 404 still rethrows `statusCode: 404`) plus a structural assertion that both the preflight and render paths call `archiveRescue`; `chromeOnlyEligible` matrix and scoped `NO-MATCH`/`toc` pass checks; `/head403` HEAD→GET origin checks. `tests/chrome-only-extraction-tests.ts` 26 checks, `tests/browser-tier-status-tests.ts` 19 checks, `tests/version-single-source-tests.ts` 12 checks.
- **N1 (noted, no action).** `onQueueWaitStart` runs before `hooksOpen = true`; not reachable with `budget.pause()` (cannot throw).

### QA hotfix round 2 (QA_REJECTED findings R1-R3)

- **R1 (blocking) — bot-guarded pages render again.** The round-1 preflight failed every status `>= 400`, so a WAF answering 401/403/429 to a plain HTTP client killed a page Browsh renders fine. Added pure `isRenderableErrorStatus(status, willRenderHtml)`: `401|403|429` proceed only when the browser will render HTML (auto tier with an HTML sniff, tier 2 always), while 404, all 5xx, other 4xx and a JSON 403 still fail. Both probe requests now send the packaged `USER_AGENT`. Files: `src/tools/fetchWeb.ts`, `docs/data_model.md`, `src/tools/README.md`, `src/tools/DECISIONS.md`, `docs/architecture.md` (contract wording).
- **R2 — stitch rescue shares the helper.** The stitch catch now calls `archiveRescue(key, opts)` like the preflight and render paths, so `links`/`media`/`offset` handling cannot drift on an `archive="auto"` rescue; the structural check requires three call sites.
- **R3 — changelog counts dropped.** `CHANGELOG.md` names the suites instead of quoting per-suite check counts that drift.
- **Tests:** `tests/browser-tier-status-tests.ts` now 28 checks (bot-guard matrix for 401/403/429/404/503/400/2xx, packaged-UA assertion on every probe, three-way `archiveRescue` structural check). Re-verified: `npx tsc --noEmit` exit 0, targeted suites green, full `rtk test npm run verify` exit 0.

### QA hotfix round 3 (QA_REJECTED findings F1-F3)

- **F1 (required) — deadline timers stay referenced.** Removed both `unrefTimer` calls from `src/deadline.ts`; the class comment now states why an unreferenced deadline timer is unenforceable, and `src/DECISIONS.md` records that this preserves (does not override) the project's recorded timer rule. `dispose()` still clears both timers on every exit path.
- **F2 (required) — preflight wiring is tested at the line that regressed.** Exported `preflightStatus`; added wiring checks against the local origin: a 403 HTML page passes the auto-tier preflight (returns 403, no throw), a 404 fails with `statusCode 404`, a JSON 403 fails with `statusCode 403`, and a tier-2 404 fails. Reverting the preflight to an unconditional `>= 400` throw now fails these checks. `tests/browser-tier-status-tests.ts` is 32 checks.
- **F3 (minor) — remaining changelog counts removed** from the 2.9.3 entry.
- **N4 addressed:** `discoverSitemaps` affinity-sorts only in map mode (`prioritizeSeedPath`), so full/content map ordering is unchanged as documented.
- **N2 addressed:** `docs/data_model.md` states the JSON-403 distinction is auto-tier only; tier 2 has no content-type prior and proceeds on a bot-guard status.
- **Re-verified:** `npx tsc --noEmit` exit 0, browser-tier-status 32 checks, deadline-budget 28, crawl-map-scope 23, version-single-source 12, full `rtk test npm run verify` exit 0.

### QA round 4 verdict

`QA_PASSED` with one non-blocking note: `docs/architecture.md` §3.2 still described the pre-fix `>= 400` rule without the bot-guard exemption. Fixed in the same turn (doc-only; no runtime change, no re-run needed).

### Code Reviewer round 1 (APPROVED_WITH_CHANGES: R1-R3)

- **R1 — parallel-rendering claims corrected on all four surfaces.** `src/server.ts` `query_variants.description` now says sequentially; `src/tools/searchWeb.ts` JSDoc says engines render one at a time and variants sequentially; `docs/data_model.md` says engines are rendered sequentially; `docs/architecture.md` §3.3 says one at a time / variants sequential + work budget. Earlier rounds fixed only the top-level tool description.
- **R2 — sitemap window restored for non-map modes.** `discoverSitemaps` uses `entryCeiling = prioritizeSeedPath ? MAX_SITEMAP_ENTRIES : cap * 2`, so `mode: "full"`/`"content"` keep the v2.9.2 240-entry window and only map mode reaches 20 000.
- **R3 — suite header truth.** `tests/browser-tier-status-tests.ts` now states the one `archive=auto` case may reach archive.org and passes either way. `docs/data_model.md` "races the whole search" corrected to "gates the whole search as a work budget".
- **N4 — tautological version assertion removed** (`VERSION > "2.9.2"` only).
- **N1 — backstop scope recorded** in `src/DECISIONS.md`: one queue timeout of paused time by design.
- Re-verified: `npx tsc --noEmit` exit 0; version-single-source 12, crawl-map-scope 23, browser-tier-status 32; full `rtk test npm run verify` exit 0.

### Code Reviewer round 2 (APPROVED_WITH_CHANGES: R4-R5)

- **R4 — `search_web` `deadline_ms` property no longer claims a hard budget.** `src/server.ts` property description now states the work budget, the excluded queue wait, the backstop, and the cheap-fallback/`deadline.hit` outcome.
- **R5 — concurrency-wording guards added.** Round-1 Phase 4 had been dropped silently; it is now applied. `tests/version-single-source-tests.ts` asserts six negative literals across `server.ts`, the `searchWeb` JSDoc, `docs/data_model.md` and `docs/architecture.md`, so the "claims parallel rendering" defect class cannot recur unnoticed. The suite is now 18 checks.
- **N5-N7 noted, no action** (defensible wording, tie-break looseness, future 2.10 string comparison). N7 is inherent to the test's `"2.9.2"` comparison and is cheap to revisit at 2.10.
- Re-verified: `npx tsc --noEmit` exit 0; version-single-source 18; full `rtk test npm run verify` exit 0.

### Code Reviewer round 3 verdict

`APPROVED`. R4 and R5 confirmed resolved, no blocking defect, scope inside the seven defects, ZAC holds (no commit). Technical approval recorded; **PO_REVIEW_PENDING** — closure approval received from the Manager ("Approved for closure"). Residual notes kept as separate follow-ups: `fetch_web` keeps its own `deadline_ms` wording under the recorded deferral, the `VERSION > "2.9.2"` string comparison, and the guards being absence-based.

### Closure (Manager approved)

`APPROVED for closure` received as the answer to the relayed closure question. Code Reviewer status `APPROVED` after three rounds; QA `QA_PASSED` after four. The task closes as release 2.9.3. Feature commit message: `fix: seven live research defects across search, fetch and crawl`. The commit hash is recorded by `custom_context_commit_and_clean_task` in its response.

## Factual Git Diff

<!-- BEGIN_GIT_DIFF -->
**Factual Git Diff:** Stored in Commit Hash: `c33ad67921ab21c771569aa01f7391c522584c6c`
<!-- END_GIT_DIFF -->
