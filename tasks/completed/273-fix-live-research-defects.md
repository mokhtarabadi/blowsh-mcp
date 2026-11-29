# Task 273: Fix five live deep-research defects (deadline, mutex starvation, 404, map scope, empty success)

**File:** `tasks/qa/273-fix-live-research-defects.md`
**Source:** manager
**Type:** bug
**Status:** in-progress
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

`APPROVED`. R4 and R5 confirmed resolved, no blocking defect, scope inside the seven defects, ZAC holds (no commit). Technical approval recorded; closure awaits the Manager's explicit approval phrase. Residual notes kept as separate follow-ups: `fetch_web` keeps its own `deadline_ms` wording under the recorded deferral, the `VERSION > "2.9.2"` string comparison, and the guards being absence-based.

## Factual Git Diff

<!-- BEGIN_GIT_DIFF -->
```diff
diff --git a/CHANGELOG.md b/CHANGELOG.md
index 6cedc2e..9311e62 100644
--- a/CHANGELOG.md
+++ b/CHANGELOG.md
@@ -1,5 +1,20 @@
 # Changelog

+## [2.9.3] - 2026-11-29
+
+### Fixed
+
+- `search_web` no longer charges render-queue wait to the caller's budget. `src/deadline.ts` adds `DeadlineBudget`, a refcounted pause/resume work budget wired to `RenderQueue.acquire` through `QueueWaitHooks`, with a never-paused backstop at `budget + BROWSH_QUEUE_TIMEOUT_MS`. Six parallel searches at `deadline_ms: 6000` no longer fail while queued, and the tier-3 consensus pool renders sequentially so one search holds one queue place. Regression coverage in `tests/deadline-budget-tests.ts`, `tests/render-queue-pause-tests.ts` and `tests/search-timeout-hardening-tests.ts`.
+- The post-expiry cheap search fallback is bounded by ONE total cap, `cheapFallbackSliceMs(budget) = clamp(budget/2, 250, 2000)` ms, instead of two 8 s timeouts running past the deadline: a 1500 ms budget can no longer return after 6.5 s.
+- A browser-tier HTTP 404/5xx is a failed fetch. `sniffContentType` accepts every status instead of throwing, `preflightStatus` resolves and validates the status before the browser boots, and the failure carries `statusCode`; tier 2 uses a tri-state HEAD probe. A bot-guard status (`401|403|429`) on HTML proceeds to the browser so `detectGuard` can report it, and both probes send the packaged `User-Agent`. The check precedes every cache write, so a rendered error page is never `ok: true` or cached as success. Regression coverage in `tests/browser-tier-status-tests.ts`.
+- `crawl_web` map mode is seed-path-scoped. The seed is always the first entry, candidates are ordered by path affinity then depth then sitemap order before the 120 cap, sitemap discovery promotes seed-path entries, and an explicit `max_depth` limits the map to that path depth below the seed (omitted = unlimited). Regression coverage in `tests/crawl-map-scope-tests.ts`.
+- Chrome-only markdown extraction (large DOM, short content, almost no prose) now throws `empty.extraction` after one full-DOM retry instead of returning nav/banner text as `ok: true`. `html` stays exempt and scoped/collapsed markdown modes are exempt via `chromeOnlyEligible`. Regression coverage in `tests/chrome-only-extraction-tests.ts`.
+- `fetch_web_batch` is described as fetching sequentially (it always did; every render shares one browser slot), and the stale `blowsh-mcp/2.3.2` fallback `User-Agent` is replaced by `USER_AGENT` from the new `src/version.ts`, whose `VERSION` is tied to `package.json` by `tests/version-single-source-tests.ts`.
+
+### Added
+
+- `npm run verify` runs the TypeScript build plus every `tests/*.ts` suite.
+
 ## [2.9.2] - 2026-11-26

 ### Fixed
diff --git a/docs/architecture.md b/docs/architecture.md
index 051fc57..360d802 100644
--- a/docs/architecture.md
+++ b/docs/architecture.md
@@ -38,7 +38,7 @@ blowsh-mcp/
 [MCP Client / AI Agent]
       │  JSON-RPC (stdio)
       ▼
-[MCP Server: blowsh-mcp 2.9.2]
+[MCP Server: blowsh-mcp 2.9.3]
    ├─ tools: fetch_web, search_web, crawl_web, extract_links, fetch_web_batch
    ├─ assertSafeUrl()  ──►  SSRF blocklist (private/loopback/link-local)
    ├─ pageCache (TTL)  ──►  repeated calls served without re-render
@@ -56,7 +56,7 @@ blowsh-mcp/

 ### 3.1. MCP Server (`src/server.ts`)

-- Registers five tools (SDK 1.30 `ToolSchema`) — `fetch_web`, `search_web`, `crawl_web`, `extract_links`, `fetch_web_batch` — validates args with zod 4, routes to `src/tools/*`, wraps errors into `isError: true` responses. Reported version is 2.9.2 (matches package.json).
+- Registers five tools (SDK 1.30 `ToolSchema`) — `fetch_web`, `search_web`, `crawl_web`, `extract_links`, `fetch_web_batch` — validates args with zod 4, routes to `src/tools/*`, wraps errors into `isError: true` responses. The reported version comes from `src/version.ts` and is 2.9.3 (matches package.json).
 - Transport: `StdioServerTransport` (line-delimited JSON-RPC).
 - Lifecycle: graceful SIGINT/SIGTERM/exit shutdown → `browshManager.shutdown()`.

@@ -64,14 +64,16 @@ blowsh-mcp/

 - Lazy-starts `browsh --http-server-mode` once; health-probes `http://127.0.0.1:4333/` for readiness.
 - `fetchRaw(url, mode)` GETs `127.0.0.1:4333/<url>` with `X-Browsh-Raw-Mode`; translates HTTP failures into `FetchError` with status code.
-- Port/host are fixed by Browsh (not configurable). Request timeout configurable via `BROWSH_REQUEST_TIMEOUT_MS` (default 180000). A render's wait behind the mutex is bounded separately by `BROWSH_QUEUE_TIMEOUT_MS` (default 600000) and by the request's `AbortSignal`, so a queued render fails honestly instead of hanging; a waiter that gives up is skipped by `release()` so the slot is never handed to a settled promise. The queue lives in the exported `RenderQueue` class so this contract is testable without a browser. The four budgets form one ladder — `SEARCH_DEADLINE_MS` (900000) ≥ `BROWSH_QUEUE_TIMEOUT_MS` (600000) + `BROWSH_REQUEST_TIMEOUT_MS` (180000), and the queue funds two renders — asserted as an invariant in `tests/search-timeout-hardening-tests.ts` so raising one knob alone fails there instead of silently producing false timeouts.
-- **Session health (v2.1):** a mutex serializes all renders. Because the slot is single, a fan-out of N engines costs N serialized renders — the tier chain (Google → Startpage → 4-engine consensus pool) is therefore up to 6 renders per query, and `search_web` is bounded by one wall-clock budget (`deadline_ms` or `SEARCH_DEADLINE_MS`) whose expiry aborts the in-flight renders so a timed-out search stops holding the slot. Engines that answer with a bot-block page are remembered for `SEARCH_BLOCKED_ENGINE_TTL_MS` and skipped on later searches, while the breaker stays disarmed whenever every candidate is blocked. The process is recycled after `BROWSH_RECYCLE_REQUESTS` requests and killed after `BROWSH_IDLE_TIMEOUT_MS` idle (cache-mopped). Recycle/idle only fire in quiescent windows (`!isBusy && pending === 0` — `scheduleRecycle` defers via `setImmediate`) and tear down the whole process group (`detached: true` + negative-PID SIGTERM/SIGKILL) so orphaned Firefox child processes never hold the profile lock or block restarts. One-shot transport retry after a recycle.
+- Port/host are fixed by Browsh (not configurable). Request timeout configurable via `BROWSH_REQUEST_TIMEOUT_MS` (default 180000). A render's wait behind the mutex is bounded separately by `BROWSH_QUEUE_TIMEOUT_MS` (default 600000) and by the request's `AbortSignal`, so a queued render fails honestly instead of hanging; a waiter that gives up is skipped by `release()` so the slot is never handed to a settled promise. The queue lives in the exported `RenderQueue` class so this contract is testable without a browser. The budgets form one bound: a search's wall clock is at most `SEARCH_DEADLINE_MS` (900000) + `BROWSH_QUEUE_TIMEOUT_MS` (600000), enforced by the `DeadlineBudget` backstop, while a queued render still needs `BROWSH_QUEUE_TIMEOUT_MS + BROWSH_REQUEST_TIMEOUT_MS` (780000) to finish — asserted in `tests/search-timeout-hardening-tests.ts` and `tests/deadline-budget-tests.ts`.
+- **Pause-aware search budget (2.9.3):** `src/deadline.ts` exports `DeadlineBudget`, a work budget whose timer is paused while a render waits for the single slot. Queue wait is another caller's work, so searches that sat in the queue no longer consume their own `deadline_ms`; `RenderQueue.acquire` takes optional `QueueWaitHooks` that `searchWeb` maps to `pause()`/`resume()`. A separate, never-paused backstop at `budget + BROWSH_QUEUE_TIMEOUT_MS` guarantees termination.
+- **Session health (v2.1):** a mutex serializes all renders. Because the slot is single, a fan-out of N engines costs N serialized renders — the tier chain (Google → Startpage → 4-engine consensus pool) is therefore up to 6 renders per query, all sequential, and `search_web` runs under one budget (`deadline_ms` or `SEARCH_DEADLINE_MS`) whose expiry aborts the in-flight renders so a timed-out search stops holding the slot. Queue wait is excluded from that budget (2.9.3); the post-expiry cheap fallback is capped at `min(2000, budget/2)` ms. Engines that answer with a bot-block page are remembered for `SEARCH_BLOCKED_ENGINE_TTL_MS` and skipped on later searches, while the breaker stays disarmed whenever every candidate is blocked. The process is recycled after `BROWSH_RECYCLE_REQUESTS` requests and killed after `BROWSH_IDLE_TIMEOUT_MS` idle (cache-mopped). Recycle/idle only fire in quiescent windows (`!isBusy && pending === 0` — `scheduleRecycle` defers via `setImmediate`) and tear down the whole process group (`detached: true` + negative-PID SIGTERM/SIGKILL) so orphaned Firefox child processes never hold the profile lock or block restarts. One-shot transport retry after a recycle.
+- **Browser-tier status (2.9.3):** Browsh renders the body of a 404 with HTTP 200, so `fetch_web` resolves the real status before booting the browser — the content-type sniff for the auto tier, a tri-state HEAD probe for tier 2 (a HEAD error falls back to GET; unknown only when GET is unreachable) — and fails with `statusCode` on any `>= 400`, except a bot-guard status (`401|403|429`) that the browser will render as HTML, which proceeds so `detectGuard` can report it. The preflight failure runs through the same `archive="auto"` rescue as the render path, so dead-link resurrection still works. `src/extract.ts` also detects chrome-only markdown (large DOM, short content, little prose) as `empty.extraction`, scoped to unscoped full-page markdown.

 ### 3.3. Fetch Tools (`src/tools/`)

 - `fetchWeb`: plain (Browsh PLAIN), html (Browsh DOM), markdown (DOM + main-content extraction + html2markdown CLI), pdf (bypasses browser: SSRF-guarded direct download → `pdftotext`, size-capped via `PDF_MAX_BYTES`). Optional `selector` (CSS), `max_chars`, `wait_ms` (JS-settle polling until DOM stable) — ignored for `pdf`. v2.3.0 extras: `focus` (BM25-lite relevance filter, `focusFilter()` in extract.ts), `toc`/`section` (`extractToc`/`extractSectionHtml`), `must_contain` probe (`probeMustContain` → MATCH/NO-MATCH + excerpts), `archive` (Wayback availability fast path, one `api-error` retry, then SSRF-guarded CDX fallback for `archive=auto`/`only`), `stitch` (`fetchStitchedMarkdown` following `rel=next` up to 6 parts, same-host).
 - `extractPdf`: direct axios stream (SSRF-guarded, Content-Type + Content-Length + streaming size caps) piped through `pdftotext - -`; text-only caching.
-- `searchWeb`: Tiered keyless fallback chain — Google attempted first with robot-block detection; on clean results returns immediately (6x speedup); falls back to Startpage proxy second, and 4-engine consensus pool (Brave, Mojeek, Bing, DDG) third. Renders 4 engines (DDG, Bing, Brave, Mojeek) concurrently and merges by consensus (cross-engine agreement) rather than winner-takes-all; Brave/Mojeek parsers + `mergeResults()` + `queryCache` (intent-aware TTL). `page` (1-10) synthesizes engine offsets; DuckDuckGo Instant Answer API is probed first (graceful null on any failure), and optional `enrich` replaces top-3 snippets via cache-aware fetches. v2.3.0 adds `query_variants` (parallel, merged), `intent` (auto/web/code/paper/news/entity selects verticals: GitHub/Wikipedia/arXiv/HN via direct axios), `deadline_ms` (hard budget → `deadline.hit` error), and 4-engine + vertical fan-out.
+- `searchWeb`: Tiered keyless fallback chain — Google attempted first with robot-block detection; on clean results returns immediately (6x speedup); falls back to Startpage proxy second, and 4-engine consensus pool (Brave, Mojeek, Bing, DDG) third. Renders the pool engines (DDG, Bing, Brave, Mojeek) one at a time and merges by consensus (cross-engine agreement) rather than winner-takes-all; Brave/Mojeek parsers + `mergeResults()` + `queryCache` (intent-aware TTL). `page` (1-10) synthesizes engine offsets; DuckDuckGo Instant Answer API is probed first (graceful null on any failure), and optional `enrich` replaces top-3 snippets via cache-aware fetches. v2.3.0 adds `query_variants` (sequential, merged), `intent` (auto/web/code/paper/news/entity selects verticals: GitHub/Wikipedia/arXiv/HN via direct axios), `deadline_ms` (work budget that excludes queue wait → `deadline.hit` error), and 4-engine + vertical fan-out.
 - `crawlWeb`: sitemap-aware crawl — `discoverSitemaps()` (robots.txt + sitemap.xml over axios, `parseSitemapXml`), frontier best-first (`scoreCandidate` BM25-lite over anchor+path), Governor pacing (dwell variance + crawl-delay + exponential backoff on 429), `effectiveExcludes`/`scopeAllowed` globs, robots `fetchRobots`/`isAllowed`, disk-backed resume tokens (`blowsh-crawl-resumes.json`, 30 min TTL, atomic rename) and `since_last` fingerprint file, `qualityScore`/`contentKind` heuristics, budgets (`max_pages`/`max_total_chars`/`deadline_s`), stop reasons.
 - `extractLinks`: parses `a[href]` from rendered DOM; absolute URL resolution; non-web protocols skipped.
 - `fetchWebBatch`: up to 10 URLs sequentially; per-URL `{url, ok, content|error}` — never fails wholesale.
@@ -98,7 +100,7 @@ blowsh-mcp/
 ## 6. Deployment & Infrastructure

 - **Provider:** Any server with Docker; runs completely offline-of-host once the image is pulled.
-- **Distribution:** Prebuilt image on GitHub Container Registry — `ghcr.io/mokhtarabadi/blowsh-mcp:latest` (also tagged `2.9.2`, branch, semver, and `sha-<sha>`). Pull with `docker pull ghcr.io/mokhtarabadi/blowsh-mcp:latest`.
+- **Distribution:** Prebuilt image on GitHub Container Registry — `ghcr.io/mokhtarabadi/blowsh-mcp:latest` (also tagged `2.9.3`, branch, semver, and `sha-<sha>`). Pull with `docker pull ghcr.io/mokhtarabadi/blowsh-mcp:latest`.
 - **CI/CD:** GitHub Actions (`.github/workflows/docker-publish.yml`) builds the Dockerfile and pushes to ghcr on `main` pushes and `v*` tags, with a container smoke test (MCP initialize → tools/list) before the run completes.
 - **Form factor:** MCP server over stdio by default (no listening port). Optional singleton modes share one supervised instance: streamable HTTP (`MCP_TRANSPORT=http`, default 127.0.0.1:8107) and legacy SSE (`MCP_TRANSPORT=sse`, default 127.0.0.1:8108). The Browsh HTTP port stays container-private.

diff --git a/docs/data_model.md b/docs/data_model.md
index d26d203..c817efd 100644
--- a/docs/data_model.md
+++ b/docs/data_model.md
@@ -50,6 +50,8 @@ size-capped via `PDF_MAX_BYTES`, default 20 MB) and piped through `pdftotext`.
 - `archive="auto"` → on hard failure (404/paywall/timeout/network/empty extraction) serves a Wayback snapshot labeled `> [archive snapshot from YYYY-MM-DD via Wayback Machine ...]`. The availability API is the fast path; an `api-error` payload or transport failure is retried once, then the CDX API is queried with `filter=statuscode:200&limit=1`. When no snapshot exists the original error is rethrown unchanged (miss class logged to stderr: `no snapshot available | snapshot fetch failed | api-error`); `deadline.hit` expiry is NOT rescued (not a hard failure); `archive="only"` goes straight to Wayback and throws `archive.stale` only on a genuine miss.
 - `stitch=true` → follows `rel=next` up to 6 parts / 48k chars, returns stitched markdown with `*(part N)*` markers; same-host only.
 - `deadline_ms` → hard budget 500-1800000ms; on expiry throws `deadline.hit: fetch timed out after ...` with stable code.
+- **HTTP status** → a status `>= 400` fails the fetch with `statusCode` set, on the HTTP tier and on the browser tier, EXCEPT a bot-guard status (`401|403|429`) on an HTML response in the auto tier: those proceed to the browser so `detectGuard` can report them, and a JSON 403 still fails. (`tier: "2"` has no content-type prior and proceeds on a bot-guard status.) Browsh renders a 404 body with HTTP 200, so the status is resolved (content-type sniff, or a HEAD probe when the sniff is skipped) before the browser boots and before anything is cached — a rendered error page is never `ok: true`.
+- **Chrome-only markdown** → a large rendered DOM (`>= 5000` chars) whose extracted markdown is short (`< 1200` chars) and almost entirely link/banner chrome (`< 200` prose chars) throws `empty.extraction` after exactly one full-DOM retry. `type: "html"` is exempt (its payload is markup) and `type: "plain"` has no DOM to measure.
 - `tier="auto"|"1"|"2"` → `auto` (default, HTTP first → browser escalate), `1` HTTP-only, `2` browser-direct (skip sniff, always Browsh).
 - `links=false` → strips `[text](url)` → `text` (saves ~30% tokens); `media=false` strips `![alt](url)` and `<img>`.
 - `since_last=true` → fingerprint check (`blowsh-fetch-fingerprints.json`); unchanged → `unchanged since last fetch (fingerprint age)` one-liner; changed → `> [changed since last fetch — …]` banner.
@@ -65,11 +67,11 @@ size-capped via `PDF_MAX_BYTES`, default 20 MB) and piped through `pdftotext`.
 | `max_results`    | integer | no      | 1..30, default 10 |
 | `page`           | integer | no      | 1..10, default 1 |
 | `enrich`         | boolean | no      | default false; top-3 snippets replaced with fetched markdown |
-| `query_variants` | string[] | no     | max 2 alternate formulations, searched in parallel, merged |
+| `query_variants` | string[] | no     | max 2 alternate formulations, searched sequentially, merged |
 | `intent`         | `"auto"|"web"|"code"|"paper"|"news"|"entity"` | no | default auto (detects) — code adds GitHub, paper arXiv, news HN, entity Wikipedia |
-| `deadline_ms`    | integer | no      | 500..1_800_000, hard budget. Defaults to `SEARCH_DEADLINE_MS` (900000) when omitted; on expiry in-flight renders are aborted and the call throws `deadline.hit` (after trying cheap-fallback partials), never an unbounded hang |
+| `deadline_ms`    | integer | no      | 500..1_800_000, work budget. Defaults to `SEARCH_DEADLINE_MS` (900000) when omitted; time spent waiting for the render slot is excluded (paused), a never-paused budget expires at `deadline_ms`, and the backstop bounds the wall clock at `deadline_ms + BROWSH_QUEUE_TIMEOUT_MS`. On expiry in-flight renders are aborted and the call throws `deadline.hit` (after one bounded cheap-fallback attempt), never an unbounded hang |

-Notes: `page` synthesizes engine-specific offsets (Google/Startpage/Bing/Brave/Mojeek 10/page, DDG 20/page). Tiered fallback chain: Google attempted first with robot-block detection and short-circuits on clean results; Startpage proxy second; 4-engine consensus pool (Brave, Mojeek, Bing, DDG) third. Blocked renders resolve to empty so the chain moves on. Every render goes through one serialized browser slot; a queued render is bounded by `BROWSH_QUEUE_TIMEOUT_MS` (default 600000) and by the request's abort signal, so a slow queue fails honestly instead of hanging. An engine whose page matched the block detector is remembered as blocked for `SEARCH_BLOCKED_ENGINE_TTL_MS` (default 600000) and skipped on later searches while another candidate remains untried. Brave/Mojeek add coverage beyond DDG/Bing. When DDG's Instant Answer API returns an abstract, a synthetic result with `url: ""` and `title: "Instant Answer"` is prepended; it counts toward `max_results`. `enrich: true` is best-effort — a failed enrichment fetch keeps the original snippet, and the phase is clamped to the remaining search budget. `query_variants` are searched in parallel (up to 3 queries including base) and merged with dedup (flat array, backwards compatible). `intent` selects verticals (code→GitHub, paper→arXiv, news→HN Algolia, entity→Wikipedia opensearch) fetched via direct axios (no Browsh). `deadline_ms` races the whole search; on expiry throws `deadline.hit`. Precedence rule: deadline expiry with zero data returns cheap-fallback partials when available, else throws `deadline.hit` — never a bare `[]`. An aborted engine under a fired global deadline is a deadline signal, not an ordinary empty set; a per-query `deadline.hit` propagates through `query_variants` instead of being swallowed. An empty organic result set with no deadline fired stays terminal success `[]`.
+Notes: `deadline_ms` is a **work** budget: the timer is paused while a render waits for the single browser slot, because that wait is another caller's work, so queued parallel searches no longer fail on each other. A never-paused budget expires at its own value; the backstop timer bounds total wall clock at `deadline_ms + BROWSH_QUEUE_TIMEOUT_MS`. The post-expiry cheap fallback (DDG-html + Mojeek over plain HTTP) spends ONE total cap of `min(2000, floor(budget/2))` ms with a 250 ms floor, so a 1500 ms budget can no longer return after 6.5 s. `page` synthesizes engine-specific offsets (Google/Startpage/Bing/Brave/Mojeek 10/page, DDG 20/page). Tiered fallback chain: Google attempted first with robot-block detection and short-circuits on clean results; Startpage proxy second; 4-engine consensus pool (Brave, Mojeek, Bing, DDG) third, rendered **sequentially** so one search holds at most one place in the queue. Blocked renders resolve to empty so the chain moves on. Every render goes through one serialized browser slot; a queued render is bounded by `BROWSH_QUEUE_TIMEOUT_MS` (default 600000) and by the request's abort signal, so a slow queue fails honestly instead of hanging. An engine whose page matched the block detector is remembered as blocked for `SEARCH_BLOCKED_ENGINE_TTL_MS` (default 600000) and skipped on later searches while another candidate remains untried. Brave/Mojeek add coverage beyond DDG/Bing. When DDG's Instant Answer API returns an abstract, a synthetic result with `url: ""` and `title: "Instant Answer"` is prepended; it counts toward `max_results`. `enrich: true` is best-effort — a failed enrichment fetch keeps the original snippet, and the phase is clamped to the remaining search budget. `query_variants` are searched sequentially (up to 3 queries including base) and merged with dedup (flat array, backwards compatible). `intent` selects verticals (code→GitHub, paper→arXiv, news→HN Algolia, entity→Wikipedia opensearch) fetched via direct axios (no Browsh). `deadline_ms` gates the whole search as a work budget; on expiry throws `deadline.hit`. Precedence rule: deadline expiry with zero data returns cheap-fallback partials when available, else throws `deadline.hit` — never a bare `[]`. An aborted engine under a fired global deadline is a deadline signal, not an ordinary empty set; a per-query `deadline.hit` propagates through `query_variants` instead of being swallowed. An empty organic result set with no deadline fired stays terminal success `[]`.

 **Output** `text` = pretty-printed JSON array:

@@ -82,7 +84,7 @@ Notes: `page` synthesizes engine-specific offsets (Google/Startpage/Bing/Brave/M
 Each result carries `fetched_at` (UTC epoch milliseconds, per `docs/conventions.md`)
 so consumers can assess staleness. The synthetic Instant Answer result uses the
 same field with `url: ""` — consumers MUST accept an empty `url` (it still counts
-toward `max_results`). Engines are rendered concurrently and merged by consensus; an empty organic result set is
+toward `max_results`). Engines are rendered sequentially and merged by consensus; an empty organic result set is
 terminal success `[]`. Query cache (intent-aware TTL) dedups repeats.

 ### 3. `crawl_web`
@@ -95,7 +97,7 @@ terminal success `[]`. Query cache (intent-aware TTL) dedups repeats.
 | `mode`           | `"full"|"map"|"content"` | no | default full (sitemap map + content) |
 | `focus`          | string    | no       | BM25-lite topic — ranks frontier and filters pages (seed included: a non-matching seed is skipped as `focus filtered (no match)`) |
 | `max_pages`      | integer   | no       | 1..200, default 10 |
-| `max_depth`      | integer   | no       | 0..10, default 2 (0=seed only) |
+| `max_depth`      | integer   | no       | 0..10. full/content: default 2 (0=seed only). map: no default = unlimited inventory; when set, limits the map to that path depth below the seed path |
 | `max_total_chars`| integer   | no       | 4000..500_000, default 60_000 |
 | `per_page_max`   | integer   | no       | 400..40_000, default 8_000 |
 | `include_paths`  | string[]  | no       | globs to include (e.g. ["/docs/*"]) |
@@ -127,6 +129,8 @@ terminal success `[]`. Query cache (intent-aware TTL) dedups repeats.

 `stop` values: `FrontierEmpty` (done), `MaxPages`, `CharBudget`, `DepthLimit`, `Deadline`, `ThrottledOut`, `Cancelled`. `resume` is non-null when stopped early with remaining queue (30 min TTL, file at `os.tmpdir()/blowsh-crawl-resumes.json`). `since_last` uses fingerprint file `blowsh-crawl-fingerprints.json` (<24h). Quality 0-1 (length + headings/code/table heuristics); kind `Article|Listing|Docs|Table|Page`.

+**Map ordering.** `mode: "map"` is seed-path-scoped, not a host inventory in sitemap order. The seed is always the first entry (even when the sitemap never listed it), then candidates are ordered by path affinity (same path, then under the seed path, then same host), then by depth below the seed, then by original sitemap order; the 120-entry cap is applied last. An explicit `max_depth` limits the map to that many path segments below the seed path (so `max_depth: 0` returns the seed only); omitted, the whole sitemap inventory is eligible.
+
 ### 4. `extract_links`

 **Input**
@@ -158,7 +162,7 @@ Internal de-duplication applied; `javascript:`/`mailto:`/`tel:`/`data:`/`blob:`/
 | `wait_ms`   | integer          | no      |  |
 | `deadline_ms` | integer        | no      | 500..1_800_000 per-item budget; slow items fail fast with `ok:false` |

-Batch supports only these fields — `focus/toc/section/must_contain/archive/stitch/tier/links/media/since_last/offset` stay single-fetch-only by contract. Render transport timeouts carry a transient-retry hint with URL attribution.
+Batch supports only these fields — `focus/toc/section/must_contain/archive/stitch/tier/links/media/since_last/offset` stay single-fetch-only by contract. URLs are fetched **sequentially** (every render shares one browser slot, so concurrency would only stack queue waiters) and the render cache is reused between items. Render transport timeouts carry a transient-retry hint with URL attribution.

 **Output** `text` = pretty-printed JSON array, per-URL result (a single bad URL never fails the batch):

diff --git a/package.json b/package.json
index 3c2e18b..b5f15a2 100644
--- a/package.json
+++ b/package.json
@@ -1,6 +1,6 @@
 {
   "name": "blowsh-mcp",
-  "version": "2.9.2",
+  "version": "2.9.3",
   "description": "An MCP server exposing Browsh (the JavaScript-capable terminal browser) to AIs and agents over the Model Context Protocol.",
   "author": "Mohammad Reza Mokhtarabadi <mmokhtarabadi@gmail.com>",
   "license": "MIT",
@@ -10,6 +10,7 @@
     "build": "tsc",
     "start": "node dist/server.js",
     "dev": "tsx src/server.ts",
+    "verify": "npm run build && for f in tests/*.ts; do echo \"== $f\"; tsx \"$f\" || exit 1; done",
     "prepare": "npm run build"
   },
   "dependencies": {
diff --git a/src/DECISIONS.md b/src/DECISIONS.md
index f352ece..0e64a64 100644
--- a/src/DECISIONS.md
+++ b/src/DECISIONS.md
@@ -155,3 +155,19 @@ Sibling of `src/README.md`. Tool-level records live in `src/tools/DECISIONS.md`.
 **Consequences.** Firefox WebRTC cannot expose the host public IP or local/private interface addresses, while HTTP and SOCKS5 proxy routing plus the `127.0.0.1:4333` control channel remain intact. Sites that require real-time media lose WebRTC, which is the intended secure default for Browsh.

 **Rollback.** Remove the WebRTC preference block and its regression tests, rebuild the image, and reset the affected profile volume if old Firefox state must be discarded.
+
+## 2026-11-29 — `deadline.ts` and `version.ts` are the shared primitives
+
+**Context.** The search budget charged render-queue wait to the waiting caller, and the cheap fallback answered with a stale `User-Agent` (`2.3.2`) while the package was `2.9.2`.
+
+**Decision.** `src/deadline.ts` owns `DeadlineBudget` (pause/resume, refcounted, backstop timer) and `cheapFallbackSliceMs` (`clamp(budget/2, 250, 2000)`), so budget semantics and the post-expiry tail live in one place. `src/version.ts` owns `VERSION` and `USER_AGENT`; `server.ts` and every direct-axios call site import them, and `tests/version-single-source-tests.ts` ties `VERSION` to `package.json`.
+
+**Deferred (recorded, not changed here).** `fetch_web`, `fetch_web_batch` and `crawl_web` still charge queue wait to their own `deadline_ms`/`deadline_s`. The `QueueWaitHooks` surface is reusable for them; wiring it is a separate task because their deadlines are per-item or per-crawl and need their own acceptance tests.
+
+**Sequential tier-3 trade-off.** With one browser slot, sequential rendering costs no wall-clock throughput and buys exact per-search budget accounting plus queue depth 1. If a future backend supports multiple slots, this choice must be revisited.
+
+**Backstop funds one queue wait, by design.** The never-paused backstop is `budget + BROWSH_QUEUE_TIMEOUT_MS`, so it covers one full queue timeout rather than the sum of up to six sequential waits. A search that sits out several long waits can therefore be cut short after the backstop; the alternative is an unbounded wall clock. This is accepted: the queue timeout is 10 minutes by default and a single search cannot legitimately wait it out repeatedly.
+
+**Deadline timers stay referenced.** Both `DeadlineBudget` timers are deliberately not `unref()`ed. The project already recorded that an unreferenced deadline timer can be starved of the event loop and turns the budget into a no-op; that rule is unchanged here. Without it the backstop cannot guarantee termination when a `resume()` is lost. `dispose()` clears both timers on every exit path, so a completed call still holds nothing.
+
+**Rollback.** Revert the two modules and their imports; the regression suites fail as the signal.
diff --git a/src/README.md b/src/README.md
index 0165c36..4867745 100644
--- a/src/README.md
+++ b/src/README.md
@@ -9,7 +9,9 @@ All runtime code for the blowsh-mcp MCP server (TypeScript 7 strict, NodeNext ES
 | `html2markdownManager.ts` | Spawn wrapper for the html2markdown CLI |
 | `ssrf.ts` | `assertSafeUrl` guard — must run before any URL reaches the network |
 | `cache.ts` | TTL in-memory render cache |
-| `extract.ts` | Main-content extraction, selector/toc/section/focus/must_contain/stitch |
+| `deadline.ts` | Pause-aware `DeadlineBudget` (work budget + queue-wait pause + backstop) and the bounded cheap-fallback slice |
+| `version.ts` | Single `VERSION` / `USER_AGENT` literal, tied to `package.json` by a drift test |
+| `extract.ts` | Main-content extraction, selector/toc/section/focus/must_contain/stitch, chrome-only detection |
 | `errors.ts` | `FetchError` + message formatting (never return error strings as success) |
 | `guard.ts` | Bot-guard detection + per-host verdict cache + fetch logging |
 | `proxyConfig.ts` | Resolve `PROXY_*` env, seed axios proxy env, write Firefox `user.js` into the redirected profile |
@@ -21,6 +23,8 @@ Proxy configuration is additive and runs after the SSRF guard. `proxyConfig.ts`

 `browshManager` owns one Browsh/Firefox child behind one FIFO mutex. An unexpected child exit is detected through the `exit`/`error` events (not `ChildProcess.killed`, which stays false on a self-exit), counted by the exported timer-free `CrashCircuit`, and answered by rejecting new renders during a cooldown plus quarantining the suspect profile. Intentional recycle, idle-kill, and shutdown null the process reference before killing, so they are never counted as crashes. Quarantine arms on `stormPending`, set only when a configured-size crash burst opens the circuit, so spaced crashes over a long uptime never move the profile; the lifetime `totalCrashes` field is observability only. `queuePressure` lets optional caller work shed itself instead of growing the queue.

+`deadline.ts` keeps the search budget honest under a single render slot: `DeadlineBudget` pauses while a render waits (`RenderQueue.acquire` reports the wait through `QueueWaitHooks`) and a never-paused backstop bounds total wall clock. `version.ts` is the only place the packaged version is written; `server.ts` and every direct-axios `User-Agent` import it.
+
 ### Orphan Firefox cleanup

 Group SIGTERM sweep of orphaned Firefox for the Browsh profile on teardown, spawn, and unexpected exit. Allowlist under /data or os.tmpdir at depth 3+. pkill TERM, wait 2 s, then KILL. pgrep gate before lock delete. Safe degrade on missing pkill/pgrep. Same sweep before spawn and on child exit.
diff --git a/src/browshManager.ts b/src/browshManager.ts
index 6995858..02c726a 100644
--- a/src/browshManager.ts
+++ b/src/browshManager.ts
@@ -132,6 +132,27 @@ export function resolveRenderTimeouts(env: NodeJS.ProcessEnv = process.env): {
   };
 }

+/**
+ * The queue-wait budget that actually runs for this process. Exported so a
+ * caller can hand it to its own `DeadlineBudget` as the extra wall-clock
+ * allowance a paused wait may legitimately consume — the queue refuses to make
+ * a waiter wait longer than this, so it is the honest upper bound on paused
+ * time.
+ */
+export const BROWSH_QUEUE_TIMEOUT_MS = resolveRenderTimeouts().queue;
+
+/**
+ * Hooks that bracket the time a render spends waiting for the single browser
+ * slot. They exist so a caller can stop charging its own deadline for time
+ * that belongs to another caller's render.
+ */
+export interface QueueWaitHooks {
+  /** Called immediately before the waiter starts waiting. */
+  onQueueWaitStart?: () => void;
+  /** Called exactly once when the wait ends, whether granted, timed out or aborted. */
+  onQueueWaitEnd?: () => void;
+}
+
 /**
  * Defaults for the browser crash circuit-breaker.
  *
@@ -256,7 +277,7 @@ export class RenderQueue {
    * expired — in which case the slot was never taken and nothing must be
    * released by the caller.
    */
-  acquire(signal?: AbortSignal): Promise<AcquireOutcome> {
+  acquire(signal?: AbortSignal, hooks?: QueueWaitHooks): Promise<AcquireOutcome> {
     if (signal?.aborted) {
       return Promise.resolve({ granted: false, reason: "aborted" });
     }
@@ -264,6 +285,16 @@ export class RenderQueue {
       this.busy = true;
       return Promise.resolve({ granted: true });
     }
+    // The slot is taken, so this call is about to wait. Bracket the wait only:
+    // an immediately-granted acquire must not pause a caller's budget.
+    let hooksOpen = false;
+    const closeHooks = (): void => {
+      if (!hooksOpen) return;
+      hooksOpen = false;
+      hooks?.onQueueWaitEnd?.();
+    };
+    hooks?.onQueueWaitStart?.();
+    hooksOpen = true;
     return new Promise<AcquireOutcome>((resolve) => {
       const waiter: Waiter = { resolve: () => undefined, aborted: false };
       let settled = false;
@@ -274,6 +305,9 @@ export class RenderQueue {
         settled = true;
         clearTimeout(timer);
         signal?.removeEventListener("abort", onAbort);
+        // The wait ends on every path (grant, timeout, abort), so the pause
+        // closes exactly once even when the queue budget or signal fires.
+        closeHooks();
         resolve(reason ? { granted, reason } : { granted });
       };

@@ -612,9 +646,9 @@ class BrowshManager {
    * Acquire the render slot. Delegates to the queue, which bounds the wait by
    * the caller's signal and the queue budget. See {@link RenderQueue.acquire}.
    */
-  private acquire(signal?: AbortSignal): Promise<AcquireOutcome> {
+  private acquire(signal?: AbortSignal, hooks?: QueueWaitHooks): Promise<AcquireOutcome> {
     console.error("[browshManager] acquire (busy=%s, waiting=%d)", this.queue.isBusy, this.queue.pending);
-    return this.queue.acquire(signal);
+    return this.queue.acquire(signal, hooks);
   }

   /** Release the render slot, handing control to the first live waiter. */
@@ -632,7 +666,8 @@ class BrowshManager {
   private async fetchRaw(
     url: string,
     mode: "PLAIN" | "DOM",
-    signal?: AbortSignal
+    signal?: AbortSignal,
+    hooks?: QueueWaitHooks
   ): Promise<string> {
     // Reject before queueing while the breaker is open. A queued render would
     // otherwise occupy the single slot only to discover the browser is down.
@@ -643,7 +678,7 @@ class BrowshManager {
         { url }
       );
     }
-    const outcome = await this.acquire(signal);
+    const outcome = await this.acquire(signal, hooks);
     if (!outcome.granted) {
       // The wait ended without the mutex: the request was aborted, or it sat
       // behind the mutex past the queue budget. No render was attempted and the
@@ -961,14 +996,14 @@ class BrowshManager {
   }

   /** Fetches JS-rendered plain text. */
-  async fetchPlain(url: string, signal?: AbortSignal): Promise<string> {
-    const raw = await this.fetchRaw(url, "PLAIN", signal);
+  async fetchPlain(url: string, signal?: AbortSignal, hooks?: QueueWaitHooks): Promise<string> {
+    const raw = await this.fetchRaw(url, "PLAIN", signal, hooks);
     return cleanPlainText(raw);
   }

   /** Fetches JS-rendered HTML (DOM). */
-  async fetchDom(url: string, signal?: AbortSignal): Promise<string> {
-    return this.fetchRaw(url, "DOM", signal);
+  async fetchDom(url: string, signal?: AbortSignal, hooks?: QueueWaitHooks): Promise<string> {
+    return this.fetchRaw(url, "DOM", signal, hooks);
   }

   /** Cleanly shutdown process (called once at server exit). */
diff --git a/src/deadline.ts b/src/deadline.ts
new file mode 100644
index 0000000..fc0fb22
--- /dev/null
+++ b/src/deadline.ts
@@ -0,0 +1,178 @@
+// Sibling Docs: src/README.md | Decisions: src/DECISIONS.md
+
+/**
+ * Wall-clock allowance granted on top of a work budget to cover time a caller
+ * spends paused waiting for the render queue. It mirrors
+ * `BROWSH_QUEUE_TIMEOUT_MS` (600 s): the queue refuses to make a waiter wait
+ * longer than that, so this backstop can never be the thing that fires first
+ * during normal operation — it exists only to guarantee termination.
+ */
+export const DEFAULT_QUEUE_ALLOWANCE_MS = 600_000;
+
+/** Upper bound for the post-expiry cheap search fallback. */
+export const CHEAP_FALLBACK_MAX_MS = 2_000;
+
+/**
+ * Lower bound, so a tiny budget still buys one usable request. The schema
+ * minimum for `deadline_ms` is 500 ms, and half of 500 is 250, so this floor
+ * never violates the "at most half the budget" contract for a legal budget.
+ */
+export const CHEAP_FALLBACK_MIN_MS = 250;
+
+/**
+ * How long the cheap search fallback may spend AFTER the search budget has
+ * already expired: half the budget, clamped to [250 ms, 2000 ms].
+ *
+ * The cap is derived from the original budget, not from the remaining time,
+ * because the fallback runs by design at the moment the remaining time is
+ * zero. It is a single total cap across every request the fallback makes, so
+ * two GETs cost two halves of one cap, never two caps.
+ */
+export function cheapFallbackSliceMs(budgetMs: number): number {
+  if (!Number.isFinite(budgetMs) || budgetMs <= 0) return CHEAP_FALLBACK_MIN_MS;
+  const half = Math.floor(budgetMs / 2);
+  return Math.max(CHEAP_FALLBACK_MIN_MS, Math.min(CHEAP_FALLBACK_MAX_MS, half));
+}
+
+export type DeadlineExpiryReason = "budget" | "backstop";
+
+export interface DeadlineBudgetOptions {
+  /** Extra wall clock allowed for paused time. Defaults to DEFAULT_QUEUE_ALLOWANCE_MS. */
+  queueAllowanceMs?: number;
+  /** Called exactly once, before the signal aborts. */
+  onExpire?: (reason: DeadlineExpiryReason) => void;
+}
+
+/**
+ * A work budget that can be paused.
+ *
+ * The problem it solves: a search arms one timer, then its render waits behind
+ * a single browser slot. That wait is another caller's work, not this
+ * caller's, so charging it to this budget makes parallel searches fail on each
+ * other. Pausing the budget for the duration of the queue wait measures only
+ * the time this caller was actually runnable.
+ *
+ * Three invariants hold and are asserted in `tests/deadline-budget-tests.ts`:
+ * 1. `remainingMs()` never increases while running and never decreases while
+ *    paused (beyond millisecond rounding).
+ * 2. Pause is refcounted: nested pauses need the same number of resumes.
+ * 3. A never-paused budget is bounded by `budgetMs`; a paused budget is bounded
+ *    by `budgetMs + queueAllowanceMs` via the backstop, so a lost `resume()`
+ *    cannot hang the caller.
+ *
+ * `dispose()` clears timers but never aborts the signal, because a call that
+ * finished successfully must not look cancelled.
+ *
+ * Both timers are deliberately NOT `unref()`ed. An unreferenced timer can be
+ * starved of the event loop, which turns the budget — and the backstop that
+ * makes a lost `resume()` safe — into a no-op. That was a recorded decision in
+ * this project before this class existed, and the deadline contract depends on
+ * it; `dispose()` clears both timers on every exit path, so keeping them
+ * referenced costs nothing.
+ */
+export class DeadlineBudget {
+  private readonly budgetMs: number;
+  private readonly allowanceMs: number;
+  private readonly onExpire?: (reason: DeadlineExpiryReason) => void;
+  private readonly controller = new AbortController();
+  private consumedMs = 0;
+  private runningSince: number | null;
+  private pauseDepth = 0;
+  private fired = false;
+  private budgetTimer: ReturnType<typeof setTimeout> | null = null;
+  private backstopTimer: ReturnType<typeof setTimeout> | null = null;
+
+  constructor(budgetMs: number, options: DeadlineBudgetOptions = {}) {
+    this.budgetMs = Math.max(0, budgetMs);
+    this.allowanceMs = Math.max(0, options.queueAllowanceMs ?? DEFAULT_QUEUE_ALLOWANCE_MS);
+    this.onExpire = options.onExpire;
+    this.runningSince = Date.now();
+    this.armBudgetTimer(this.budgetMs);
+    this.backstopTimer = setTimeout(() => this.fire("backstop"), this.budgetMs + this.allowanceMs);
+  }
+
+  /** Aborted exactly once, at expiry, with the reason as the abort cause. */
+  get signal(): AbortSignal {
+    return this.controller.signal;
+  }
+
+  get expired(): boolean {
+    return this.fired;
+  }
+
+  paused(): boolean {
+    return this.pauseDepth > 0;
+  }
+
+  /** Budget left in milliseconds, floored at zero. */
+  remainingMs(): number {
+    if (this.fired) return 0;
+    const running = this.runningSince === null ? 0 : Date.now() - this.runningSince;
+    return Math.max(0, this.budgetMs - this.consumedMs - running);
+  }
+
+  /** Stop charging the budget. Idempotent under refcounting; a no-op once expired. */
+  pause(): void {
+    if (this.fired) return;
+    this.pauseDepth += 1;
+    if (this.pauseDepth > 1) return;
+    if (this.runningSince !== null) {
+      this.consumedMs += Date.now() - this.runningSince;
+      this.runningSince = null;
+    }
+    this.clearBudgetTimer();
+  }
+
+  /** Resume charging. Fires expiry immediately when the remaining budget is spent. */
+  resume(): void {
+    if (this.fired) return;
+    if (this.pauseDepth === 0) return;
+    this.pauseDepth -= 1;
+    if (this.pauseDepth > 0) return;
+    this.runningSince = Date.now();
+    const remaining = this.remainingMs();
+    if (remaining <= 0) {
+      this.fire("budget");
+      return;
+    }
+    this.armBudgetTimer(remaining);
+  }
+
+  /** Release timers. Never aborts: a completed call must not look cancelled. */
+  dispose(): void {
+    this.clearBudgetTimer();
+    if (this.backstopTimer !== null) {
+      clearTimeout(this.backstopTimer);
+      this.backstopTimer = null;
+    }
+    this.runningSince = null;
+    this.pauseDepth = 0;
+  }
+
+  private armBudgetTimer(ms: number): void {
+    this.clearBudgetTimer();
+    this.budgetTimer = setTimeout(() => this.fire("budget"), ms);
+  }
+
+  private clearBudgetTimer(): void {
+    if (this.budgetTimer !== null) {
+      clearTimeout(this.budgetTimer);
+      this.budgetTimer = null;
+    }
+  }
+
+  private fire(reason: DeadlineExpiryReason): void {
+    if (this.fired) return;
+    this.fired = true;
+    this.clearBudgetTimer();
+    if (this.backstopTimer !== null) {
+      clearTimeout(this.backstopTimer);
+      this.backstopTimer = null;
+    }
+    try {
+      this.onExpire?.(reason);
+    } finally {
+      this.controller.abort(new Error(`deadline.${reason}`));
+    }
+  }
+}
diff --git a/src/extract.ts b/src/extract.ts
index 6bbd712..abfb37b 100644
--- a/src/extract.ts
+++ b/src/extract.ts
@@ -162,6 +162,92 @@ export function isRenderAbortNotice(content: string): boolean {
   );
 }

+/** A DOM this large is a real application shell, not a thin page. */
+export const CHROME_ONLY_MIN_DOM_CHARS = 5000;
+/** Extracted content this short from such a DOM means the extractor lost the page. */
+export const CHROME_ONLY_MAX_CONTENT_CHARS = 1200;
+/** Prose this short means almost everything left was link text, nav or banners. */
+export const CHROME_ONLY_MAX_PROSE_CHARS = 200;
+
+/**
+ * Count the characters of genuine prose in an HTML document.
+ *
+ * Chrome is removed before counting: scripts, styles, SVG, and the structural
+ * furniture (nav, header, footer, aside, form) plus anchor text, because a link
+ * label is navigation, not prose. What remains is what a reader would actually
+ * read. Regex-based on purpose — this is a heuristic gate, not a parser.
+ */
+export function proseTextLength(html: string): number {
+  if (!html) return 0;
+  const stripped = html
+    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
+    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
+    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
+    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, " ")
+    .replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/gi, " ")
+    .replace(/<header\b[^>]*>[\s\S]*?<\/header>/gi, " ")
+    .replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/gi, " ")
+    .replace(/<aside\b[^>]*>[\s\S]*?<\/aside>/gi, " ")
+    .replace(/<form\b[^>]*>[\s\S]*?<\/form>/gi, " ")
+    .replace(/<a\b[^>]*>[\s\S]*?<\/a>/gi, " ");
+  const text = stripped
+    .replace(/<[^>]+>/g, " ")
+    .replace(/&[a-z#0-9]+;/gi, " ")
+    .replace(/\s+/g, " ")
+    .trim();
+  return text.length;
+}
+
+/**
+ * Count the characters of genuine prose in extracted Markdown.
+ *
+ * Markdown carries its chrome as syntax rather than tags: image and link
+ * elements (`![alt](url)`, `[label](url)`) are navigation, and bare URLs are
+ * references. Both are removed before counting, along with structural markers.
+ */
+export function markdownProseLength(markdown: string): number {
+  if (!markdown) return 0;
+  const text = markdown
+    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
+    .replace(/\[[^\]]*\]\([^)]*\)/g, " ")
+    .replace(/https?:\/\/\S+/g, " ")
+    .replace(/[#>*_`~|[\]()-]+/g, " ")
+    .replace(/\s+/g, " ")
+    .trim();
+  return text.length;
+}
+
+/**
+ * A page whose DOM is large but whose extracted content and prose are both
+ * tiny is a JavaScript shell that never rendered its content. All three
+ * thresholds must hold together: any one alone produces false positives on
+ * legitimate link directories and on genuinely short pages.
+ */
+export function isChromeOnlyExtraction(input: {
+  domChars: number;
+  contentChars: number;
+  proseChars: number;
+}): boolean {
+  return (
+    input.domChars >= CHROME_ONLY_MIN_DOM_CHARS &&
+    input.contentChars < CHROME_ONLY_MAX_CONTENT_CHARS &&
+    input.proseChars < CHROME_ONLY_MAX_PROSE_CHARS
+  );
+}
+
+/**
+ * Markdown convenience wrapper: derive both counts from the extracted text and
+ * the rendered DOM size. Used by the empty-extraction guard and the one-shot
+ * full-DOM retry.
+ */
+export function isChromeOnlyMarkdown(markdown: string, domChars: number): boolean {
+  return isChromeOnlyExtraction({
+    domChars,
+    contentChars: markdown.trim().length,
+    proseChars: markdownProseLength(markdown),
+  });
+}
+
 /** Extracts the text content of a CSS selector (first match), or null. */
 export function selectText(html: string, selector: string): string | null {
   const $ = load(html);
diff --git a/src/server.ts b/src/server.ts
index 11980b4..211ba2a 100644
--- a/src/server.ts
+++ b/src/server.ts
@@ -7,6 +7,7 @@ import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/
 import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
 import express, { type Request, type Response } from "express";
 import { browshManager } from "./browshManager.js";
+import { VERSION } from "./version.js";
 import { toFetchErrorMessage } from "./errors.js";
 import { applyProxyEnv, resolveProxyConfig } from "./proxyConfig.js";
 import {
@@ -71,9 +72,9 @@ const tools = [
     title: "Search the web — DonSeTch parity (multi-engine, intent, variants)",
     description:
       "Search the web through rendered search engines and return ranked results (title, url, snippet). " +
-      "Engines: DuckDuckGo HTML, Bing, Brave, Mojeek (concurrently) fused by cross-engine consensus. " +
+      "Engines: DuckDuckGo HTML, Bing, Brave, Mojeek, rendered one at a time (the browser has a single render slot) and fused by cross-engine consensus. " +
       "Use to discover pages, then feed URLs to fetch_web/extract_links. " +
-      "DonSeTch-parity: `query_variants` (up to 2 alternate formulations, searched in parallel), `intent` (auto/web/code/paper/news/entity selects verticals: GitHub, Wikipedia, arXiv, HN), `deadline_ms` (hard budget: on expiry with zero data returns cheap-fallback partials or an honest deadline.hit error, never a bare empty result). " +
+      "DonSeTch-parity: `query_variants` (up to 2 alternate formulations, searched sequentially), `intent` (auto/web/code/paper/news/entity selects verticals: GitHub, Wikipedia, arXiv, HN), `deadline_ms` (work budget: queue wait is excluded, on expiry with zero data returns cheap-fallback partials or an honest deadline.hit error, never a bare empty result). " +
       "When `deadline_ms` is omitted the search runs under `SEARCH_DEADLINE_MS` (default 900000 ms) and aborts its in-flight renders on expiry, so it never hangs past the budget. Engines that recently answered with a bot-block page are remembered and skipped for a short window, which keeps parallel variant searches from paying for dead tiers.",
     inputSchema: {
       type: "object",
@@ -82,9 +83,9 @@ const tools = [
         max_results: { type: "number", description: "Max results to return (1-30, default 10)" },
         page: { type: "number", description: "Result page (1-10, default 1); offsets are synthesized per engine" },
         enrich: { type: "boolean", description: "When true, top-3 snippets are replaced with fetched markdown (best-effort)" },
-        query_variants: { type: "array", items: { type: "string" }, description: "Optional alternate formulations of the same information need (max 2). Searched in parallel; results merged with dedup." },
+        query_variants: { type: "array", items: { type: "string" }, description: "Optional alternate formulations of the same information need (max 2). Searched sequentially; results merged with dedup." },
         intent: { type: "string", enum: ["auto", "web", "code", "paper", "news", "entity"], description: "auto (default) detects from query. code: adds GitHub vertical; paper: arXiv; news: HN; entity: Wikipedia; web: general only." },
-        deadline_ms: { type: "number", description: "Hard time budget in ms (500-1800000). Defaults to SEARCH_DEADLINE_MS (900000) when omitted, so a search always ends in results or an honest deadline error, never a silent hang." },
+        deadline_ms: { type: "number", description: "Work budget in ms (500-1800000): time spent waiting for the single render slot is excluded, and a never-paused backstop bounds wall clock at deadline_ms + BROWSH_QUEUE_TIMEOUT_MS. Defaults to SEARCH_DEADLINE_MS (900000) when omitted; on expiry in-flight renders are aborted and the call returns cheap-fallback partials or an honest deadline.hit error." },
       },
       required: ["query"],
     },
@@ -108,7 +109,7 @@ const tools = [
     name: "fetch_web_batch",
     title: "Fetch multiple web pages",
     description:
-      "Fetch up to 10 URLs in one call, reusing the render cache. Returns per-URL results; a failing " +
+      "Fetch up to 10 URLs sequentially, reusing the render cache. Returns per-URL results; a failing " +
       "URL does not fail the whole batch. deadline_ms is a per-item budget. focus/toc/section/archive/stitch " +
       "and other single-fetch options are not supported in batch.",
     inputSchema: {
@@ -139,7 +140,7 @@ const tools = [
         mode: { type: "string", enum: ["full", "map", "content"], description: "full (default): sitemap map + content, map: URL inventory only, content: skip sitemap, BFS from seed" },
         focus: { type: "string", description: "Relevance query: ranks frontier by keyword scoring and crawls only matching pages; fetched pages also filtered" },
         max_pages: { type: "number", description: "Max pages to fetch+extract (default 10, cap 200)" },
-        max_depth: { type: "number", description: "Max link depth from seed (default 2). 0 = seed only." },
+        max_depth: { type: "number", description: "Max link depth from seed (default 2 in full/content). 0 = seed only. In map mode it limits the inventory to that path depth below the seed; omitted = unlimited." },
         max_total_chars: { type: "number", description: "Total extracted-char budget across all pages (default 60000, range 4000-500000)" },
         per_page_max: { type: "number", description: "Max markdown chars per page (default 8000, range 400-40000)" },
         include_paths: { type: "array", items: { type: "string" }, description: "Path globs to include (e.g. [\"/docs/*\"]). Empty = all." },
@@ -263,7 +264,7 @@ async function createServer() {
   const server = new Server(
     {
       name: "blowsh-mcp",
-      version: "2.9.2",
+      version: VERSION,
     },
     {
       capabilities: { tools: {} },
diff --git a/src/tools/DECISIONS.md b/src/tools/DECISIONS.md
index 754b9b6..4efbe25 100644
--- a/src/tools/DECISIONS.md
+++ b/src/tools/DECISIONS.md
@@ -86,3 +86,41 @@ The invariant is asserted in `tests/search-timeout-hardening-tests.ts` (the `tim
 **Consequences.** Archived pages remain recoverable when the availability API times out. A failed rescue pays at most one extra availability request and one CDX request. Existing `archive.stale`, original-error rethrow, banner, cache, and deadline contracts remain unchanged.

 **Rollback.** Restore the prior classifier and `fetchWaybackOutcome` bodies and remove the empty-extraction branch from `isHardFailure`. The new regression checks then fail as the intended signal.
+
+## 2026-11-29 — Search budget pauses in the render queue; the consensus pool is sequential
+
+**Context.** A live research session ran six parallel `search_web` calls with `deadline_ms: 6000`; four failed with `deadline.hit` and the wall clock reached 11.3 s. The budget timer was armed in the public entry, before `RenderQueue.acquire`, so time spent waiting behind other callers' renders was charged to the waiting search.
+
+**Decision.** `src/deadline.ts` introduces `DeadlineBudget`, a refcounted pause/resume work budget with a never-paused backstop at `budget + BROWSH_QUEUE_TIMEOUT_MS`. `RenderQueue.acquire(signal, hooks)` brackets only the waiting region and closes its hooks in a `finally`; `searchWeb` maps them to `pause()`/`resume()` and passes them to every render. The tier-3 consensus pool renders sequentially instead of via `Promise.allSettled`, because every render serializes on one browser slot anyway: concurrent fan-out only stacked queue waiters, so peak queue depth per search drops from four to one. Merge/dedup semantics are unchanged.
+
+**Alternatives rejected.** Starting the budget after `acquire()` hides the queue cost entirely and cannot bound the whole search. A separate queue budget and render budget would add caller-visible knobs with no independent meaning.
+
+**Consequences.** `deadline_ms` bounds search work rather than search work plus other callers' renders. Total wall clock is bounded by the backstop. A lost `resume()` cannot hang a caller.
+
+**Rollback.** Restore the single `setTimeout` race and the concurrent pool; remove the hooks from `searchWeb`. `tests/deadline-budget-tests.ts` and `tests/render-queue-pause-tests.ts` fail as the signal.
+
+## 2026-11-29 — A browser-tier 404 is a failure, checked before the cache write
+
+**Context.** `fetch_web_batch` returned `ok: true` for `https://benchlm.ai/models/kimi-2-7-code`, whose origin answers 404. `sniffContentType` let axios throw on 4xx, so it returned null and `renderOnce` never learned the status; Browsh rendered the error page body with HTTP 200.
+
+**Decision.** The sniff uses `validateStatus: () => true` and returns the real status; `renderOnce` fails any status `>= 400` with `statusCode` set. The status is resolved by `preflightStatus` BEFORE `browshManager.ensureStarted()`, so a 404 costs no browser boot; tier 2 (which skips the sniff by contract) uses a tri-state HEAD probe where 405/501 and transport errors are "unknown" and proceed. The check precedes every `pageCache.set`, so an error page is never cached as success.
+
+**Alternatives rejected.** Scanning the rendered markdown for "404"/"page not found" false-positives on articles discussing 404s.
+
+**Consequences.** A 404/5xx is a failed fetch on the HTTP and browser tiers. A bot-guard status (`401|403|429`) on an HTML response proceeds to the browser so `detectGuard` can report it. One extra HEAD per tier-2/enhanced render.
+
+**Follow-up (QA hotfix).** The preflight failure runs through the same `archive="auto"` rescue as the render path (`archiveRescue`, now also used by the stitch catch so `links`/`media` handling cannot drift). The chrome-only gate is scoped to eligible unscoped full-page markdown only (`chromeOnlyEligible`), because `toc`, `section`, `focus`, `must_contain`, `selector` and `stitch` return deliberately short content. The sniff and probe fall back to GET on ANY HEAD error status (not just 405/501), so a HEAD-only 403/429 cannot fail a page whose GET succeeds. `isRenderableErrorStatus(status, willRenderHtml)` exempts `401|403|429` only when the browser will render HTML, which restores bot-guarded pages without weakening the 404/5xx contract, and both probes now send the packaged `USER_AGENT`.
+
+**Rollback.** Restore the throwing sniff and remove `preflightStatus`; `tests/browser-tier-status-tests.ts` fails as the signal.
+
+## 2026-11-29 — Map mode is seed-path-scoped; chrome-only markdown is empty
+
+**Context.** `crawl_web({ url: "https://opencode.ai/console/go", mode: "map" })` returned 120 changelog URLs and not the seed. Separately, `https://llm-stats.com/models/grok-4-7` returned 215 characters of banner as `ok: true`.
+
+**Decision.** `orderMapCandidates` always inserts the seed, then sorts by path affinity, depth below the seed, and original sitemap order before the 120 cap; `discoverSitemaps` promotes seed-path entries inside the window it keeps. An explicit `max_depth` limits the map to that path depth below the seed; omitted it is unlimited, while full/content keep the default 2. `isChromeOnlyExtraction` (DOM `>= 5000`, content `< 1200`, prose `< 200`) runs for markdown only, with one full-DOM retry before `empty.extraction`; `html` stays exempt and `plain` has no DOM.
+
+**Alternatives rejected.** Link-density-only detection would flag legitimate link directories; a body-text "404" heuristic would false-positive on articles.
+
+**Consequences.** Map output is stable and always contains the seed. A large SPA shell that lost its content fails honestly instead of returning nav chrome.
+
+**Rollback.** Restore the sitemap-order loop and drop the chrome-only predicate; `tests/crawl-map-scope-tests.ts` and `tests/chrome-only-extraction-tests.ts` fail as the signal.
diff --git a/src/tools/README.md b/src/tools/README.md
index c80311e..ba31547 100644
--- a/src/tools/README.md
+++ b/src/tools/README.md
@@ -24,6 +24,16 @@ A render that produces no usable text is an error, never a success body.
 - **Fallback:** markdown conversion retries once from the full DOM (`convertMarkdownWithRetry`) when the readability pass narrowed to an empty shell while the DOM still held text, and only then fails.
 - **Cache:** `pageCache` stores only content the guard already accepted; an empty body is never cached.

+## Browser-tier status and chrome-only extraction (`fetch_web`)
+
+A rendered page has no status: Browsh answers HTTP 200 for the body of a 404. `fetch_web` therefore resolves the status BEFORE the browser boots and fails on any `>= 400` with `statusCode` set — the content-type sniff for the auto tier, a tri-state HEAD probe for `tier: "2"` (a HEAD error status falls back to GET, so a HEAD-only 403/405 does not fail a page; only a transport failure or a GET-confirmed 405/501 is "unknown", and an unknown never fails a legitimate page). Bot-guard statuses (`401|403|429`) on an HTML response are the exception: they proceed to the browser so `detectGuard` can report them, while a JSON 403 still fails. Both probes send the packaged `USER_AGENT`. The check runs before the cache write, so an error page is never cached as success. A preflight failure runs through the same `archive="auto"` rescue as the render path.
+
+Chrome-only markdown is a separate failure mode: a large DOM (`>= 5000` chars) that extracts to short content (`< 1200` chars) with almost no prose (`< 200` chars) throws `empty.extraction` after one full-DOM retry. `type: "html"` is exempt and `type: "plain"` has no DOM to measure. Helpers: `proseTextLength`, `markdownProseLength`, `isChromeOnlyExtraction`, `isChromeOnlyMarkdown` in `extract.ts`.
+
+## `crawl_web` map scope
+
+`mode: "map"` is seed-path-scoped. `orderMapCandidates` always puts the seed first, then sorts by path affinity (same path → under the seed path → same host), then depth below the seed, then sitemap order, and applies the 120 cap last. An explicit `max_depth` limits the map to that path depth below the seed (`0` = seed only); omitted, the whole sitemap inventory is eligible. Sitemap discovery promotes seed-path entries before the `cap * 4` window, so a changelog-first sitemap cannot crowd out the seed's own subtree.
+
 ## Wayback rescue contract (`fetch_web`)

 The availability API remains the fast path. An error-bearing payload or transport failure is `api-error`, not `no-snapshot`, and is retried once before the rescue queries CDX with `filter=statuscode:200&limit=1`. A genuine miss keeps `archive.stale` for `archive="only"` and the original live error for `archive="auto"`. `deadline.hit` is never rescued, while empty-extraction failures are eligible because the live render failed.
@@ -33,10 +43,12 @@ The availability API remains the fast path. An error-bearing payload or transpor
 A search is a chain of renders, and every render goes through one serialized browser slot. Without an explicit bound on that chain, a "parallel" search degrades into a long serial queue and the caller sees a hang.

 - **Two budgets, not one.** `BROWSH_REQUEST_TIMEOUT_MS` (default 180000 ms) bounds one render, and `BROWSH_QUEUE_TIMEOUT_MS` (default 600000 ms) bounds how long a render may wait behind the slot before it fails honestly. The per-render timeout only starts once the slot is granted, so the queue budget is what makes the chain bounded end to end.
+- **Queue wait is excluded from the search budget (2.9.3).** `src/deadline.ts` exports `DeadlineBudget`, a work budget that is paused while its render sits in the queue and resumed when the slot is granted. `RenderQueue.acquire` accepts optional `QueueWaitHooks`; `search_web` wires them to `pause()`/`resume()`. Parallel searches therefore no longer burn their own `deadline_ms` while waiting for another caller's render. A separate, never-paused backstop (`budget + BROWSH_QUEUE_TIMEOUT_MS`) bounds total wall clock, so a lost resume cannot hang a caller.
 - **Queue wait is abortable.** `RenderQueue` in `browshManager.ts` takes the request's `AbortSignal`. A waiter whose signal fires leaves the queue marked `aborted`; `release()` skips it, so the slot is handed to a live waiter instead of deadlocking.
-- **Search deadline.** `search_web` runs under a wall-clock budget: the caller's `deadline_ms` when given, otherwise `SEARCH_DEADLINE_MS` (default 900000 ms, ceiling 1800000 ms). On expiry the in-flight renders are aborted — so a timed-out search stops holding the browser slot — and the call returns cheap-fallback partials or an honest `deadline.hit`.
-- **The budgets form a ladder.** `SEARCH_DEADLINE_MS` ≥ `BROWSH_QUEUE_TIMEOUT_MS` + `BROWSH_REQUEST_TIMEOUT_MS`, and the queue funds at least two renders. Raising one knob alone breaks the chain: a search budget below queue + render aborts renders that were still legitimately queued, which is the failure this design exists to prevent. `tests/search-timeout-hardening-tests.ts` asserts the invariant, so a bad edit fails there rather than in production.
-- **Blocked-engine breaker.** An engine whose page matched `isBlockedPage()` is remembered as blocked for `SEARCH_BLOCKED_ENGINE_TTL_MS` (default 10 min). Known-dead tiers are skipped instead of costing a serialized render on every query, which is the main saving for parallel `query_variants` searches. The breaker may only skip an engine while another candidate is untried, so it can never turn a working search into an empty one.
+- **Search deadline.** `search_web` runs under a work budget: the caller's `deadline_ms` when given, otherwise `SEARCH_DEADLINE_MS` (default 900000 ms, ceiling 1800000 ms). On expiry the in-flight renders are aborted — so a timed-out search stops holding the browser slot — and the call returns cheap-fallback partials or an honest `deadline.hit`.
+- **The wall-clock bound.** Total wall clock is at most `SEARCH_DEADLINE_MS + BROWSH_QUEUE_TIMEOUT_MS`; a queued render must still fit inside `BROWSH_QUEUE_TIMEOUT_MS + BROWSH_REQUEST_TIMEOUT_MS`, and the queue funds at least two renders. `tests/search-timeout-hardening-tests.ts` asserts the restated invariants and `tests/deadline-budget-tests.ts` proves the pause/backstop contract.
+- **Cheap fallback is bounded.** The post-expiry fallback (DDG-html + Mojeek over plain HTTP) runs under ONE total cap, `cheapFallbackSliceMs(budget) = clamp(budget/2, 250, 2000)`: the second GET gets the cap minus elapsed time, and no request starts below the floor. A 1500 ms budget can no longer return after 6.5 s.
+- **Blocked-engine breaker.** An engine whose page matched `isBlockedPage()` is remembered as blocked for `SEARCH_BLOCKED_ENGINE_TTL_MS` (default 10 min). Known-dead tiers are skipped instead of costing a serialized render on every query, which is the main saving for multi-variant searches. The breaker may only skip an engine while another candidate is untried, so it can never turn a working search into an empty one.
 - **Enrichment stays in budget.** The enrichment phase is clamped to the remaining search budget, and each enrichment fetch inherits that remaining window.
-- **Peak pressure is capped.** `query_variants` are searched sequentially rather than in parallel: three parallel variants could put up to 18 engine renders in the queue before the first finished. One query at a time keeps the same merge/dedup semantics while peak queue depth scales with a single query. `browserQueueLoaded()` reads `browshManager.queuePressure` via the pure `isQueueLoaded()` helper and skips enrichment when another caller holds or waits for the slot, so best-effort work cannot grow the backlog that times the search out. If the global budget fires between variants, the loop throws `createDeadlineError` rather than breaking, so deadline expiry reaches the cheap fallback instead of returning a bare empty or partial success.
+- **Peak pressure is capped.** `query_variants` are searched sequentially rather than in parallel: three parallel variants could put up to 18 engine renders in the queue before the first finished. The tier-3 consensus pool is likewise rendered **sequentially** (2.9.3): every render serializes on one browser slot, so a concurrent fan-out only stacks queue waiters. Merge and dedup semantics are unchanged, and peak queue depth per search is one. `browserQueueLoaded()` reads `browshManager.queuePressure` via the pure `isQueueLoaded()` helper and skips enrichment when another caller holds or waits for the slot. If the global budget fires between variants, the loop throws `createDeadlineError` rather than breaking, so deadline expiry reaches the cheap fallback instead of returning a bare empty or partial success.

diff --git a/src/tools/crawlWeb.ts b/src/tools/crawlWeb.ts
index a4a19fc..43eab7c 100644
--- a/src/tools/crawlWeb.ts
+++ b/src/tools/crawlWeb.ts
@@ -220,7 +220,103 @@ function parseSitemapXml(xml: string): SitemapEntry[] {
   return entries;
 }

-async function discoverSitemaps(seedHost: string, cap: number): Promise<{ robots: Robots; entries: SitemapEntry[] }> {
+/** Cap on URLs returned by map mode (sitemap inventory). */
+const CRAWL_MAP_LIMIT = 120;
+
+/**
+ * Safety ceiling while accumulating sitemap entries. Real sitemaps top out in
+ * the tens of thousands; this only stops a pathological file from exhausting
+ * memory, and it is high enough that seed-path prioritisation can still find
+ * the seed's own subtree in a large sitemap.
+ */
+const MAX_SITEMAP_ENTRIES = 20_000;
+
+function parseUrlOrNull(value: string): URL | null {
+  try {
+    return new URL(value);
+  } catch {
+    return null;
+  }
+}
+
+/**
+ * The seed's scope. A seed ending in a slash, or in a segment with no file
+ * extension, is a directory and scopes to itself plus a slash. A seed that
+ * looks like a file scopes to its parent directory, because "under a file" is
+ * meaningless.
+ */
+function seedBasePath(seed: URL): string {
+  const path = seed.pathname;
+  if (path.endsWith("/")) return path;
+  const last = path.slice(path.lastIndexOf("/") + 1);
+  if (last.includes(".")) return path.slice(0, path.lastIndexOf("/") + 1) || "/";
+  return `${path}/`;
+}
+
+/**
+ * Affinity tier of a candidate against the seed, higher is closer.
+ * 3 = the seed itself, 2 = under the seed path, 1 = same host elsewhere,
+ * 0 = another host or unparseable.
+ *
+ * Exported for tests. This is what stops a map from being a host inventory
+ * ordered by whatever the sitemap happened to list first.
+ */
+export function pathAffinity(seedUrl: string, candidateUrl: string): number {
+  const seed = parseUrlOrNull(seedUrl);
+  const candidate = parseUrlOrNull(candidateUrl);
+  if (seed === null || candidate === null) return 0;
+  if (candidate.host !== seed.host) return 0;
+  if (candidate.pathname === seed.pathname) return 3;
+  if (candidate.pathname.startsWith(seedBasePath(seed))) return 2;
+  return 1;
+}
+
+/**
+ * How many path segments below the seed path a candidate sits.
+ * The seed itself is 0, `/docs/a` under seed `/docs` is 1. A candidate outside
+ * the seed path returns Number.MAX_SAFE_INTEGER so it sorts last.
+ *
+ * Exported for tests.
+ */
+export function relativePathDepth(seedUrl: string, candidateUrl: string): number {
+  const seed = parseUrlOrNull(seedUrl);
+  const candidate = parseUrlOrNull(candidateUrl);
+  if (seed === null || candidate === null) return Number.MAX_SAFE_INTEGER;
+  if (candidate.pathname === seed.pathname) return 0;
+  const base = seedBasePath(seed);
+  if (!candidate.pathname.startsWith(base)) return Number.MAX_SAFE_INTEGER;
+  return candidate.pathname.slice(base.length).split("/").filter((s) => s.length > 0).length;
+}
+
+/**
+ * Order map-mode candidates for one seed: the seed first, then the closest
+ * paths (affinity, then depth, then original sitemap order), with an optional
+ * path-depth limit below the seed. The 120 cap applies last.
+ *
+ * Exported for tests: the ordering is the whole fix for a host-wide sitemap
+ * hiding the seed's own subtree, and it is provable without network.
+ */
+export function orderMapCandidates(seed: string, candidates: string[], maxDepth?: number): string[] {
+  const ordered = candidates
+    .map((url, index) => ({
+      url,
+      index,
+      affinity: pathAffinity(seed, url),
+      depth: relativePathDepth(seed, url),
+    }))
+    .sort((a, b) => b.affinity - a.affinity || a.depth - b.depth || a.index - b.index)
+    .filter((entry) => maxDepth === undefined || entry.depth <= maxDepth)
+    .map((entry) => entry.url);
+  const withoutSeed = ordered.filter((url) => normalizeUrl(url) !== normalizeUrl(seed));
+  return [seed, ...withoutSeed].slice(0, CRAWL_MAP_LIMIT);
+}
+
+async function discoverSitemaps(
+  seedHost: string,
+  cap: number,
+  seedUrl?: string,
+  prioritizeSeedPath = false
+): Promise<{ robots: Robots; entries: SitemapEntry[] }> {
   const robots = await fetchRobots(seedHost);
   const candidates: string[] = [
     `https://${seedHost}/sitemap.xml`,
@@ -240,8 +336,12 @@ async function discoverSitemaps(seedHost: string, cap: number): Promise<{ robots

   const allEntries: SitemapEntry[] = [];
   const seen = new Set<string>();
+  // Map mode needs headroom so the seed's own subtree can be found in a large
+  // sitemap. Every other mode keeps the v2.9.2 window (`cap * 2`), because
+  // raising it would silently enlarge their frontier.
+  const entryCeiling = prioritizeSeedPath ? MAX_SITEMAP_ENTRIES : cap * 2;
   for (const cand of candidates) {
-    if (allEntries.length >= cap * 2) break;
+    if (allEntries.length >= entryCeiling) break;
     if (seen.has(cand)) continue;
     seen.add(cand);
     const xml = await fetchText(cand);
@@ -251,24 +351,32 @@ async function discoverSitemaps(seedHost: string, cap: number): Promise<{ robots
     const isIndex = xml.includes("<sitemapindex");
     if (isIndex && entries.length > 0) {
       for (const e of entries.slice(0, 20)) {
-        if (allEntries.length >= cap * 2) break;
+        if (allEntries.length >= entryCeiling) break;
         const childXml = await fetchText(e.loc);
         if (!childXml) continue;
         const childEntries = parseSitemapXml(childXml);
         for (const ce of childEntries) {
-          if (allEntries.length >= cap * 2) break;
+          if (allEntries.length >= entryCeiling) break;
           allEntries.push(ce);
         }
       }
     } else {
       for (const e of entries) {
-        if (allEntries.length >= cap * 2) break;
+        if (allEntries.length >= entryCeiling) break;
         allEntries.push(e);
       }
     }
   }
   // newest first if lastmod present
   allEntries.sort((a, b) => (b.lastmod ?? "").localeCompare(a.lastmod ?? ""));
+  // Seed-path entries are promoted to the front BEFORE the final cap. A large
+  // site lists its changelog/blog newest-first, so an unrelated subtree could
+  // fill the whole window and the seed's own path would never be seen. Only map
+  // mode needs this: full/content keep their previous newest-first window. The
+  // sort is stable, so lastmod order survives inside each affinity tier.
+  if (prioritizeSeedPath && seedUrl) {
+    allEntries.sort((a, b) => pathAffinity(seedUrl, b.loc) - pathAffinity(seedUrl, a.loc));
+  }
   return { robots, entries: allEntries.slice(0, cap * 4) };
 }

@@ -413,6 +521,10 @@ export async function crawlWeb(opts: CrawlWebOptions): Promise<CrawlResult> {
   const deadlineMs = (opts.deadline_s ?? 120) * 1000;
   const maxPages = opts.max_pages ?? 10;
   const maxDepth = opts.max_depth ?? 2;
+  // Map mode has no link hops to count, so max_depth there is a path depth
+  // below the seed. Undefined means unlimited: the crawl default of 2 must not
+  // silently trim a host-wide inventory for a caller that never set a limit.
+  const mapMaxDepth = opts.max_depth;
   const maxTotalChars = opts.max_total_chars ?? 60_000;
   const perPageMax = opts.per_page_max ?? 8_000;
   const mode: CrawlMode = opts.mode ?? "full";
@@ -457,12 +569,12 @@ export async function crawlWeb(opts: CrawlWebOptions): Promise<CrawlResult> {
   let robots: Robots = { disallows: [], crawlDelay: null };

   if (mode !== "content") {
-    const discovered = await discoverSitemaps(seedHost, 120);
+    const discovered = await discoverSitemaps(seedHost, 120, seed, mode === "map");
     robots = discovered.robots;
     sitemapEntries = discovered.entries;
     const localeSet = new Set<string>();
+    const candidates: string[] = [];
     for (const e of sitemapEntries) {
-      if (map.length >= 120) break;
       try {
         const u = new URL(e.loc);
         if (sameHost && u.hostname !== seedHost) continue;
@@ -473,16 +585,28 @@ export async function crawlWeb(opts: CrawlWebOptions): Promise<CrawlResult> {
         const canon = u.pathname.toLowerCase().replace(/^\/(en|de|fr|es|ja|zh|ko|pt|ru|ar)\//, "/");
         if (localeSet.has(canon)) continue;
         localeSet.add(canon);
-        map.push(e.loc);
+        candidates.push(e.loc);
       } catch { /* skip bad url */ }
     }
+    if (mode === "map") {
+      // Seed first, then the closest paths. A sitemap is host-wide and usually
+      // newest-first, so the seed's own subtree must be promoted explicitly or
+      // a 120-entry cap can be spent entirely on an unrelated section. An
+      // explicit max_depth limits the inventory to that depth below the seed
+      // path; absent, the whole sitemap inventory is eligible.
+      map = orderMapCandidates(seed, candidates, mapMaxDepth);
+    } else {
+      map = candidates.slice(0, CRAWL_MAP_LIMIT);
+    }
   } else {
     if (respectRobots) robots = await fetchRobots(seedHost);
   }

   if (mode === "map") {
     const skipped: Array<{ url: string; reason: string }> = [];
-    if (map.length === 0) skipped.push({ url: seed, reason: "no sitemap found at common locations : use mode=content to BFS from the seed" });
+    // The seed is always in the map, so an empty map can no longer signal
+    // "no sitemap". Report the seed-only case honestly.
+    if (map.length <= 1) skipped.push({ url: seed, reason: "no sitemap found at common locations : map contains the seed only, use mode=content to BFS from the seed" });
     return {
       seed,
       pages: [],
diff --git a/src/tools/fetchWeb.ts b/src/tools/fetchWeb.ts
index 132c731..9553ab2 100644
--- a/src/tools/fetchWeb.ts
+++ b/src/tools/fetchWeb.ts
@@ -19,8 +19,10 @@ import {
   applyOffset,
   hasReadableText,
   isRenderAbortNotice,
+  isChromeOnlyMarkdown,
 } from "../extract.js";
 import { FetchError, createDeadlineError } from "../errors.js";
+import { USER_AGENT } from "../version.js";
 import {
   detectGuard,
   guardTrailer,
@@ -59,6 +61,8 @@ export interface FetchWebOptions {
 const TYPES = ["plain", "html", "markdown", "pdf"] as const;
 const SETTLE_INTERVAL_MS = 700;
 const SNIFF_TIMEOUT_MS = 5_000;
+/** Budget for the last-resort HEAD status probe on browser-tier renders. */
+const STATUS_PROBE_TIMEOUT_MS = 4_000;

 /** Safety cap for non-HTML fast-path responses (10 MB). Prevents OOM on
  *  oversized JSON/text payloads. Responses exceeding this are truncated. */
@@ -107,6 +111,12 @@ export interface EmptyExtractionContext {
   domChars: number;
   /** Renderer branch label (e.g. browsh-markdown, archive-snapshot, stitch). */
   source: string;
+  /**
+   * True only for an unscoped, full-page markdown render. Scoped and collapsed
+   * modes (selector, toc, section, focus, must_contain) deliberately return a
+   * short slice or verdict, so the chrome-only rule must not apply to them.
+   */
+  chromeOnlyEligible?: boolean;
 }

 /**
@@ -141,10 +151,55 @@ export function hasUsableExtraction(content: string, type: string): boolean {
  * success body (AGENTS.md guardrail, DESIGN.md error style).
  */
 export function guardEmptyExtraction(content: string, ctx: EmptyExtractionContext): void {
-  if (hasUsableExtraction(content, ctx.type)) return;
-  throw new FetchError(
-    `empty extraction for ${ctx.url} via ${ctx.source} [dom ${ctx.domChars} chars, text ${content.trim().length} chars]`,
-    { url: ctx.url, code: EMPTY_EXTRACTION_CODE }
+  if (!hasUsableExtraction(content, ctx.type)) {
+    throw new FetchError(
+      `empty extraction for ${ctx.url} via ${ctx.source} [dom ${ctx.domChars} chars, text ${content.trim().length} chars]`,
+      { url: ctx.url, code: EMPTY_EXTRACTION_CODE }
+    );
+  }
+  // Chrome-only markdown: a large application shell that yielded a short
+  // banner and little prose. The readability pass "succeeded" in the sense that
+  // it produced text, but the text is navigation, so serving it as the page is
+  // the same silent failure the guard exists to prevent. Only markdown is
+  // measured: `html` is exempt (its payload is markup) and `plain` has no DOM.
+  if (ctx.type === "markdown" && ctx.chromeOnlyEligible === true) {
+    const contentChars = content.trim().length;
+    if (isChromeOnlyMarkdown(content, ctx.domChars)) {
+      throw new FetchError(
+        `empty extraction for ${ctx.url} via ${ctx.source} [dom ${ctx.domChars} chars, text ${contentChars} chars, chrome-only]`,
+        { url: ctx.url, code: EMPTY_EXTRACTION_CODE }
+      );
+    }
+  }
+}
+
+/**
+ * True only for an unscoped, full-page markdown render — the one case where a
+ * short, prose-free body means the readability pass lost the page.
+ *
+ * `toc` returns an outline, `section` a slice, `focus` a relevance-filtered
+ * subset, `must_contain` a MATCH/NO-MATCH verdict, `selector` an explicitly
+ * requested element and `stitch` a multi-part article. All of them are short
+ * by design, so applying the chrome-only rule to them would reject correct
+ * answers.
+ */
+export function chromeOnlyEligible(opts: {
+  type: string;
+  selector?: string;
+  toc?: boolean;
+  section?: string;
+  focus?: string;
+  must_contain?: string;
+  stitch?: boolean;
+}): boolean {
+  return (
+    opts.type === "markdown" &&
+    !opts.selector &&
+    !opts.toc &&
+    !opts.section &&
+    !opts.focus &&
+    !opts.must_contain &&
+    !opts.stitch
   );
 }

@@ -155,26 +210,42 @@ interface SniffResult {
 }

 /**
- * Lightweight HEAD/GET probe to detect Content-Type before invoking Browsh.
- * Saves 30s of wasted rendering on JSON APIs, plain-text endpoints, and
- * non-HTML error pages. Returns null on network failure (caller falls
- * through to Browsh as before).
+ * Probe the origin for the content type AND the status code.
+ *
+ * The previous version let axios throw on 4xx, so it returned null and the
+ * render never learned that the page was a 404 — a rendered error page became
+ * success content. `validateStatus: () => true` turns a 4xx into data instead
+ * of an exception.
+ *
+ * Returns null ONLY on a transport failure, which is "unknown", not "failed".
  */
-async function sniffContentType(url: string): Promise<SniffResult | null> {
+export async function sniffContentType(url: string): Promise<SniffResult | null> {
   try {
-    // Try HEAD first (cheaper); fall back to GET if server rejects it.
-    let res;
-    try {
-      res = await axios.head(url, { timeout: SNIFF_TIMEOUT_MS, maxRedirects: 5 });
-    } catch {
-      // GET fallback: no maxContentLength (some servers reject HEAD).
-      // The short timeout bounds latency; response body is discarded by caller.
-      res = await axios.get(url, {
-        timeout: SNIFF_TIMEOUT_MS,
-        maxRedirects: 5,
-        responseType: "text",
-        signal: AbortSignal.timeout(SNIFF_TIMEOUT_MS),
-      });
+    // HEAD first: status and headers without downloading the body.
+    let res = await axios.head(url, {
+      timeout: SNIFF_TIMEOUT_MS,
+      maxRedirects: 5,
+      validateStatus: () => true,
+      // A bare axios UA is what makes a WAF answer 403 in the first place.
+      headers: { "User-Agent": USER_AGENT, Accept: "text/html,*/*" },
+    });
+    // Fall back to GET on ANY HEAD error status: a WAF or CDN commonly answers
+    // 403/429 to HEAD while serving GET normally, and trusting that HEAD answer
+    // would fail a page that fetches fine. Keep the HEAD answer only when the
+    // GET is unreachable at transport level.
+    if (res.status >= 400) {
+      try {
+        res = await axios.get(url, {
+          timeout: SNIFF_TIMEOUT_MS,
+          maxRedirects: 5,
+          responseType: "text",
+          validateStatus: () => true,
+          signal: AbortSignal.timeout(SNIFF_TIMEOUT_MS),
+          headers: { "User-Agent": USER_AGENT, Accept: "text/html,*/*" },
+        });
+      } catch {
+        /* keep the HEAD answer */
+      }
     }
     const ct = (res.headers["content-type"] as string ?? "").toLowerCase().split(";")[0].trim();
     return {
@@ -187,6 +258,99 @@ async function sniffContentType(url: string): Promise<SniffResult | null> {
   }
 }

+/**
+ * Last-resort status probe for renders that skipped the content-type sniff
+ * (`tier: "2"` or an enhanced-parameter path).
+ *
+ * Tri-state on purpose: a HEAD error status falls back to a GET (a WAF often
+ * answers 403/429 to HEAD while serving GET normally), and only a transport
+ * failure, or a 405/501 that the GET also returns, is "unknown". An unknown
+ * must never fail a legitimate page. Only a real error status fails.
+ */
+export async function probeStatus(url: string): Promise<number | null> {
+  try {
+    await assertSafeUrl(url);
+    const res = await axios.head(url, {
+      timeout: STATUS_PROBE_TIMEOUT_MS,
+      maxRedirects: 5,
+      validateStatus: () => true,
+      signal: AbortSignal.timeout(STATUS_PROBE_TIMEOUT_MS),
+      headers: { "User-Agent": USER_AGENT, Accept: "text/html,*/*" },
+    });
+    let status = res.status;
+    // Same HEAD-vs-GET mismatch as the sniff: a HEAD-only 403 must not fail a
+    // page whose GET succeeds.
+    if (status >= 400) {
+      try {
+        const get = await axios.get(url, {
+          timeout: STATUS_PROBE_TIMEOUT_MS,
+          maxRedirects: 5,
+          responseType: "text",
+          validateStatus: () => true,
+          signal: AbortSignal.timeout(STATUS_PROBE_TIMEOUT_MS),
+          headers: { "User-Agent": USER_AGENT, Accept: "text/html,*/*" },
+        });
+        status = get.status;
+      } catch {
+        /* keep the HEAD answer */
+      }
+    }
+    if (status === 405 || status === 501) return null;
+    return status;
+  } catch {
+    return null;
+  }
+}
+
+const BOT_GUARD_STATUSES = new Set([401, 403, 429]);
+
+/**
+ * Error statuses that usually mean "bot check", not "gone". A WAF or CDN
+ * answers 401/403/429 to a plain HTTP client while serving the real browser
+ * Browsh runs, so hard-failing those would break a page the browser tier
+ * exists to render.
+ *
+ * Pure and exported: the exemption is a contract, so it is asserted directly.
+ * Only a status the browser can actually render HTML for is exempt — a JSON
+ * 403 still fails, as do 404 and every 5xx.
+ */
+export function isRenderableErrorStatus(status: number, willRenderHtml: boolean): boolean {
+  if (status < 400) return false;
+  return willRenderHtml && BOT_GUARD_STATUSES.has(status);
+}
+
+/**
+ * Resolve the real HTTP status before any browser work.
+ *
+ * Browsh renders the BODY of a 404 with HTTP 200, so before its render starts
+ * the status must be known and validated: a 404/5xx page is a failed fetch,
+ * never `ok: true`. The auto tier reuses the content-type sniff; tier 2 (which
+ * skips the sniff by contract) uses a tri-state HEAD probe. Bot-guard statuses
+ * on an HTML response proceed to the browser so `detectGuard` can report them.
+ */
+export async function preflightStatus(opts: FetchWebOptions): Promise<SniffResult | null> {
+  const { url, tier } = opts;
+  const tierMode = tier ?? "auto";
+  if (tierMode === "2") {
+    const status = await probeStatus(url);
+    if (status !== null && status >= 400 && !isRenderableErrorStatus(status, true)) {
+      throw new FetchError(`Request failed with status ${status}`, { statusCode: status, url });
+    }
+    return null;
+  }
+  const sniff = await sniffContentType(url);
+  if (sniff && sniff.status >= 400) {
+    const willRenderHtml = tierMode !== "1" && sniff.isHtml;
+    if (!isRenderableErrorStatus(sniff.status, willRenderHtml)) {
+      throw new FetchError(
+        `HTTP ${sniff.status} from ${url} (Content-Type: ${sniff.contentType})`,
+        { statusCode: sniff.status, url }
+      );
+    }
+  }
+  return sniff;
+}
+
 function validateUrl(url: string): void {
   if (!url.startsWith("http://") && !url.startsWith("https://")) {
     throw new FetchError("URL must start with http:// or https://", { url });
@@ -271,7 +435,7 @@ async function fetchSnapshotByUrl(snapshotUrl: string, timestamp: string): Promi
       maxRedirects: 5,
       responseType: "text",
       maxContentLength: 5 * 1024 * 1024,
-      headers: { "User-Agent": "blowsh-mcp/2.3.2" },
+      headers: { "User-Agent": USER_AGENT },
     });
     const html = String(snapRes.data);
     if (classifySnapshotBody(html.length) !== "hit") {
@@ -435,9 +599,9 @@ function handleSinceLast(url: string, content: string, enabled?: boolean): { con

 /**
  * Converts HTML to markdown, retrying once from the full DOM when the
- * readability pass narrowed to an empty shell while the DOM still holds
- * readable text. The retry is the fallback the task file asks for before the
- * exit guard fails a page loudly.
+ * readability pass narrowed to an empty shell OR to chrome only, while the DOM
+ * still holds readable text. The retry is the fallback the task file asks for
+ * before the exit guard fails a page loudly.
  */
 async function convertMarkdownWithRetry(
   sourceHtml: string,
@@ -446,9 +610,11 @@ async function convertMarkdownWithRetry(
   baseLabel: string
 ): Promise<{ markdown: string; source: string }> {
   let markdown = await html2markdownConvert(sourceHtml, { domain: url });
-  if (hasUsableExtraction(markdown, "markdown")) return { markdown, source: baseLabel };
-  // Readability found no text in the narrowed fragment; only a full-DOM retry
-  // is justified when the untouched DOM still carries readable text.
+  const lostContent = (md: string): boolean =>
+    !hasUsableExtraction(md, "markdown") || isChromeOnlyMarkdown(md, fullDom.length);
+  if (!lostContent(markdown)) return { markdown, source: baseLabel };
+  // Readability found no usable text in the narrowed fragment; only a full-DOM
+  // retry is justified when the untouched DOM still carries readable text.
   if (!hasReadableText(fullDom)) return { markdown, source: baseLabel };
   markdown = await html2markdownConvert(fullDom, { domain: url });
   return { markdown, source: `${baseLabel}+full-dom-retry` };
@@ -640,6 +806,32 @@ async function fetchStitchedMarkdown(seedUrl: string, opts: FetchWebOptions, see
 // Public entry - internal logic (deadline wrapper outside)
 // ---------------------------------------------------------------------------

+/**
+ * The shared `archive="auto"` rescue: fetch the nearest Wayback snapshot,
+ * render it through the same post-processing as a live page, cache the clean
+ * content under the live key, and apply the same read-side transforms.
+ *
+ * Returns null on a genuine miss (the caller rethrows the original error).
+ * Extracted so the preflight-failure path and the render-failure path cannot
+ * drift apart: gating the preflight outside this rescue silently retired
+ * dead-link resurrection for 404s.
+ */
+async function archiveRescue(key: string, opts: FetchWebOptions): Promise<string | null> {
+  const snap = await fetchWaybackSnapshot(opts.url);
+  if (!snap) return null;
+  const rawProcessed = await processArchiveSnapshot(snap, opts);
+  pageCache.set(key, rawProcessed);
+  let processed = rawProcessed;
+  if (opts.offset) processed = applyOffset(processed, opts.offset);
+  if (opts.links === false) processed = stripLinks(processed);
+  if (opts.media === false) processed = stripMedia(processed);
+  if (opts.since_last) {
+    const handled = handleSinceLast(opts.url, processed, true);
+    processed = handled.content;
+  }
+  return truncate(processed, opts.max_chars);
+}
+
 async function fetchWebInner(opts: FetchWebOptions): Promise<string> {
   const { url, type, selector, max_chars, wait_ms, archive, offset, since_last, links, media } = opts;
   validateUrl(url);
@@ -713,6 +905,22 @@ async function fetchWebInner(opts: FetchWebOptions): Promise<string> {
     return truncate(out, max_chars);
   }

+  // Status must be known before the browser boots: a 404/5xx page is a failed
+  // fetch, and rendering it would only cost a browser slot before failing.
+  // The failure sits inside the same archive="auto" rescue as the render path:
+  // dead-link resurrection is the most common use of archive=auto, so a
+  // preflight 404 must still reach Wayback.
+  let preflight: SniffResult | null = null;
+  try {
+    preflight = await preflightStatus(opts);
+  } catch (e) {
+    if (archive === "auto" && isHardFailure(e)) {
+      const rescued = await archiveRescue(key, opts);
+      if (rescued !== null) return rescued;
+    }
+    throw e;
+  }
+
   await browshManager.ensureStarted();

   // stitch is a multi-page flow — bypass normal render polling
@@ -735,27 +943,19 @@ async function fetchWebInner(opts: FetchWebOptions): Promise<string> {
       }
       return truncate(stitched, max_chars);
     } catch (e) {
-      // stitch fallback: if archive=auto and stitch failed hard, try Wayback for seed
+      // Same rescue as every other failure path: one helper, one behaviour, so
+      // links/media/offset handling cannot drift between the stitch flow and
+      // the render flow.
       if (archive === "auto" && isHardFailure(e)) {
-        const snap = await fetchWaybackSnapshot(url);
-        if (snap) {
-          const rawProcessed = await processArchiveSnapshot(snap, opts);
-          pageCache.set(key, rawProcessed);
-          let processed = rawProcessed;
-          if (offset) processed = applyOffset(processed, offset);
-          if (since_last) {
-            const h = handleSinceLast(url, processed, true);
-            processed = h.content;
-          }
-          return truncate(processed, max_chars);
-        }
+        const rescued = await archiveRescue(key, opts);
+        if (rescued !== null) return rescued;
       }
       throw e;
     }
   }

   try {
-    const rawRendered = await render(opts);
+    const rawRendered = await render(opts, preflight);
     // Cache clean rendered content BEFORE slicing transforms (offset/since_last/links/media/truncate)
     pageCache.set(key, rawRendered);
     // Slicing/transforms happen on read path after cache retrieval
@@ -770,19 +970,8 @@ async function fetchWebInner(opts: FetchWebOptions): Promise<string> {
     return truncate(result, max_chars);
   } catch (e) {
     if (archive === "auto" && isHardFailure(e)) {
-      const snap = await fetchWaybackSnapshot(url);
-      if (snap) {
-        const rawProcessed = await processArchiveSnapshot(snap, opts);
-        pageCache.set(key, rawProcessed);
-        let processed = rawProcessed;
-        if (offset) processed = applyOffset(processed, offset);
-        if (since_last) {
-          const h = handleSinceLast(url, processed, true);
-          processed = h.content;
-        }
-        // archived content is cached under same key with banner so re-fetch is stable (clean stored, sliced on read)
-        return truncate(processed, max_chars);
-      }
+      const rescued = await archiveRescue(key, opts);
+      if (rescued !== null) return rescued;
     }
     throw e;
   }
@@ -877,13 +1066,14 @@ async function processArchiveSnapshot(snap: WaybackSnapshot, opts: FetchWebOptio
     type: opts.type,
     domChars: snap.html.length,
     source: "archive-snapshot",
+    chromeOnlyEligible: chromeOnlyEligible(opts),
   });
   const dateStr = snap.timestamp ? `${snap.timestamp.slice(0, 4)}-${snap.timestamp.slice(4, 6)}-${snap.timestamp.slice(6, 8)}` : snap.timestamp;
   return `> [archive snapshot from ${dateStr} via Wayback Machine — live fetch failed, serving archived copy: ${snap.url}]\n\n${content}`;
 }

 /** Renders, polling until stable when wait_ms > 0. */
-async function render(opts: FetchWebOptions): Promise<string> {
+async function render(opts: FetchWebOptions, preflight?: SniffResult | null): Promise<string> {
   const { wait_ms } = opts;
   const deadline = (wait_ms ?? 0) > 0 ? Date.now() + wait_ms! : 0;

@@ -891,7 +1081,7 @@ async function render(opts: FetchWebOptions): Promise<string> {
   // Seeded so the loop result is always defined for the guard below.
   let current: RenderResult = { content: "", domChars: 0, source: "unrendered" };
   for (;;) {
-    current = await renderOnce(opts);
+    current = await renderOnce(opts, preflight);
     if (deadline === 0 || Date.now() >= deadline || current.content === previous) break;
     previous = current.content;
     await new Promise((r) => setTimeout(r, SETTLE_INTERVAL_MS));
@@ -904,11 +1094,12 @@ async function render(opts: FetchWebOptions): Promise<string> {
     type: opts.type,
     domChars: current.domChars,
     source: current.source,
+    chromeOnlyEligible: chromeOnlyEligible(opts),
   });
   return current.content;
 }

-async function renderOnce(opts: FetchWebOptions): Promise<RenderResult> {
+async function renderOnce(opts: FetchWebOptions, preflight?: SniffResult | null): Promise<RenderResult> {
   const { url, type, selector, tier } = opts;

   // pdf is handled entirely in fetchWeb() before render() is ever called. If
@@ -923,51 +1114,49 @@ async function renderOnce(opts: FetchWebOptions): Promise<RenderResult> {
   const tierMode = tier ?? "auto";
   const needsBrowser = tierMode === "2" || opts.toc || opts.section || opts.focus || opts.must_contain || opts.stitch;

-  // Fast path: sniff Content-Type to avoid wasting 30s on non-HTML endpoints.
-  // Skip sniff when tier=2 (force browser) or when enhanced params need full rendering.
-  if (tierMode !== "2" && !needsBrowser) {
-    const sniff = await sniffContentType(url);
-    if (sniff && !sniff.isHtml) {
-      // Non-HTML content: fetch the body directly (no browser needed).
-      if (sniff.status >= 400) {
-        throw new FetchError(
-          `HTTP ${sniff.status} from ${url} (Content-Type: ${sniff.contentType})`,
-          { statusCode: sniff.status, url }
-        );
+  // Status correctness: Browsh renders the BODY of a 404 with HTTP 200, so the
+  // browser path cannot see the real status. The preflight resolved and
+  // validated it before any browser work (and therefore before any cache
+  // write); a 404 page served as `ok: true` is a correctness trap.
+  const sniff: SniffResult | null =
+    preflight !== undefined ? preflight : await preflightStatus(opts);
+
+  // Fast path: non-HTML endpoints return the body directly (no browser needed).
+  // The sniff also covers the status, so this branch never serves an error page
+  // as successful content.
+  if (tierMode !== "2" && !needsBrowser && sniff && !sniff.isHtml) {
+    try {
+      const res = await axios.get(url, {
+        timeout: SNIFF_TIMEOUT_MS,
+        maxRedirects: 5,
+        maxContentLength: NON_HTML_MAX_BYTES,
+        responseType: "text",
+      });
+      let text = String(res.data);
+      if (opts.focus) text = focusFilter(text, opts.focus);
+      if (opts.must_contain) {
+        const probe = probeMustContain(text, opts.must_contain);
+        const excerpts = probe.excerpts.length > 0 ? probe.excerpts.map((e, i) => `${i + 1}. ${e}`).join("\n") : "_(no context)_";
+        return {
+          content: `${probe.verdict} for "${opts.must_contain}" (${url})\n\n${excerpts}`,
+          domChars: text.length,
+          source: "http-direct-probe",
+        };
       }
-      try {
-        const res = await axios.get(url, {
-          timeout: SNIFF_TIMEOUT_MS,
-          maxRedirects: 5,
-          maxContentLength: NON_HTML_MAX_BYTES,
-          responseType: "text",
-        });
-        let text = String(res.data);
-        if (opts.focus) text = focusFilter(text, opts.focus);
-        if (opts.must_contain) {
-          const probe = probeMustContain(text, opts.must_contain);
-          const excerpts = probe.excerpts.length > 0 ? probe.excerpts.map((e, i) => `${i + 1}. ${e}`).join("\n") : "_(no context)_";
-          return {
-            content: `${probe.verdict} for "${opts.must_contain}" (${url})\n\n${excerpts}`,
-            domChars: text.length,
-            source: "http-direct-probe",
-          };
-        }
-        // links/media not relevant for non-HTML (JSON/text)
-        return { content: truncate(text, opts.max_chars), domChars: text.length, source: "http-direct" };
-      } catch (e) {
-        // Axios throws ERR_BAD_RESPONSE when maxContentLength is exceeded.
-        if (axios.isAxiosError(e) && e.code === "ERR_BAD_RESPONSE") {
-          throw new FetchError(
-            `Non-HTML response from ${url} exceeds ${NON_HTML_MAX_BYTES} byte safety cap`,
-            { url }
-          );
-        }
+      // links/media not relevant for non-HTML (JSON/text)
+      return { content: truncate(text, opts.max_chars), domChars: text.length, source: "http-direct" };
+    } catch (e) {
+      // Axios throws ERR_BAD_RESPONSE when maxContentLength is exceeded.
+      if (axios.isAxiosError(e) && e.code === "ERR_BAD_RESPONSE") {
         throw new FetchError(
-          `Failed to fetch non-HTML content from ${url}: ${e instanceof Error ? e.message : String(e)}`,
+          `Non-HTML response from ${url} exceeds ${NON_HTML_MAX_BYTES} byte safety cap`,
           { url }
         );
       }
+      throw new FetchError(
+        `Failed to fetch non-HTML content from ${url}: ${e instanceof Error ? e.message : String(e)}`,
+        { url }
+      );
     }
   }

@@ -979,6 +1168,8 @@ async function renderOnce(opts: FetchWebOptions): Promise<RenderResult> {
         maxRedirects: 5,
         responseType: "text",
         maxContentLength: NON_HTML_MAX_BYTES,
+        // Status is data, not an exception, so the failure carries statusCode.
+        validateStatus: () => true,
       });
       if (res.status >= 400) throw new FetchError(`Request failed with status ${res.status}`, { statusCode: res.status, url });
       const ct = String(res.headers["content-type"] ?? "").toLowerCase();
diff --git a/src/tools/searchWeb.ts b/src/tools/searchWeb.ts
index ad02d97..96492c7 100644
--- a/src/tools/searchWeb.ts
+++ b/src/tools/searchWeb.ts
@@ -1,10 +1,12 @@
 // Sibling Docs: src/tools/README.md | Decisions: src/tools/DECISIONS.md
 import { load } from "cheerio";
 import axios from "axios";
-import { browshManager } from "../browshManager.js";
+import { browshManager, BROWSH_QUEUE_TIMEOUT_MS, type QueueWaitHooks } from "../browshManager.js";
 import { assertSafeUrl } from "../ssrf.js";
 import { FetchError, createDeadlineError, isDeadlineHitError } from "../errors.js";
 import { TtlCache } from "../cache.js";
+import { DeadlineBudget, CHEAP_FALLBACK_MIN_MS, cheapFallbackSliceMs } from "../deadline.js";
+import { USER_AGENT } from "../version.js";
 import { fetchWeb } from "./fetchWeb.js";

 /**
@@ -529,7 +531,7 @@ async function fetchGithubResults(query: string): Promise<SearchResult[]> {
     await assertSafeUrl(url);
     const res = await axios.get(url, {
       timeout: 6000,
-      headers: { "User-Agent": "blowsh-mcp/2.3.2", Accept: "text/html" },
+      headers: { "User-Agent": USER_AGENT, Accept: "text/html" },
       maxRedirects: 3,
     });
     const $ = load(String(res.data));
@@ -707,12 +709,13 @@ interface EngineRender {
  */
 async function renderEngine(
   engine: { id: string; url: string; parse: (html: string) => SearchResult[] },
-  signal?: AbortSignal
+  signal?: AbortSignal,
+  hooks?: QueueWaitHooks
 ): Promise<EngineRender> {
   await assertSafeUrl(engine.url);
   try {
     await browshManager.ensureStarted();
-    const dom = await browshManager.fetchDom(engine.url, signal);
+    const dom = await browshManager.fetchDom(engine.url, signal, hooks);
     if (isBlockedPage(dom)) {
       markEngineBlocked(engine.id);
       return { results: [], blocked: true };
@@ -765,26 +768,51 @@ function mergeResults(sets: SearchResult[][]): SearchResult[] {
 // Cheap browser-free fallback (used ONLY after a deadline.hit with zero data)
 // ---------------------------------------------------------------------------

-const CHEAP_UA = { "User-Agent": "blowsh-mcp/2.3.2", Accept: "text/html" };
-
 /**
  * Fetches DDG-html + Mojeek pages over plain HTTP (no Browsh) and parses
- * them with the standard organic parsers. Best-effort: any failure yields [].
+ * them with the standard organic parsers.
+ *
+ * The whole call is bounded by ONE total cap, not one cap per request: the
+ * first GET gets the cap, the second gets cap minus elapsed, and no request
+ * starts when less than the floor remains. Without this, a "hard" deadline of
+ * 1500 ms could return after 6.5 s because two 8 s timeouts ran back to back
+ * after the budget had already fired.
+ *
+ * Best-effort: any failure yields whatever the earlier engines produced.
  */
-async function fetchCheapFallback(query: string, max: number): Promise<SearchResult[]> {
-  const jobs: Promise<SearchResult[]>[] = [
-    axios
-      .get(ddgSearchUrl(query, 1), { timeout: 8000, headers: CHEAP_UA, maxRedirects: 3 })
-      .then((r) => parseDuckDuckGo(String(r.data), "https://duckduckgo.com/"))
-      .catch(() => [] as SearchResult[]),
-    axios
-      .get(mojeekSearchUrl(query, 1), { timeout: 8000, headers: CHEAP_UA, maxRedirects: 3 })
-      .then((r) => parseMojeek(String(r.data), "https://www.mojeek.com/"))
-      .catch(() => [] as SearchResult[]),
+async function fetchCheapFallback(
+  query: string,
+  max: number,
+  totalCapMs: number
+): Promise<SearchResult[]> {
+  const startedAt = Date.now();
+  const jobs: Array<{ url: string; parse: (html: string) => SearchResult[] }> = [
+    { url: ddgSearchUrl(query, 1), parse: (html) => parseDuckDuckGo(html, "https://duckduckgo.com/") },
+    { url: mojeekSearchUrl(query, 1), parse: (html) => parseMojeek(html, "https://www.mojeek.com/") },
   ];
-  const sets = await Promise.all(jobs);
+  const sets: SearchResult[][] = [];
+  for (const job of jobs) {
+    const remaining = totalCapMs - (Date.now() - startedAt);
+    if (remaining < CHEAP_FALLBACK_MIN_MS) break;
+    try {
+      const response = await axios.get(job.url, {
+        timeout: remaining,
+        // A fresh signal per request: the search budget signal is already
+        // aborted by definition when this fallback runs.
+        signal: AbortSignal.timeout(remaining),
+        headers: { "User-Agent": USER_AGENT, Accept: "text/html" },
+        maxRedirects: 3,
+        validateStatus: () => true,
+      });
+      if (response.status >= 400) continue;
+      const parsed = job.parse(String(response.data));
+      if (parsed.length > 0) sets.push(parsed);
+    } catch {
+      // Best effort: a failed cheap probe is not a search failure.
+    }
+  }
   const now = Date.now();
-  const merged = mergeResults(sets.filter((s) => s.length > 0));
+  const merged = mergeResults(sets);
   return merged.slice(0, max).map((r) => ({ ...r, fetched_at: now }));
 }

@@ -800,6 +828,7 @@ async function searchSingleQuery(
   intent: SearchIntent,
   deadlineMs: number,
   externalSignal?: AbortSignal,
+  hooks?: QueueWaitHooks,
   retried = false
 ): Promise<SearchResult[]> {
   const startedAt = Date.now();
@@ -821,11 +850,11 @@ async function searchSingleQuery(
   else if (intent === "entity") verticalPromises.push(fetchWikipediaResults(query));
   // auto may still add entity if query looks factual — but keep simple: only forced intent triggers verticals for now

+  // Only the caller's budget gates this query. A per-query timer would start
+  // before the render queue and charge queue wait to this search — the exact
+  // starvation defect this wiring removes. The outer DeadlineBudget aborts
+  // every in-flight render and excludes time spent waiting for the slot.
   const controller = new AbortController();
-  const deadlineTimer = deadlineMs ? setTimeout(() => controller.abort(), deadlineMs) : null;
-  // The caller's signal (the outer search budget) aborts the inner renders
-  // too, so a search that runs out of budget stops holding the browser mutex
-  // instead of rendering on in the background.
   const onExternalAbort = (): void => controller.abort();
   if (externalSignal?.aborted) {
     controller.abort();
@@ -859,7 +888,7 @@ async function searchSingleQuery(
       if (isEngineSkipped("google", breakerArmed)) {
         console.error("[searchWeb] skipping tier-1 google: remembered as blocked");
       } else {
-        const googleRender = await renderEngine(googleEngine, controller.signal);
+        const googleRender = await renderEngine(googleEngine, controller.signal, hooks);
         if (googleRender.results.length > 0) {
           engineResults.push(googleRender.results);
         }
@@ -882,7 +911,7 @@ async function searchSingleQuery(
         if (isEngineSkipped("startpage", breakerArmed)) {
           console.error("[searchWeb] skipping tier-2 startpage: remembered as blocked");
         } else {
-          const startpageRender = await renderEngine(startpageEngine, controller.signal);
+          const startpageRender = await renderEngine(startpageEngine, controller.signal, hooks);
           if (startpageRender.results.length > 0) {
             engineResults.push(startpageRender.results);
           }
@@ -911,13 +940,23 @@ async function searchSingleQuery(
       );
       const poolEngines = liveEngines.length > 0 ? liveEngines : fallbackEngines;

-      const poolOutcomes = await Promise.allSettled(
-        poolEngines.map(async (engine) => renderEngine(engine, controller.signal))
-      );
-
-      for (const o of poolOutcomes) {
-        if (o.status === "fulfilled" && o.value.results.length > 0) {
-          engineResults.push(o.value.results);
+      // Run the pool SEQUENTIALLY. Every render serializes on the one browser
+      // slot, so a concurrent fan-out only stacks queue waiters behind that
+      // slot: it buys no throughput and it made a search hold several places
+      // in the queue at once. One engine at a time keeps the same consensus
+      // pool and the same merge/dedup semantics while peak queue depth for a
+      // single search stays at one.
+      for (const engine of poolEngines) {
+        if (controller.signal.aborted) break;
+        try {
+          const outcome = await renderEngine(engine, controller.signal, hooks);
+          if (outcome.results.length > 0) engineResults.push(outcome.results);
+        } catch (e) {
+          if (!axios.isCancel(e) && !(axios.isAxiosError(e) && e.code === "ERR_CANCELED")) {
+            console.error(
+              `[searchWeb] ${engine.id} attempt failed: ${e instanceof Error ? e.message : String(e)}`
+            );
+          }
         }
       }
     }
@@ -957,7 +996,7 @@ async function searchSingleQuery(
     if (merged.length === 0 && !instantAnswer && !retried && (intent === "news" || intent === "entity")) {
       const simple = simplifyQuery(query);
       if (simple && simple.toLowerCase() !== query.toLowerCase().replace(/\s+/g, " ").trim()) {
-        return searchSingleQuery(simple, maxResults, page, enrich, "web", deadlineMs, externalSignal, true);
+        return searchSingleQuery(simple, maxResults, page, enrich, "web", deadlineMs, externalSignal, hooks, true);
       }
     }

@@ -1003,7 +1042,6 @@ async function searchSingleQuery(
     }
     return sliced;
   } finally {
-    if (deadlineTimer) clearTimeout(deadlineTimer);
     externalSignal?.removeEventListener("abort", onExternalAbort);
   }
 }
@@ -1014,15 +1052,18 @@ async function searchSingleQuery(

 /**
  * Searches the web through rendered search engines and returns ranked results.
- * Engines (DDG, Bing, Brave, Mojeek) are rendered concurrently; results are
- * merged by consensus (cross-engine agreement) + dedup, rather than winner-takes-all.
+ * Engines (DDG, Bing, Brave, Mojeek) are rendered one at a time — every render
+ * shares the single browser slot — and merged by consensus (cross-engine
+ * agreement) + dedup, rather than winner-takes-all.
  * Intent verticals (github, wikipedia, arxiv, hn) are added when intent dictates.
- * Query variants run in parallel and are merged.
+ * Query variants run sequentially and are merged.
  *
- * Every search runs under a wall-clock budget: the caller's `deadline_ms`
- * when given, otherwise `SEARCH_DEADLINE_MS` (default 900000 ms). When the budget
- * expires the in-flight renders are aborted — so a timed-out search stops
- * holding the browser mutex — and the call ends in an honest `deadline.hit`.
+ * Every search runs under a work budget: the caller's `deadline_ms`
+ * when given, otherwise `SEARCH_DEADLINE_MS` (default 900000 ms). Time spent
+ * waiting for the render slot is excluded, a backstop bounds total wall clock,
+ * and when the budget expires the in-flight renders are aborted — so a
+ * timed-out search stops holding the browser mutex — and the call ends in an
+ * honest `deadline.hit`.
  */
 export async function searchWeb(
   query: string,
@@ -1043,10 +1084,30 @@ export async function searchWeb(
   const budgetMs = resolveSearchDeadline(deadlineMs);
   const startedAt = Date.now();

-  // One controller for the whole search: when the budget expires it aborts
-  // every in-flight render, so a timed-out search stops holding the browser
-  // mutex instead of rendering on in the background.
-  const budgetController = new AbortController();
+  const deadlineError = createDeadlineError(
+    `deadline.hit: search timed out after ${budgetMs}ms (query: ${query})`
+  );
+
+  // The budget is PAUSED while a render waits for the single browser slot.
+  // That wait is another caller's work, so charging it here made six parallel
+  // searches fail on each other while only two (cache hits) survived. The
+  // backstop timer (budget + the queue's own ceiling) guarantees termination
+  // even if a resume is ever lost, so a paused search still cannot hang.
+  let rejectOnExpiry: ((reason?: unknown) => void) | null = null;
+  const budgetPromise = new Promise<SearchResult[]>((_, reject) => {
+    rejectOnExpiry = reject;
+  });
+  const budget = new DeadlineBudget(budgetMs, {
+    queueAllowanceMs: BROWSH_QUEUE_TIMEOUT_MS,
+    onExpire: (reason) => {
+      console.error(`[searchWeb] ${reason} expiry after ${budgetMs}ms (query: ${query})`);
+      rejectOnExpiry?.(deadlineError);
+    },
+  });
+  const queueHooks: QueueWaitHooks = {
+    onQueueWaitStart: () => budget.pause(),
+    onQueueWaitEnd: () => budget.resume(),
+  };

   // Deadline wrapper for the whole operation (honest deadline error, never hang)
   const run = async (): Promise<SearchResult[]> => {
@@ -1055,7 +1116,16 @@ export async function searchWeb(
     const queries = [query, ...variants];

     if (queries.length === 1) {
-      return searchSingleQuery(query, max, currentPage, enrich, resolvedIntent, budgetMs, budgetController.signal);
+      return searchSingleQuery(
+        query,
+        max,
+        currentPage,
+        enrich,
+        resolvedIntent,
+        budgetMs,
+        budget.signal,
+        queueHooks
+      );
     }

     // Variants run SEQUENTIALLY, not in parallel. Every render goes through one
@@ -1074,14 +1144,14 @@ export async function searchWeb(
       // silently partial) success. `break` here would merge whatever finished
       // so far and return it as a complete answer, hiding the expiry and
       // skipping the cheap fallback the outer race exists to provide.
-      if (budgetController.signal.aborted) {
+      if (budget.expired) {
         throw createDeadlineError(
           `deadline.hit: search timed out after ${budgetMs}ms (query: ${q})`
         );
       }
       try {
         perQueryResults.push(
-          await searchSingleQuery(q, max, currentPage, false, resolvedIntent, budgetMs, budgetController.signal)
+          await searchSingleQuery(q, max, currentPage, false, resolvedIntent, budgetMs, budget.signal, queueHooks)
         );
       } catch (e: unknown) {
         if (isDeadlineHitError(e)) throw e;
@@ -1116,34 +1186,17 @@ export async function searchWeb(
     return flatMerged.slice(0, max);
   };

-  const deadlineError = createDeadlineError(
-    `deadline.hit: search timed out after ${budgetMs}ms (query: ${query})`
-  );
-
-  let budgetTimer: ReturnType<typeof setTimeout> | null = null;
-  const budgetPromise = new Promise<SearchResult[]>((_, reject) => {
-    // Deliberately NOT unref()ed, matching the RenderQueue timer: a budget
-    // that can be starved of the event loop is not a budget. If this timer
-    // were the only referenced handle it would never fire, and the search
-    // would hang past its own deadline. The timer is always cleared in the
-    // finally below, so keeping it referenced costs nothing.
-    budgetTimer = setTimeout(() => {
-      // Abort first: the in-flight renders release the browser mutex instead of
-      // rendering on for another full budget after the caller gave up.
-      budgetController.abort();
-      reject(deadlineError);
-    }, budgetMs);
-  });
-
   try {
     return await Promise.race([run(), budgetPromise]);
   } catch (e) {
     // Deadline with zero data is the worst failure mode: try a cheap
     // browser-free fallback (plain HTTP engine pages) and return whatever
     // it yields as partial results. Only throw when fallback is empty too.
+    // The fallback gets ONE bounded slice, so a 1.5 s budget can no longer
+    // return after 6.5 s with two 8 s timeouts running past expiry.
     if (!isDeadlineHitError(e)) throw e;
     try {
-      const partial = await fetchCheapFallback(query, max);
+      const partial = await fetchCheapFallback(query, max, cheapFallbackSliceMs(budgetMs));
       if (partial.length > 0) {
         console.error(`[searchWeb] deadline.hit — returning ${partial.length} cheap-fallback partial results`);
         return partial;
@@ -1151,6 +1204,6 @@ export async function searchWeb(
     } catch { /* fall through to original error */ }
     throw e;
   } finally {
-    if (budgetTimer) clearTimeout(budgetTimer);
+    budget.dispose();
   }
 }
diff --git a/src/version.ts b/src/version.ts
new file mode 100644
index 0000000..849a28f
--- /dev/null
+++ b/src/version.ts
@@ -0,0 +1,20 @@
+// Sibling Docs: src/README.md | Decisions: src/DECISIONS.md
+
+/**
+ * Single source of truth for the packaged version string.
+ *
+ * Why this file exists: the cheap search fallback used to advertise
+ * "blowsh-mcp/2.3.2" while the package was 2.9.2, so outbound traffic lied
+ * about the client. Two literals in two files is a drift bug by construction,
+ * so the literal lives here once and `tests/version-single-source-tests.ts`
+ * asserts it equals `package.json`. If that test ever fails, bump this file,
+ * not the test.
+ */
+export const VERSION = "2.9.3";
+
+/**
+ * Outbound User-Agent for every direct-axios request (cheap search fallback,
+ * sitemap XML, robots.txt, Wayback). Server operators use it to attribute
+ * traffic, so it must always report the version actually running.
+ */
+export const USER_AGENT = `blowsh-mcp/${VERSION}`;
diff --git a/tests/browser-tier-status-tests.ts b/tests/browser-tier-status-tests.ts
new file mode 100644
index 0000000..142fdd9
--- /dev/null
+++ b/tests/browser-tier-status-tests.ts
@@ -0,0 +1,242 @@
+/**
+ * Browser-tier HTTP status regression tests (issue #2, defect #3).
+ * Run with: npx tsx tests/browser-tier-status-tests.ts
+ *
+ * A local HTTP origin stands in for a real site; no Browsh and no Firefox.
+ * Network: every check except ONE is fully local. The `archive=auto` rescue
+ * case deliberately consults the Wayback Machine (that is the behavior under
+ * test), so it may reach archive.org; when the network is blocked the rescue
+ * returns no snapshot and the original 404 is still rethrown, so the case
+ * passes either way.
+ *
+ * The fix resolves the real status before rendering (sniff for the auto tier,
+ * a tri-state HEAD probe for tier 2) and the fetch fails with `statusCode`
+ * before anything can be cached.
+ *
+ * `ALLOW_PRIVATE_URLS` must be set before the fetch module loads, because
+ * `ssrf.ts` reads it at import time — hence the dynamic import.
+ */
+
+process.env.ALLOW_PRIVATE_URLS = "true";
+
+import { createServer, type Server } from "node:http";
+import type { AddressInfo } from "node:net";
+import fs from "node:fs";
+import path from "node:path";
+import { FetchError } from "../src/errors.js";
+
+const { fetchWeb, sniffContentType, probeStatus, preflightStatus, isRenderableErrorStatus } = await import("../src/tools/fetchWeb.js");
+const { pageCache } = await import("../src/cache.js");
+const { USER_AGENT } = await import("../src/version.js");
+
+let failures = 0;
+let checks = 0;
+
+function check(name: string, passed: boolean, detail = ""): void {
+  checks++;
+  if (passed) {
+    console.log(`${name}: PASS`);
+  } else {
+    failures++;
+    console.log(`${name}: FAIL${detail ? ` — ${detail}` : ""}`);
+  }
+}
+
+async function expectFetchError(fn: () => Promise<unknown>): Promise<FetchError | null> {
+  try {
+    await fn();
+    return null;
+  } catch (e) {
+    return e instanceof FetchError ? e : null;
+  }
+}
+
+function startOrigin(): Promise<{ server: Server; origin: string; seenUserAgents: string[] }> {
+  const seenUserAgents: string[] = [];
+  const server = createServer((req, res) => {
+    seenUserAgents.push(String(req.headers["user-agent"] ?? ""));
+    const path = req.url ?? "/";
+    if (path === "/head405") {
+      if (req.method === "HEAD") {
+        res.statusCode = 405;
+        res.end();
+        return;
+      }
+      res.statusCode = 200;
+      res.setHeader("content-type", "text/html; charset=utf-8");
+      res.end("<html><body><h1>ok</h1></body></html>");
+      return;
+    }
+    if (path === "/json403") {
+      res.statusCode = 403;
+      res.setHeader("content-type", "application/json; charset=utf-8");
+      if (req.method === "HEAD") {
+        res.end();
+        return;
+      }
+      res.end('{"error":"forbidden"}');
+      return;
+    }
+    if (path === "/bot403") {
+      // A WAF-style answer: 403 HTML on every method. The browser can still
+      // render it, so the preflight must NOT hard-fail this.
+      res.statusCode = 403;
+      res.setHeader("content-type", "text/html; charset=utf-8");
+      if (req.method === "HEAD") {
+        res.end();
+        return;
+      }
+      res.end("<html><body><h1>Just a moment...</h1></body></html>");
+      return;
+    }
+    if (path === "/head403") {
+      if (req.method === "HEAD") {
+        res.statusCode = 403;
+        res.end();
+        return;
+      }
+      res.statusCode = 200;
+      res.setHeader("content-type", "text/html; charset=utf-8");
+      res.end("<html><body><h1>ok</h1></body></html>");
+      return;
+    }
+    const status = path === "/404" ? 404 : path === "/503" ? 503 : 200;
+    res.statusCode = status;
+    res.setHeader("content-type", "text/html; charset=utf-8");
+    if (req.method === "HEAD") {
+      res.end();
+      return;
+    }
+    res.end(`<html><body><h1>Status ${status}</h1><p>body for ${path}</p></body></html>`);
+  });
+  return new Promise((resolve) => {
+    server.listen(0, "127.0.0.1", () => {
+      const { port } = server.address() as AddressInfo;
+      resolve({ server, origin: `http://127.0.0.1:${port}`, seenUserAgents });
+    });
+  });
+}
+
+async function main(): Promise<void> {
+  const { server, origin, seenUserAgents } = await startOrigin();
+  try {
+    console.log("\n[sniff / probe — the real status is data, not an exception]");
+
+    const sniff404 = await sniffContentType(`${origin}/404`);
+    check("sniff reports a 404 status", sniff404?.status === 404, JSON.stringify(sniff404));
+    check("sniff still reports the content type", String(sniff404?.contentType).includes("text/html"));
+
+    const sniff200 = await sniffContentType(`${origin}/200`);
+    check("sniff reports 200 and HTML", sniff200?.status === 200 && sniff200.isHtml === true, JSON.stringify(sniff200));
+
+    check("HEAD probe reports 404", (await probeStatus(`${origin}/404`)) === 404);
+    check("HEAD probe reports 503", (await probeStatus(`${origin}/503`)) === 503);
+    check("HEAD 405 falls back to GET and reports 200", (await probeStatus(`${origin}/head405`)) === 200);
+    check("a closed port is unknown, not a failure", (await probeStatus("http://127.0.0.1:1/")) === null);
+
+    // A WAF/CDN commonly answers 403 to HEAD while serving GET normally, so an
+    // error HEAD answer must not fail a page whose GET succeeds.
+    const sniff403 = await sniffContentType(`${origin}/head403`);
+    check(
+      "sniff falls back to GET on a HEAD 403 and reports the real status",
+      sniff403?.status === 200,
+      JSON.stringify(sniff403)
+    );
+    const probe403 = await probeStatus(`${origin}/head403`);
+    check("probe falls back to GET on a HEAD 403", probe403 === 200, String(probe403));
+
+    console.log("\n[bot-guard statuses — renderable, not failed]");
+
+    check("401 on HTML is renderable", isRenderableErrorStatus(401, true) === true);
+    check("403 on HTML is renderable", isRenderableErrorStatus(403, true) === true);
+    check("429 on HTML is renderable", isRenderableErrorStatus(429, true) === true);
+    check("401 on non-HTML is a failure", isRenderableErrorStatus(401, false) === false);
+    check("404 always fails", isRenderableErrorStatus(404, true) === false);
+    check("503 always fails", isRenderableErrorStatus(503, true) === false);
+    check("400 always fails", isRenderableErrorStatus(400, true) === false);
+    check("2xx is not an error status", isRenderableErrorStatus(200, true) === false);
+
+    console.log("\n[preflight wiring — the line that regressed twice]");
+
+    const botPre = await preflightStatus({ url: `${origin}/bot403`, type: "markdown" });
+    check(
+      "a 403 HTML page passes the auto-tier preflight",
+      botPre?.status === 403,
+      JSON.stringify(botPre)
+    );
+    const pre404 = await expectFetchError(() => preflightStatus({ url: `${origin}/404`, type: "markdown" }));
+    check("a 404 fails the auto-tier preflight", pre404?.statusCode === 404, String(pre404?.statusCode));
+    const preJson403 = await expectFetchError(() =>
+      preflightStatus({ url: `${origin}/json403`, type: "markdown" })
+    );
+    check("a JSON 403 fails the auto-tier preflight", preJson403?.statusCode === 403, String(preJson403?.statusCode));
+    const preTier2 = await expectFetchError(() =>
+      preflightStatus({ url: `${origin}/404`, type: "markdown", tier: "2" })
+    );
+    check("a 404 fails the tier-2 preflight", preTier2?.statusCode === 404, String(preTier2?.statusCode));
+
+    console.log("\n[fetch_web — the browser tier fails on an error status]");
+
+    const browser404 = await expectFetchError(() =>
+      fetchWeb({ url: `${origin}/404`, type: "markdown" })
+    );
+    check("auto tier 404 throws a FetchError", browser404 !== null, String(browser404));
+    check("auto tier 404 carries statusCode 404", browser404?.statusCode === 404, String(browser404?.statusCode));
+    check(
+      "auto tier 404 message names the status",
+      String(browser404?.message).includes("404"),
+      String(browser404?.message)
+    );
+
+    const tier2 = await expectFetchError(() =>
+      fetchWeb({ url: `${origin}/404`, type: "markdown", tier: "2" })
+    );
+    check("tier 2 404 throws a FetchError", tier2 !== null, String(tier2));
+    check("tier 2 404 carries statusCode 404", tier2?.statusCode === 404, String(tier2?.statusCode));
+
+    const plain503 = await expectFetchError(() =>
+      fetchWeb({ url: `${origin}/503`, type: "plain" })
+    );
+    check("plain 503 throws a FetchError", plain503 !== null, String(plain503));
+    check("plain 503 carries statusCode 503", plain503?.statusCode === 503, String(plain503?.statusCode));
+
+    console.log("\n[cache — a failed status is never cached as success]");
+    check("page cache holds no entry after a 404 failure", pageCache.size === 0, `size=${pageCache.size}`);
+
+    console.log("\n[archive=auto — a preflight 404 still reaches the rescue]");
+
+    // With no snapshot available for a loopback URL, the rescue is consulted
+    // and the ORIGINAL 404 is rethrown unchanged (not swallowed, not replaced
+    // by a rescue error). This is the defect F1 regression.
+    const rescued = await expectFetchError(() =>
+      fetchWeb({ url: `${origin}/404`, type: "markdown", archive: "auto" })
+    );
+    check("archive=auto still throws the original 404 status", rescued?.statusCode === 404, String(rescued?.statusCode));
+
+    const fetchSource = fs.readFileSync(path.resolve(process.cwd(), "src/tools/fetchWeb.ts"), "utf8");
+    check(
+      "the preflight, stitch and render failures share archiveRescue",
+      (fetchSource.match(/archiveRescue\(key, opts\)/g) ?? []).length >= 3,
+      "expected preflight, stitch and render paths to share archiveRescue"
+    );
+
+    console.log("\n[probes — the packaged User-Agent is sent]");
+    check(
+      "every probe carried the packaged User-Agent",
+      seenUserAgents.length > 0 && seenUserAgents.every((ua) => ua === USER_AGENT),
+      JSON.stringify([...new Set(seenUserAgents)])
+    );
+  } finally {
+    await new Promise<void>((resolve) => server.close(() => resolve()));
+  }
+
+  console.log("");
+  if (failures > 0) {
+    console.log(`${failures} of ${checks} check(s) FAILED`);
+    process.exitCode = 1;
+    return;
+  }
+  console.log(`all ${checks} checks passed`);
+}
+
+await main();
diff --git a/tests/chrome-only-extraction-tests.ts b/tests/chrome-only-extraction-tests.ts
new file mode 100644
index 0000000..a566233
--- /dev/null
+++ b/tests/chrome-only-extraction-tests.ts
@@ -0,0 +1,235 @@
+/**
+ * Chrome-only extraction regression tests (issue #2, defect #5).
+ * Run with: npx tsx tests/chrome-only-extraction-tests.ts
+ *
+ * The observed failure: a large SPA DOM extracted to 215 characters of banner
+ * and was returned as `ok: true`. The guard must treat "large DOM, short
+ * content, almost no prose" as an empty extraction, while a genuinely short
+ * page with a small DOM still passes (and `type: "html"` stays exempt, because
+ * its payload is markup).
+ *
+ * No network and no html2markdown binary: the guard is the enforcement point
+ * and it is exercised directly with the same shape a render produces.
+ */
+
+import {
+  CHROME_ONLY_MAX_CONTENT_CHARS,
+  CHROME_ONLY_MAX_PROSE_CHARS,
+  CHROME_ONLY_MIN_DOM_CHARS,
+  isChromeOnlyExtraction,
+  isChromeOnlyMarkdown,
+  markdownProseLength,
+  proseTextLength,
+} from "../src/extract.js";
+import { guardEmptyExtraction, chromeOnlyEligible } from "../src/tools/fetchWeb.js";
+import { FetchError } from "../src/errors.js";
+
+let failures = 0;
+let checks = 0;
+
+function check(name: string, passed: boolean, detail = ""): void {
+  checks++;
+  if (passed) {
+    console.log(`${name}: PASS`);
+  } else {
+    failures++;
+    console.log(`${name}: FAIL${detail ? ` — ${detail}` : ""}`);
+  }
+}
+
+function throwsEmpty(fn: () => void): boolean {
+  try {
+    fn();
+    return false;
+  } catch (e) {
+    return e instanceof FetchError && e.code === "empty.extraction";
+  }
+}
+
+/** The shape observed on llm-stats.com: banner image, badge links, no data. */
+const CHROME_BANNER =
+  "![LLM Stats](https://llm-stats.com/banner.png) [NEW](https://llm-stats.com/new) " +
+  "[The AI arena is free today](https://llm-stats.com/arena) " +
+  "[Open Superagent](https://llm-stats.com/superagent)";
+
+const ARTICLE_BODY = "Real benchmark content. ".repeat(120);
+
+function testHelpers(): void {
+  console.log("\n[proseTextLength / markdownProseLength / isChromeOnlyExtraction]");
+
+  check("empty string has no prose", proseTextLength("") === 0);
+  check("empty markdown has no prose", markdownProseLength("") === 0);
+
+  const chromeHtml = `<html><body><nav>${"<a href='/x'>Menu item</a>".repeat(200)}</nav><footer>${"<a href='/y'>Footer</a>".repeat(100)}</footer></body></html>`;
+  check("a 6000+ char DOM of nav and anchors yields little prose", proseTextLength(chromeHtml) < 200, String(proseTextLength(chromeHtml)));
+
+  const articleHtml = `<html><body><nav><a href='/x'>Menu</a></nav><article>${"<p>Real article prose.</p>".repeat(150)}</article></body></html>`;
+  check("an article DOM yields real prose", proseTextLength(articleHtml) > 200, String(proseTextLength(articleHtml)));
+
+  check(
+    "observed shape: 6000 DOM / 215 content / 180 prose is chrome-only",
+    isChromeOnlyExtraction({ domChars: 6000, contentChars: 215, proseChars: 180 }) === true
+  );
+  check(
+    "a genuinely short page with a small DOM is not chrome-only",
+    isChromeOnlyExtraction({ domChars: 900, contentChars: 300, proseChars: 250 }) === false
+  );
+  check(
+    "content above the cap is not chrome-only even with little prose",
+    isChromeOnlyExtraction({ domChars: 6000, contentChars: 1400, proseChars: 100 }) === false
+  );
+  check(
+    "markdown banner prose is tiny",
+    markdownProseLength(CHROME_BANNER) < CHROME_ONLY_MAX_PROSE_CHARS,
+    String(markdownProseLength(CHROME_BANNER))
+  );
+  check(
+    "thresholds are the documented values",
+    CHROME_ONLY_MIN_DOM_CHARS === 5000 &&
+      CHROME_ONLY_MAX_CONTENT_CHARS === 1200 &&
+      CHROME_ONLY_MAX_PROSE_CHARS === 200
+  );
+
+  check(
+    "raw-HTML convenience wrapper agrees for the observed shape",
+    isChromeOnlyMarkdown(CHROME_BANNER, 6000) === true
+  );
+}
+
+function testGuard(): void {
+  console.log("\n[guardEmptyExtraction — markdown only, html exempt]");
+
+  check(
+    "chrome-only markdown throws empty.extraction",
+    throwsEmpty(() =>
+      guardEmptyExtraction(CHROME_BANNER, {
+        url: "https://llm-stats.com/models/grok-4-7",
+        type: "markdown",
+        domChars: 8000,
+        source: "browsh-markdown",
+        chromeOnlyEligible: true,
+      })
+    )
+  );
+
+  check(
+    "the error names the chrome-only shape",
+    (() => {
+      try {
+        guardEmptyExtraction(CHROME_BANNER, {
+          url: "https://llm-stats.com/models/grok-4-7",
+          type: "markdown",
+          domChars: 8000,
+          source: "browsh-markdown",
+          chromeOnlyEligible: true,
+        });
+        return false;
+      } catch (e) {
+        const message = e instanceof Error ? e.message : "";
+        return message.includes("chrome-only") && message.includes("dom 8000 chars");
+      }
+    })()
+  );
+
+  check(
+    "a real article passes",
+    !throwsEmpty(() =>
+      guardEmptyExtraction(ARTICLE_BODY, {
+        url: "https://example.com/article",
+        type: "markdown",
+        domChars: 60_000,
+        source: "browsh-markdown",
+        chromeOnlyEligible: true,
+      })
+    )
+  );
+
+  check(
+    "a short page with a small DOM passes",
+    !throwsEmpty(() =>
+      guardEmptyExtraction("# Example Domain\n\nThis domain is for use in illustrative examples.", {
+        url: "https://example.com",
+        type: "markdown",
+        domChars: 900,
+        source: "browsh-markdown",
+        chromeOnlyEligible: true,
+      })
+    )
+  );
+
+  check(
+    "html stays exempt from the chrome-only rule",
+    !throwsEmpty(() =>
+      guardEmptyExtraction(CHROME_BANNER, {
+        url: "https://llm-stats.com/models/grok-4-7",
+        type: "html",
+        domChars: 8000,
+        source: "browsh-html",
+      })
+    )
+  );
+
+  check(
+    "plain is not measured against the DOM",
+    !throwsEmpty(() =>
+      guardEmptyExtraction("banner text that is short but real prose", {
+        url: "https://example.com/plain",
+        type: "plain",
+        domChars: 0,
+        source: "browsh-plain",
+      })
+    )
+  );
+
+  console.log("\n[chromeOnlyEligible — only unscoped full-page markdown]");
+
+  check("full-page markdown is eligible", chromeOnlyEligible({ type: "markdown" }) === true);
+  check("a selector slice is not eligible", chromeOnlyEligible({ type: "markdown", selector: "ul" }) === false);
+  check("toc is not eligible", chromeOnlyEligible({ type: "markdown", toc: true }) === false);
+  check("section is not eligible", chromeOnlyEligible({ type: "markdown", section: "Auth" }) === false);
+  check("focus is not eligible", chromeOnlyEligible({ type: "markdown", focus: "pricing" }) === false);
+  check("must_contain is not eligible", chromeOnlyEligible({ type: "markdown", must_contain: "x" }) === false);
+  check("stitch is not eligible", chromeOnlyEligible({ type: "markdown", stitch: true }) === false);
+  check("html is not eligible", chromeOnlyEligible({ type: "html" }) === false);
+
+  check(
+    "a short scoped verdict is not rejected as chrome-only",
+    !throwsEmpty(() =>
+      guardEmptyExtraction('NO-MATCH for "absent-term" (https://example.com/page)\n\n_(no context)_', {
+        url: "https://example.com/page",
+        type: "markdown",
+        domChars: 60_000,
+        source: "browsh-markdown",
+        chromeOnlyEligible: chromeOnlyEligible({ type: "markdown", must_contain: "absent-term" }),
+      })
+    )
+  );
+
+  check(
+    "a short toc outline is not rejected as chrome-only",
+    !throwsEmpty(() =>
+      guardEmptyExtraction("# Table of Contents\n\n- Intro (h1, ~20 chars)", {
+        url: "https://example.com/page",
+        type: "markdown",
+        domChars: 60_000,
+        source: "browsh-markdown",
+        chromeOnlyEligible: chromeOnlyEligible({ type: "markdown", toc: true }),
+      })
+    )
+  );
+}
+
+function main(): void {
+  testHelpers();
+  testGuard();
+
+  console.log("");
+  if (failures > 0) {
+    console.log(`${failures} of ${checks} check(s) FAILED`);
+    process.exitCode = 1;
+    return;
+  }
+  console.log(`all ${checks} checks passed`);
+}
+
+main();
diff --git a/tests/crawl-map-scope-tests.ts b/tests/crawl-map-scope-tests.ts
new file mode 100644
index 0000000..1d16268
--- /dev/null
+++ b/tests/crawl-map-scope-tests.ts
@@ -0,0 +1,129 @@
+/**
+ * crawl_web map scope regression tests (issue #2, defect #4).
+ * Run with: npx tsx tests/crawl-map-scope-tests.ts
+ *
+ * The defect: `mode: "map"` returned the whole host inventory in sitemap
+ * order, so a 120-entry cap filled up with an unrelated section (a changelog)
+ * and the seed's own page never appeared. `max_depth` was ignored in map mode.
+ *
+ * No network: the pure helpers and the ordering function are exercised
+ * directly against hand-built candidate lists.
+ */
+
+import {
+  orderMapCandidates,
+  pathAffinity,
+  relativePathDepth,
+} from "../src/tools/crawlWeb.js";
+
+let failures = 0;
+let checks = 0;
+
+function check(name: string, passed: boolean, detail = ""): void {
+  checks++;
+  if (passed) {
+    console.log(`${name}: PASS`);
+  } else {
+    failures++;
+    console.log(`${name}: FAIL${detail ? ` — ${detail}` : ""}`);
+  }
+}
+
+const SEED = "https://opencode.ai/console/go";
+
+function testHelpers(): void {
+  console.log("\n[pathAffinity / relativePathDepth]");
+
+  check("the seed itself is affinity 3", pathAffinity(SEED, SEED) === 3);
+  check("a path under the seed is affinity 2", pathAffinity(SEED, "https://opencode.ai/console/go/settings") === 2);
+  check("a same-host unrelated path is affinity 1", pathAffinity(SEED, "https://opencode.ai/changelog") === 1);
+  check("another host is affinity 0", pathAffinity(SEED, "https://example.com/console/go") === 0);
+  check("the seed depth is 0", relativePathDepth(SEED, SEED) === 0);
+  check("one level below is depth 1", relativePathDepth(SEED, "https://opencode.ai/console/go/step") === 1);
+  check("two levels below is depth 2", relativePathDepth(SEED, "https://opencode.ai/console/go/a/b") === 2);
+  check(
+    "an unrelated path sorts last",
+    relativePathDepth(SEED, "https://opencode.ai/changelog") === Number.MAX_SAFE_INTEGER
+  );
+  check(
+    "a file-shaped seed scopes to its parent directory",
+    relativePathDepth("https://example.com/guide/intro.html", "https://example.com/guide/next") === 1
+  );
+  check(
+    "a root seed treats every path as inside the scope",
+    relativePathDepth("https://example.com/", "https://example.com/a/b") === 2
+  );
+}
+
+function testOrdering(): void {
+  console.log("\n[orderMapCandidates]");
+
+  const sitemapOrder = [
+    "https://opencode.ai/changelog",
+    "https://opencode.ai/changelog/v2.4.2",
+    "https://opencode.ai/changelog/v2.4.1",
+    "https://opencode.ai/console/go/settings",
+    "https://opencode.ai/about",
+  ];
+  const ordered = orderMapCandidates(SEED, sitemapOrder);
+  check("the seed is always first", ordered[0] === SEED, JSON.stringify(ordered.slice(0, 3)));
+  check(
+    "seed-path URLs outrank unrelated host paths",
+    ordered.indexOf("https://opencode.ai/console/go/settings") <
+      ordered.indexOf("https://opencode.ai/changelog"),
+    JSON.stringify(ordered)
+  );
+  check("no candidate is duplicated by the seed insert", new Set(ordered).size === ordered.length);
+
+  // 200 unrelated URLs must not crowd out the seed's own subtree.
+  const crowded = Array.from({ length: 200 }, (_, i) => `https://opencode.ai/changelog/v2.4.${i}`);
+  crowded.push("https://opencode.ai/console/go/logs");
+  const crowdedOrdered = orderMapCandidates(SEED, crowded);
+  check("the map is capped at 120", crowdedOrdered.length === 120, `len=${crowdedOrdered.length}`);
+  check("the seed survives the cap", crowdedOrdered[0] === SEED);
+  check(
+    "the seed-path URL survives the cap",
+    crowdedOrdered.includes("https://opencode.ai/console/go/logs")
+  );
+
+  check(
+    "the seed is present even when the sitemap never listed it",
+    orderMapCandidates(SEED, ["https://opencode.ai/about"])[0] === SEED
+  );
+  check(
+    "a seed that appears in its own sitemap is not duplicated",
+    orderMapCandidates(SEED, [SEED, "https://opencode.ai/about"]).filter((u) => u === SEED).length === 1
+  );
+
+  console.log("\n[max_depth in map mode]");
+
+  const deep = [
+    "https://opencode.ai/console/go/a",
+    "https://opencode.ai/console/go/a/b",
+    "https://opencode.ai/console/go/a/b/c",
+  ];
+  const depthOne = orderMapCandidates(SEED, deep, 1);
+  check("explicit max_depth 1 keeps the seed", depthOne[0] === SEED);
+  check("explicit max_depth 1 keeps one level below", depthOne.includes("https://opencode.ai/console/go/a"));
+  check("explicit max_depth 1 drops two levels below", !depthOne.includes("https://opencode.ai/console/go/a/b"));
+  check("explicit max_depth 0 keeps the seed only", orderMapCandidates(SEED, deep, 0).length === 1);
+  check(
+    "absent max_depth keeps deeper URLs",
+    orderMapCandidates(SEED, deep).includes("https://opencode.ai/console/go/a/b/c")
+  );
+}
+
+function main(): void {
+  testHelpers();
+  testOrdering();
+
+  console.log("");
+  if (failures > 0) {
+    console.log(`${failures} of ${checks} check(s) FAILED`);
+    process.exitCode = 1;
+    return;
+  }
+  console.log(`all ${checks} checks passed`);
+}
+
+main();
diff --git a/tests/deadline-budget-tests.ts b/tests/deadline-budget-tests.ts
new file mode 100644
index 0000000..0de3402
--- /dev/null
+++ b/tests/deadline-budget-tests.ts
@@ -0,0 +1,191 @@
+/**
+ * DeadlineBudget regression tests (issue #2, defects #1 and #2).
+ * Run with: npx tsx tests/deadline-budget-tests.ts
+ *
+ * No network, no browser. The budget is pure timing logic, so the whole
+ * contract is provable here:
+ *  - the post-expiry cheap-fallback slice is bounded and never exceeds half
+ *    the caller's budget
+ *  - a never-paused budget is bounded by its own budget
+ *  - a paused budget is bounded by budget + queue allowance (the backstop), so
+ *    a lost resume can never hang a caller
+ *  - pause is refcounted and idempotent
+ */
+
+import {
+  CHEAP_FALLBACK_MAX_MS,
+  CHEAP_FALLBACK_MIN_MS,
+  DEFAULT_QUEUE_ALLOWANCE_MS,
+  DeadlineBudget,
+  cheapFallbackSliceMs,
+  type DeadlineExpiryReason,
+} from "../src/deadline.js";
+
+let failures = 0;
+let checks = 0;
+
+function check(name: string, passed: boolean, detail = ""): void {
+  checks++;
+  if (passed) {
+    console.log(`${name}: PASS`);
+  } else {
+    failures++;
+    console.log(`${name}: FAIL${detail ? ` — ${detail}` : ""}`);
+  }
+}
+
+function eq(name: string, actual: unknown, expected: unknown): void {
+  check(name, Object.is(actual, expected), `got ${String(actual)}, want ${String(expected)}`);
+}
+
+function sleep(ms: number): Promise<void> {
+  return new Promise((resolve) => setTimeout(resolve, ms));
+}
+
+async function testSlice(): Promise<void> {
+  console.log("\n[cheapFallbackSliceMs — one bounded slice]");
+  eq("1500ms budget -> 750ms", cheapFallbackSliceMs(1500), 750);
+  eq("500ms budget -> 250ms floor", cheapFallbackSliceMs(500), 250);
+  eq("200ms budget -> 250ms floor", cheapFallbackSliceMs(200), 250);
+  eq("0 budget -> 250ms floor", cheapFallbackSliceMs(0), 250);
+  eq("NaN budget -> 250ms floor", cheapFallbackSliceMs(Number.NaN), 250);
+  eq("100000ms budget -> 2000ms cap", cheapFallbackSliceMs(100_000), 2000);
+  eq("4000ms budget -> 2000ms cap", cheapFallbackSliceMs(4000), 2000);
+  eq("1001ms budget -> 500ms half", cheapFallbackSliceMs(1001), 500);
+  check(
+    "slice never exceeds half the budget for a legal 500ms+ budget",
+    cheapFallbackSliceMs(500) <= 500,
+    `${cheapFallbackSliceMs(500)}`
+  );
+  check("slice constants are coherent", CHEAP_FALLBACK_MIN_MS <= CHEAP_FALLBACK_MAX_MS);
+}
+
+async function testExpiry(): Promise<void> {
+  console.log("\n[DeadlineBudget — expiry]");
+
+  // A never-paused budget fires on its own budget and aborts the signal.
+  {
+    let reason: DeadlineExpiryReason | null = null;
+    const budget = new DeadlineBudget(50, { onExpire: (r) => { reason = r; } });
+    await sleep(300);
+    check("unpaused budget fires as budget", reason === "budget", String(reason));
+    check("unpaused budget aborts its signal", budget.signal.aborted === true);
+    check("unpaused budget reports expired", budget.expired === true);
+    budget.dispose();
+  }
+
+  // A paused budget that is never resumed is bounded by the backstop.
+  {
+    let reason: DeadlineExpiryReason | null = null;
+    const budget = new DeadlineBudget(60, {
+      queueAllowanceMs: 60,
+      onExpire: (r) => { reason = r; },
+    });
+    budget.pause();
+    await sleep(400);
+    check("paused-never-resumed fires as backstop", reason === "backstop", String(reason));
+    check("backstop aborts the signal", budget.signal.aborted === true);
+    budget.dispose();
+  }
+
+  // dispose() before expiry must not fire.
+  {
+    let fired = false;
+    const budget = new DeadlineBudget(50, { onExpire: () => { fired = true; } });
+    await sleep(10);
+    budget.dispose();
+    await sleep(250);
+    check("dispose() before expiry does not fire", fired === false);
+    check("dispose() does not abort the signal", budget.signal.aborted === false);
+  }
+
+  // resume() after expiry is a no-op and never fires twice.
+  {
+    let fires = 0;
+    const budget = new DeadlineBudget(20, { onExpire: () => { fires++; } });
+    await sleep(150);
+    budget.resume();
+    budget.resume();
+    check("resume after expiry does not fire again", fires === 1, `fires=${fires}`);
+    budget.dispose();
+  }
+}
+
+async function testPause(): Promise<void> {
+  console.log("\n[DeadlineBudget — pause semantics]");
+
+  // Refcount: two pauses need two resumes.
+  {
+    const budget = new DeadlineBudget(500);
+    budget.pause();
+    budget.pause();
+    budget.resume();
+    check("refcount keeps the budget paused after one resume", budget.paused() === true);
+    budget.resume();
+    check("second resume unpauses", budget.paused() === false);
+    budget.dispose();
+  }
+
+  // Remaining time is frozen while paused.
+  {
+    const budget = new DeadlineBudget(1000);
+    await sleep(30);
+    budget.pause();
+    const first = budget.remainingMs();
+    await sleep(120);
+    const second = budget.remainingMs();
+    check(
+      "remainingMs stays frozen while paused",
+      Math.abs(second - first) <= 20,
+      `${first} -> ${second}`
+    );
+    budget.dispose();
+  }
+
+  // Acceptance proof for defect #2: a 100ms budget does not expire during a
+  // 200ms queue wait, and the full work budget is still available afterwards —
+  // the wait is another caller's work, not this caller's.
+  {
+    let expired = false;
+    const budget = new DeadlineBudget(100, { onExpire: () => { expired = true; } });
+    budget.pause();
+    await sleep(200);
+    check("budget does not expire during a longer queue wait", expired === false);
+    check("budget is still not expired while paused", budget.expired === false);
+    budget.resume();
+    check("the work budget survives the queue wait", budget.remainingMs() > 50, String(budget.remainingMs()));
+    check("resume does not expire an unspent budget", budget.expired === false);
+    budget.dispose();
+  }
+
+  // A pause swallowed by an already-expired budget is a no-op.
+  {
+    const budget = new DeadlineBudget(10);
+    await sleep(80);
+    budget.pause();
+    check("pause after expiry leaves the budget expired", budget.expired === true);
+    check("pause after expiry keeps the signal aborted", budget.signal.aborted === true);
+    budget.dispose();
+  }
+
+  check(
+    "default queue allowance mirrors the browser queue ceiling",
+    DEFAULT_QUEUE_ALLOWANCE_MS === 600_000
+  );
+}
+
+async function main(): Promise<void> {
+  await testSlice();
+  await testExpiry();
+  await testPause();
+
+  console.log("");
+  if (failures > 0) {
+    console.log(`${failures} of ${checks} check(s) FAILED`);
+    process.exitCode = 1;
+    return;
+  }
+  console.log(`all ${checks} checks passed`);
+}
+
+await main();
diff --git a/tests/render-queue-pause-tests.ts b/tests/render-queue-pause-tests.ts
new file mode 100644
index 0000000..ad8591d
--- /dev/null
+++ b/tests/render-queue-pause-tests.ts
@@ -0,0 +1,139 @@
+/**
+ * RenderQueue pause-hook regression tests (issue #2, defect #2).
+ * Run with: npx tsx tests/render-queue-pause-tests.ts
+ *
+ * No network, no browser. The queue is exported and testable directly
+ * (docs/architecture.md §3.2). The contract under test: the wait hooks bracket
+ * ONLY the time a caller actually spends waiting for the slot, close exactly
+ * once on every outcome (grant, timeout, abort), and never fire for an
+ * immediately-granted acquire.
+ */
+
+import { RenderQueue, type QueueWaitHooks } from "../src/browshManager.js";
+
+let failures = 0;
+let checks = 0;
+
+function check(name: string, passed: boolean, detail = ""): void {
+  checks++;
+  if (passed) {
+    console.log(`${name}: PASS`);
+  } else {
+    failures++;
+    console.log(`${name}: FAIL${detail ? ` — ${detail}` : ""}`);
+  }
+}
+
+function tick(): Promise<void> {
+  return new Promise((resolve) => setTimeout(resolve, 0));
+}
+
+function recorder(events: string[]): QueueWaitHooks {
+  return {
+    onQueueWaitStart: () => events.push("start"),
+    onQueueWaitEnd: () => events.push("end"),
+  };
+}
+
+function count(events: string[], value: string): number {
+  return events.filter((e) => e === value).length;
+}
+
+async function testHooks(): Promise<void> {
+  console.log("\n[RenderQueue — wait hooks]");
+
+  // A free slot is granted without a wait, so neither hook fires.
+  {
+    const q = new RenderQueue(5_000);
+    const events: string[] = [];
+    const out = await q.acquire(undefined, recorder(events));
+    check("free slot is granted", out.granted === true);
+    check("free slot fires no wait hooks", events.length === 0, JSON.stringify(events));
+    q.release();
+  }
+
+  // A queued acquire is bracketed exactly once, and the close precedes the grant.
+  {
+    const q = new RenderQueue(5_000);
+    const events: string[] = [];
+    await q.acquire();
+    const pending = q.acquire(undefined, recorder(events));
+    await tick();
+    check("second waiter starts exactly one pause", count(events, "start") === 1, JSON.stringify(events));
+    q.release();
+    const out = await pending;
+    events.push("resolved");
+    check("queued acquire is granted", out.granted === true);
+    check("second waiter ends exactly one pause", count(events, "end") === 1, JSON.stringify(events));
+    check(
+      "pause closes before the grant resolves",
+      events.indexOf("end") >= 0 && events.indexOf("end") < events.indexOf("resolved"),
+      JSON.stringify(events)
+    );
+    q.release();
+  }
+
+  // A queue-timeout still closes the pause exactly once.
+  {
+    const q = new RenderQueue(20);
+    const events: string[] = [];
+    await q.acquire();
+    const out = await q.acquire(undefined, recorder(events));
+    check(
+      "queue timeout is reported",
+      out.granted === false && out.reason === "queue-timeout",
+      JSON.stringify(out)
+    );
+    check("queue timeout starts one pause", count(events, "start") === 1, JSON.stringify(events));
+    check("queue timeout ends one pause", count(events, "end") === 1, JSON.stringify(events));
+    q.release();
+  }
+
+  // An aborted waiter still closes the pause exactly once.
+  {
+    const q = new RenderQueue(60_000);
+    const events: string[] = [];
+    await q.acquire();
+    const controller = new AbortController();
+    const pending = q.acquire(controller.signal, recorder(events));
+    await tick();
+    controller.abort();
+    const out = await pending;
+    check(
+      "aborted waiter is reported as aborted",
+      out.granted === false && out.reason === "aborted",
+      JSON.stringify(out)
+    );
+    check("abort starts one pause", count(events, "start") === 1, JSON.stringify(events));
+    check("abort ends one pause", count(events, "end") === 1, JSON.stringify(events));
+    q.release();
+  }
+
+  // Hooks absent: identical behaviour, no events anywhere.
+  {
+    const q = new RenderQueue(5_000);
+    await q.acquire();
+    const pending = q.acquire();
+    await tick();
+    q.release();
+    const out = await pending;
+    check("hooks-absent acquire is granted normally", out.granted === true);
+    check("hooks-absent queue holds no waiter after hand-off", q.pending === 0 && q.isBusy === true);
+    q.release();
+    check("hooks-absent slot frees", q.isBusy === false);
+  }
+}
+
+async function main(): Promise<void> {
+  await testHooks();
+
+  console.log("");
+  if (failures > 0) {
+    console.log(`${failures} of ${checks} check(s) FAILED`);
+    process.exitCode = 1;
+    return;
+  }
+  console.log(`all ${checks} checks passed`);
+}
+
+await main();
diff --git a/tests/search-timeout-hardening-tests.ts b/tests/search-timeout-hardening-tests.ts
index bbfd9a1..dc2ff9a 100644
--- a/tests/search-timeout-hardening-tests.ts
+++ b/tests/search-timeout-hardening-tests.ts
@@ -25,6 +25,7 @@
 import fs from "node:fs";
 import {
   BROWSH_STARTUP_TIMEOUT_MESSAGE,
+  BROWSH_QUEUE_TIMEOUT_MS,
   DEFAULT_HEALTH_PROBE_TIMEOUT_MS,
   DEFAULT_QUEUE_TIMEOUT_MS,
   DEFAULT_RENDER_TIMEOUT_MS,
@@ -33,6 +34,7 @@ import {
   isStartupProbeTimeout,
   resolveRenderTimeouts,
 } from "../src/browshManager.js";
+import { cheapFallbackSliceMs } from "../src/deadline.js";
 import { FetchError } from "../src/errors.js";
 import {
   ENRICH_BUDGET_MS,
@@ -230,15 +232,26 @@ function testLadder(): void {
   const queue = DEFAULT_QUEUE_TIMEOUT_MS;
   const search = resolveSearchDeadline(undefined);

-  // The invariant: a queued render must be able to finish inside the search
-  // budget. queue is the longest a render may wait for the slot, and render is
-  // how long it then needs — a search budget below their sum aborts renders
-  // that were still legitimately queued, which is the failure this ladder
-  // exists to prevent.
+  // Pause semantics (issue #2, defect #2): a search's wall clock may now
+  // legitimately exceed `SEARCH_DEADLINE_MS` by the queue wait it sat out,
+  // because that wait is another caller's work. The documented upper bound is
+  // therefore `SEARCH_DEADLINE_MS + BROWSH_QUEUE_TIMEOUT_MS`, enforced by the
+  // DeadlineBudget backstop. What must still hold is that one queued render
+  // fits inside that bound, and that a search funds at least one render.
   check(
-    `search budget (${search}) covers queue + render (${queue + render})`,
-    search >= queue + render,
-    `${search} < ${queue + render}`
+    `search budget (${search}) funds at least one render (${render})`,
+    search >= render,
+    `${search} < ${render}`
+  );
+  check(
+    `the wall-clock bound (${search + BROWSH_QUEUE_TIMEOUT_MS}) covers queue + render (${queue + render})`,
+    search + BROWSH_QUEUE_TIMEOUT_MS >= queue + render,
+    `${search + BROWSH_QUEUE_TIMEOUT_MS} < ${queue + render}`
+  );
+  check(
+    "the post-expiry cheap fallback tail is bounded to 2000ms",
+    cheapFallbackSliceMs(search) === 2000,
+    String(cheapFallbackSliceMs(search))
   );

   // The queue budget must fund at least two renders: the worst single-query
@@ -280,9 +293,9 @@ function testLadder(): void {
   const live = resolveRenderTimeouts(process.env);
   const liveSearch = resolveSearchDeadline(process.env.SEARCH_DEADLINE_MS ? Number(process.env.SEARCH_DEADLINE_MS) : undefined);
   check(
-    `env-resolved ladder holds: search (${liveSearch}) covers queue + render (${live.queue + live.render})`,
-    liveSearch >= live.queue + live.render,
-    `env BROWSH_QUEUE_TIMEOUT_MS/BROWSH_REQUEST_TIMEOUT_MS/SEARCH_DEADLINE_MS break the ladder`
+    `env-resolved search (${liveSearch}) funds one render (${live.render})`,
+    liveSearch >= live.render,
+    "env SEARCH_DEADLINE_MS < BROWSH_REQUEST_TIMEOUT_MS"
   );
   check(
     `env-resolved queue (${live.queue}) funds two renders (${live.render * 2})`,
diff --git a/tests/version-single-source-tests.ts b/tests/version-single-source-tests.ts
new file mode 100644
index 0000000..33da33e
--- /dev/null
+++ b/tests/version-single-source-tests.ts
@@ -0,0 +1,123 @@
+/**
+ * Version single-source regression tests (issue #2, defect #7).
+ * Run with: npx tsx tests/version-single-source-tests.ts
+ *
+ * The cheap search fallback used to advertise `blowsh-mcp/2.3.2` while the
+ * package was 2.9.2. One literal now lives in `src/version.ts` and this test
+ * ties it to `package.json`, so the constant cannot drift again.
+ *
+ * `src/server.ts` self-starts its transport on import, so it is read as TEXT,
+ * never imported (importing it would start a stdio server and hang the suite).
+ */
+
+import fs from "node:fs";
+import path from "node:path";
+import { USER_AGENT, VERSION } from "../src/version.js";
+
+let failures = 0;
+let checks = 0;
+
+function check(name: string, passed: boolean, detail = ""): void {
+  checks++;
+  if (passed) {
+    console.log(`${name}: PASS`);
+  } else {
+    failures++;
+    console.log(`${name}: FAIL${detail ? ` — ${detail}` : ""}`);
+  }
+}
+
+function read(rel: string): string {
+  return fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
+}
+
+/** Recursively list every file under a directory. */
+function walk(dir: string): string[] {
+  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
+    const full = path.join(dir, entry.name);
+    return entry.isDirectory() ? walk(full) : [full];
+  });
+}
+
+function main(): void {
+  console.log("\n[version — one literal, tied to package.json]");
+
+  const pkg = JSON.parse(read("package.json")) as { version: string };
+  check("VERSION equals package.json version", pkg.version === VERSION, `${pkg.version} vs ${VERSION}`);
+  check("USER_AGENT reports the same version", USER_AGENT === `blowsh-mcp/${VERSION}`);
+  check("the version is newer than the release the issue reported", VERSION > "2.9.2", VERSION);
+
+  console.log("\n[server — the reported version comes from the constant]");
+  const server = read("src/server.ts");
+  check("server imports VERSION", /import\s*\{\s*VERSION\s*\}\s*from\s*"\.\/version\.js"/.test(server));
+  check("server reports VERSION", server.includes("version: VERSION"));
+  check("server holds no hardcoded 2.9.x version literal", !/version:\s*"2\.9\.\d+"/.test(server));
+
+  console.log("\n[batch description — sequential, not 'at once']");
+  check(
+    "the batch description says sequentially",
+    server.includes("Fetch up to 10 URLs sequentially, reusing the render cache.")
+  );
+  check("the old 'in one call' wording is gone", !server.includes("in one call, reusing the render cache"));
+
+  console.log("\n[search fallback — no stale User-Agent]");
+  const search = read("src/tools/searchWeb.ts");
+  check("search imports USER_AGENT", /import\s*\{\s*USER_AGENT\s*\}\s*from\s*"\.\.\/version\.js"/.test(search));
+  check("the stale 2.3.2 User-Agent is gone", !search.includes("blowsh-mcp/2.3.2"));
+  check("the fallback sends USER_AGENT", search.includes('"User-Agent": USER_AGENT'));
+
+  console.log("\n[src tree — no module may carry a stale User-Agent]");
+
+  const stale: string[] = [];
+  for (const file of walk(path.resolve(process.cwd(), "src"))) {
+    if (!file.endsWith(".ts")) continue;
+    const rel = path.relative(process.cwd(), file).split(path.sep).join("/");
+    if (rel === "src/version.ts") continue; // the drift comment names the old literal
+    if (read(rel).includes("blowsh-mcp/2.3.2")) stale.push(rel);
+  }
+  check("no stale 2.3.2 literal remains under src/", stale.length === 0, stale.join(", "));
+
+  console.log("\n[concurrency wording — no surface may claim parallel rendering]");
+
+  // The engines render one at a time on one browser slot and variants run
+  // sequentially. A doc or schema that still says otherwise mis-sizes client
+  // expectations, so the wording is asserted like any other contract.
+  const docModel = read("docs/data_model.md");
+  const arch = read("docs/architecture.md");
+  const searchSrc = read("src/tools/searchWeb.ts");
+  const serverSrc = read("src/server.ts");
+  check(
+    "server schema does not claim variants are searched in parallel",
+    !serverSrc.includes("Searched in parallel")
+  );
+  check(
+    "searchWeb JSDoc does not claim concurrent engines",
+    !searchSrc.includes("rendered concurrently")
+  );
+  check(
+    "searchWeb JSDoc does not claim parallel variants",
+    !searchSrc.includes("Query variants run in parallel")
+  );
+  check(
+    "data_model does not claim concurrent engines",
+    !docModel.includes("rendered concurrently")
+  );
+  check(
+    "architecture does not claim concurrent pool engines",
+    !arch.includes("Mojeek) concurrently")
+  );
+  check(
+    "architecture does not claim parallel variants",
+    !arch.includes("query_variants` (parallel")
+  );
+
+  console.log("");
+  if (failures > 0) {
+    console.log(`${failures} of ${checks} check(s) FAILED`);
+    process.exitCode = 1;
+    return;
+  }
+  console.log(`all ${checks} checks passed`);
+}
+
+main();
```
<!-- END_GIT_DIFF -->
