# src/tools — Decisions

Chronological Architectural Decision Records for the MCP tool handlers. Newest last. Each entry: Context, Decision, Consequences, Rollback.

## 2026-11-11 — `fetch_web` empty extraction is a hard error, not a flagged success

**Context.** `fetch_web({ url, type: "markdown" })` returned a one-byte body (`"\n"`) with no error for a JS-heavy SPA behind bot protection, while the same call shape on a normal docs page returned ~17 KB. The render pipeline had no post-condition: `renderOnce` returned whatever the readability pass plus `html2markdown` produced, and `fetchWebInner` cached and served it. A caller could not distinguish "the page is empty" from "the renderer produced a shell and the extractor found nothing" — the worst failure shape for a research tool.

**Decision.** An empty or unreadable extraction throws `FetchError` with the stable code `empty.extraction` and the message `empty extraction for <url> via <source> [dom N chars, text M chars]`. One guard (`guardEmptyExtraction`) sits at the `render()` exit so every renderer branch is covered; the stitch, archive-snapshot, and pdf paths call the same guard because they bypass `render()`. Text types (`markdown`/`plain`/`pdf`) fail on whitespace-only output or output with no readable text; `type: "html"` fails only on a blank DOM, since its payload is markup and a shell is still diagnosable. Markdown retries once from the full DOM when the readability pass narrowed to an empty shell. Nothing empty is cached.

**Alternatives rejected.** (a) A flagged success (`emptyExtraction: true` plus a diagnostic in the body) — it keeps the "looks like success" shape the bug report is about, and AGENTS.md forbids error-shaped successes. (b) Guarding each of the seven `renderOnce` return sites — duplicated branches, easy to miss on the next renderer path.

**Consequences.** Image-only pages, PDF shells, and login walls that previously returned an empty string now throw. Agents get an actionable error naming the URL, the renderer branch, the DOM size, and the extracted text size. `renderOnce` now returns `RenderResult` instead of a bare string, which is the seam tests stub (Browsh and html2markdown are external binaries, absent on the dev host).

**Rollback.** The threshold and the failure behaviour are one branch in `guardEmptyExtraction` plus one constant (`EMPTY_EXTRACTION_CODE`); removing the guard call in `render()` and the three bypass call sites restores the previous empty-success behaviour.

## 2026-11-13 — Parallel searches were serialized behind an unbounded render queue

**Context.** Multi-step parallel `search_web` calls (especially with `query_variants`) failed or timed out. The chain is not actually parallel: every render goes through one FIFO slot in `browshManager`, and `search_web` issues up to 6 renders per query (Tier 1 Google, Tier 2 Startpage, Tier 3 consensus pool of 4). With 3 queries that is 18 serialized renders. Two things made it worse: the per-render axios timeout started only *after* the slot was granted, so queue wait was unbounded and invisible to the caller; and `search_web` had no outer deadline unless the caller passed `deadline_ms`, so the client gave up while the server was still rendering.

**Decision.** Bound and abort the queue wait, then stop paying for dead tiers.

1. `RenderQueue` (extracted from `BrowshManager` so the contract is testable without a browser) takes the request's `AbortSignal` and a `BROWSH_QUEUE_TIMEOUT_MS` budget (default 600000 ms). A queued render that is cancelled or waits too long fails with an honest `FetchError`. A waiter that gives up stays in the queue marked `aborted`; `release()` skips it, so the slot is never handed to a settled promise.
2. `BROWSH_REQUEST_TIMEOUT_MS` default raised 30000 → 180000 ms, so a merely slow page is no longer a failed render. Raising a per-render timeout alone is incoherent — it sits in a ladder with the queue bound and the search budget (see the ladder ADR below), so all four budgets moved together.
3. A blocked-engine breaker remembers an engine whose page matched `isBlockedPage()` for 10 minutes and skips it on later searches. The breaker may only skip an engine while another candidate is untried, so it can never empty a working search.
4. `search_web` now runs under a budget for every call: `deadline_ms` when given, otherwise `SEARCH_DEADLINE_MS` (default 900000 ms). On expiry it aborts its in-flight renders (releasing the slot) and returns cheap-fallback partials or an honest `deadline.hit`. The `deadline_ms` ceiling rose 600000 → 1800000 ms.
5. Enrichment is clamped to the remaining search budget and each fetch inherits that remaining window.

**Alternatives rejected.** (a) First-success abort of the consensus pool — it would collapse the 4-engine consensus into winner-takes-all and break the documented ranking contract. (b) Shrinking the pool to two engines — same contract violation. Latency was recovered from dead tiers and bounded waits instead. (c) Bounding only the queue wait and leaving the overall call unbounded — the call could still run far past any client timeout.

**Consequences.** A render that would previously wait forever now fails with an honest error naming the queue wait. A search that exceeds its budget fails with `deadline.hit` at 180 s instead of hanging, which is a visible behaviour change for callers on very slow hosts; `deadline_ms` overrides it. A bot-blocked engine stops costing renders for 10 minutes, so the first search after a block still pays, later ones do not. `RenderQueue` is exported and covered by `tests/search-timeout-hardening-tests.ts` (no browser, no network).

**Rollback.** Each change is an independent edit: restore the `BROWSH_REQUEST_TIMEOUT_MS` and `SEARCH_DEADLINE_MS` defaults in `.env.example`, delete the breaker block in `searchWeb.ts`, and restore the previous `acquire()`/`release()` pair. The new env knobs are additive, so removing their use restores the previous behaviour exactly. The queue timer must stay referenced (not `unref()`ed) — an unreferenced queue timer never fires and turns the queue budget into a no-op.

## 2026-11-13 — The four timeout budgets are one ladder, not four knobs

**Context.** The first pass raised the per-render timeout to 90 s and left the search budget at 180 s. Those two numbers contradict each other: the queue wait alone was allowed 240 s, so the search budget could expire before the queue bound ever mattered, and 180 s funds only two of the up-to-six renders a query needs. Raising `BROWSH_REQUEST_TIMEOUT_MS` on its own (the literal request) would have made this worse, because a longer render inside a fixed budget means fewer renders fit.

**Decision.** Treat the budgets as one ladder and state the invariant: `SEARCH_DEADLINE_MS ≥ BROWSH_QUEUE_TIMEOUT_MS + BROWSH_REQUEST_TIMEOUT_MS`, and the queue funds at least two renders (`queue ≥ 2 × render`). Defaults moved together:

| Knob | Was | Now |
| --- | --- | --- |
| `BROWSH_REQUEST_TIMEOUT_MS` | 90000 | 180000 |
| `BROWSH_QUEUE_TIMEOUT_MS` | 240000 | 600000 |
| `SEARCH_DEADLINE_MS` | 180000 | 900000 |
| `ENRICH_BUDGET_MS` | 45000 | 180000 |
| `BROWSH_STARTUP_TIMEOUT_MS` | 60000 | 120000 |
| `deadline_ms` ceiling | 600000 | 1800000 |

The invariant is asserted in `tests/search-timeout-hardening-tests.ts` (the `timeout ladder` group) rather than four separate literal checks, so a future edit that raises one knob alone fails there with the actual arithmetic printed. Verified by lowering `SEARCH_DEADLINE_MS` to 300000: the suite reports `search budget (300000) covers queue + render (780000): FAIL — 300000 < 780000` and exits 1.

**Alternatives rejected.** (a) Raising only the render timeout, as literally requested — it breaks the budget arithmetic and produces more false timeouts, not fewer. (b) Removing the queue bound and relying on the search deadline alone — that reintroduces the unbounded wait the first pass fixed. (c) Hardcoding the invariant as a startup assertion that refuses to boot — a bad env value should still start and fail honestly per request, not take the server down.

**Consequences.** A slow host can now complete a full tier chain inside one budget. Worst-case latency for a single search rose from 180 s to 900 s, which is the point: the previous ceiling was too low to ever succeed on a cold or busy host. `BROWSH_STARTUP_TIMEOUT_MS` rose to 120 s so a slow cold start no longer fails the first fetch. The `deadline_ms` ceiling rose to 1800000 ms in the schema, the runtime clamp, and the docs together, so a schema-valid value can never be silently clamped lower again.

**Rollback.** Every value is an env knob with the previous number as a one-line edit; the ladder assertion reads the exported constants (`DEFAULT_RENDER_TIMEOUT_MS`, `DEFAULT_QUEUE_TIMEOUT_MS`, `DEFAULT_STARTUP_TIMEOUT_MS`, `ENRICH_BUDGET_MS`, `resolveSearchDeadline`), so restoring the old numbers restores the old behaviour and the old assertion results.

## 2026-11-17 — Variants are sequential and enrichment sheds under load

**Context.** A live singleton with two parallel `query_variants` searches and enrichment could put ~27 renders into one serialized browser slot. Logs showed the queue reaching 20 waiters and 58 callers aborting before their deadline. The engine tiers inside one query were already bounded; the unbounded part was the multiplication across variants and the optional enrichment fetches layered on top.

**Decision.** Run `query_variants` in a `for` loop, awaiting each `searchSingleQuery` before starting the next, then merge with the same `mergeResults`/dedup logic. Add `browserQueueLoaded()` over `browshManager.queuePressure` and skip enrichment when the slot is busy or has pending waiters. Engine tiers, consensus ranking, blocked-engine breaker, and all four timeout defaults stay unchanged.

**Alternatives rejected.** (a) Lowering the timeout ladder — rejected in the server-side ADR of the same date; it fights a recorded decision and does not reduce render count. (b) Aborting the consensus pool on first success — rejected earlier as a contract violation; still rejected. (c) Dropping variants entirely — rejected, it loses recall the feature exists to provide.

**Consequences.** Multi-variant calls take longer in the best case because their queries no longer overlap, but they no longer collapse the shared queue under load. Enrichment is best-effort by contract, so shedding it under pressure does not change the organic result set. Coverage: `tests/browser-crash-circuit-tests.ts` verifies the pressure helper and the pure circuit; the existing timeout-ladder suite still passes unchanged.

**Rollback.** Replace the `for` loop with the previous `Promise.all(queries.map(...))` and remove the two `&& !browserQueueLoaded()` guards. No env default or schema changes are involved.

## 2026-11-17 — A fired budget throws, it never breaks into a partial answer

**Context.** QA rejected the sequential variant loop's `if (budgetController.signal.aborted) break;`. If the global budget expired after one variant finished but before the next started, the loop merged the partial set and returned it as a complete answer. With no variant finished it returned a bare empty success. Both hide deadline expiry and skip the cheap fallback.

**Decision.** Replace `break` with `throw createDeadlineError(...)` carrying the remaining budget and the current query text. The existing per-query `catch` still rethrows `isDeadlineHitError` and maps other errors to an empty per-query array, so only a genuine global abort short-circuits. `isQueueLoaded(pressure)` is exported as a pure helper so the pressure contract is testable without a browser.

**Consequences.** Deadline expiry always surfaces as `deadline.hit`; the outer race runs `fetchCheapFallback` as designed. Merge order and dedup are unchanged.

**Rollback.** Restore `if (budgetController.signal.aborted) break;` and inline the pressure check. No env or schema changes.

## 2026-11-26 — Wayback API failure is retried, then rescued through CDX

**Context.** `classifyWaybackAvailability` treated an HTTP 200 payload carrying `error: { code: "timeout" }` and empty `archived_snapshots` as a genuine miss. Popular URLs such as `https://www.yahoo.com` therefore failed `archive="only"` even though CDX returned a valid snapshot. The rescue also treated empty-extraction failures as non-hard, so a failed live render could not fall back to an archived page.

**Decision.** Keep the availability API as the low-latency fast path. Classify error-bearing payloads as `api-error`, retry availability once on payload or transport failure, then query the SSRF-guarded CDX endpoint with `filter=statuscode:200&limit=1`. Preserve `no-snapshot` only for an error-free availability miss or an empty CDX result, preserve `snapshot-fetch-failed` for unusable snapshot bodies, and keep `deadline.hit` rescue-ineligible. Empty-extraction errors now count as hard failures.

**Consequences.** Archived pages remain recoverable when the availability API times out. A failed rescue pays at most one extra availability request and one CDX request. Existing `archive.stale`, original-error rethrow, banner, cache, and deadline contracts remain unchanged.

**Rollback.** Restore the prior classifier and `fetchWaybackOutcome` bodies and remove the empty-extraction branch from `isHardFailure`. The new regression checks then fail as the intended signal.

## 2026-11-29 — Search budget pauses in the render queue; the consensus pool is sequential

**Context.** A live research session ran six parallel `search_web` calls with `deadline_ms: 6000`; four failed with `deadline.hit` and the wall clock reached 11.3 s. The budget timer was armed in the public entry, before `RenderQueue.acquire`, so time spent waiting behind other callers' renders was charged to the waiting search.

**Decision.** `src/deadline.ts` introduces `DeadlineBudget`, a refcounted pause/resume work budget with a never-paused backstop at `budget + BROWSH_QUEUE_TIMEOUT_MS`. `RenderQueue.acquire(signal, hooks)` brackets only the waiting region and closes its hooks in a `finally`; `searchWeb` maps them to `pause()`/`resume()` and passes them to every render. The tier-3 consensus pool renders sequentially instead of via `Promise.allSettled`, because every render serializes on one browser slot anyway: concurrent fan-out only stacked queue waiters, so peak queue depth per search drops from four to one. Merge/dedup semantics are unchanged.

**Alternatives rejected.** Starting the budget after `acquire()` hides the queue cost entirely and cannot bound the whole search. A separate queue budget and render budget would add caller-visible knobs with no independent meaning.

**Consequences.** `deadline_ms` bounds search work rather than search work plus other callers' renders. Total wall clock is bounded by the backstop. A lost `resume()` cannot hang a caller.

**Rollback.** Restore the single `setTimeout` race and the concurrent pool; remove the hooks from `searchWeb`. `tests/deadline-budget-tests.ts` and `tests/render-queue-pause-tests.ts` fail as the signal.

## 2026-11-29 — A browser-tier 404 is a failure, checked before the cache write

**Context.** `fetch_web_batch` returned `ok: true` for `https://benchlm.ai/models/kimi-2-7-code`, whose origin answers 404. `sniffContentType` let axios throw on 4xx, so it returned null and `renderOnce` never learned the status; Browsh rendered the error page body with HTTP 200.

**Decision.** The sniff uses `validateStatus: () => true` and returns the real status; `renderOnce` fails any status `>= 400` with `statusCode` set. The status is resolved by `preflightStatus` BEFORE `browshManager.ensureStarted()`, so a 404 costs no browser boot; tier 2 (which skips the sniff by contract) uses a tri-state HEAD probe where 405/501 and transport errors are "unknown" and proceed. The check precedes every `pageCache.set`, so an error page is never cached as success.

**Alternatives rejected.** Scanning the rendered markdown for "404"/"page not found" false-positives on articles discussing 404s.

**Consequences.** A 404/5xx is a failed fetch on the HTTP and browser tiers. A bot-guard status (`401|403|429`) on an HTML response proceeds to the browser so `detectGuard` can report it. One extra HEAD per tier-2/enhanced render.

**Follow-up (QA hotfix).** The preflight failure runs through the same `archive="auto"` rescue as the render path (`archiveRescue`, now also used by the stitch catch so `links`/`media` handling cannot drift). The chrome-only gate is scoped to eligible unscoped full-page markdown only (`chromeOnlyEligible`), because `toc`, `section`, `focus`, `must_contain`, `selector` and `stitch` return deliberately short content. The sniff and probe fall back to GET on ANY HEAD error status (not just 405/501), so a HEAD-only 403/429 cannot fail a page whose GET succeeds. `isRenderableErrorStatus(status, willRenderHtml)` exempts `401|403|429` only when the browser will render HTML, which restores bot-guarded pages without weakening the 404/5xx contract, and both probes now send the packaged `USER_AGENT`.

**Rollback.** Restore the throwing sniff and remove `preflightStatus`; `tests/browser-tier-status-tests.ts` fails as the signal.

## 2026-11-29 — Map mode is seed-path-scoped; chrome-only markdown is empty

**Context.** `crawl_web({ url: "https://opencode.ai/console/go", mode: "map" })` returned 120 changelog URLs and not the seed. Separately, `https://llm-stats.com/models/grok-4-7` returned 215 characters of banner as `ok: true`.

**Decision.** `orderMapCandidates` always inserts the seed, then sorts by path affinity, depth below the seed, and original sitemap order before the 120 cap; `discoverSitemaps` promotes seed-path entries inside the window it keeps. An explicit `max_depth` limits the map to that path depth below the seed; omitted it is unlimited, while full/content keep the default 2. `isChromeOnlyExtraction` (DOM `>= 5000`, content `< 1200`, prose `< 200`) runs for markdown only, with one full-DOM retry before `empty.extraction`; `html` stays exempt and `plain` has no DOM.

**Alternatives rejected.** Link-density-only detection would flag legitimate link directories; a body-text "404" heuristic would false-positive on articles.

**Consequences.** Map output is stable and always contains the seed. A large SPA shell that lost its content fails honestly instead of returning nav chrome.

**Rollback.** Restore the sitemap-order loop and drop the chrome-only predicate; `tests/crawl-map-scope-tests.ts` and `tests/chrome-only-extraction-tests.ts` fail as the signal.

## 2026-11-30 — fetchWeb records the pre-conversion source for guard scanning

- **Context:** `fetchWeb` scanned the final payload. For markdown/plain that payload is post-conversion text, which has no challenge structure.
- **Decision:** `RenderResult.guardScan` carries the rendered DOM (or raw HTTP body); `fetchWebInner`/`fetchWebNoGuard`/`archiveRescue` thread a single `GuardScanSink`, and `fetchWeb` scans `sink.scan ?? out`. The notice is attached after the cache read so cached content stays clean.
- **Consequences:** One out-parameter across eight return sites instead of a cache-contract change. The Browsh PLAIN fast path still has no DOM and relies on the content scan.
- **Rollback:** Revert the sink threading and the `RenderResult` field; detection falls back to the converted payload.

## 2026-11-30 — guardScanSource seam and cache-hit provenance

- **Context:** The DOM-versus-payload decision lived inline in `fetchWeb` with no test seam, so the central claim of task 274 was asserted only by reading the diff.
- **Decision:** `guardScanSource(scan, served)` is exported and used by `fetchWeb`; `GuardScanSink.fromCache` records that the payload came from the page cache.
- **Consequences:** The wiring is covered by a unit test without a live fetch. A cache hit is distinguishable from a fresh render, which is what makes the host-verdict fallback safe.
- **Rollback:** Inline `sink.scan ?? out` again and drop the flag; the guard wiring tests fail as the signal.

## 2026-11-30 — pageGuardVerdicts, attachGuardNotice, and the page key on the sink

- **Context:** Every path that read or wrote the page cache knew the key but never surfaced it. The guard pass had no way to say "this verdict belongs to this page", which is exactly how the cache-hit fallback drifted to the host level.
- **Decision:** `GuardScanSink.pageKey` is set on all seven page-cache paths (PDF hit, PDF fresh, `archiveRescue`, `archive=only`, normal hit, fresh render, stitch). `fetchWeb` records a fresh flag under `sink.pageKey` and reads a cache-hit flag from the same key. `attachGuardNotice` consolidates the shape-and-cap rules behind one pure, exported function.
- **Consequences:** The cache-hit verdict and the render verdict are identified by the same object, so the two can never disagree. Probe responses honor `max_chars`. The `attachGuardNotice` unit tests cover the shape contract without a live fetch.
- **Rollback:** Revert the sink field, the Map, and the helper; the guard wiring tests fail as the signal.

## 2026-11-30 — Code review postfix: page-verdict lifecycle, pdf cap exemption

- **Context:** Two gaps survived the second hotfix. `pageGuardVerdicts` has no TTL while `pageCache` expires, so a page that flagged once kept its verdict after the wall was lifted: the clean render wrote nothing, and the next cache hit read the stale verdict and bannered clean content. Separately, `attachGuardNotice` re-truncated `pdf`, a path that never applies `max_chars`.
- **Decision:** A fresh, non-cache render deletes any page verdict for its key before the guarded branch runs; a cache hit never deletes, because that verdict is its only evidence. `pdf` joins `html` as re-truncation-exempt, for a different reason: html would lose its marker, pdf was never capped to begin with.
- **Consequences:** The false-positive window across a cache expiry closes without a TTL sweep. PDF payloads keep the length guarantee `fetchWebInner` already makes. Both are pinned by `attachGuardNotice never truncates a pdf payload`; the verdict-clearing line remains wiring-only, with no seam short of a live fetch.
- **Rollback:** Drop the delete line and remove the pdf exemption; the pdf assertion fails as the signal, and the stale-verdict window reopens.

## 2026-11-30 — search_web per-engine cap, early exit, and cold-path cheap fallback

**Context.** Task 275 / GitHub #3 reported cold `search_web` latency when Google is blocked: 1 query/60s budget = 3 results in ~38.9s; 6 parallel/25s budget = 5 fulfilled + 1 `deadline.hit` in ~149.5s; 6 parallel/6s budget = 5 fulfilled + 1 `deadline.hit` in 36.6s; 1 query/1.5s budget = 3 results in 3.18s (cheap fallback acceptable). Root causes: no per-engine cap in consensus pool, no early exit after enough unique results/consensus, and fan-out paying roughly N × full chain when engines stall. Cold browser startup (~31s) dominates the 38.9s measurement, so a render-only cap is insufficient.

**Decision.** (D1) `resolveEngineCapMs = min(floor(remaining/2), MAX_ENGINE_CAP_MS=8000)`. (D2) Cap covers startup+render via `raceWithCap`; startup uses in-flight-only `ensureBrowserStartedOnce` so concurrent capped renders share one boot. (D3) Cap timer pauses during queue wait via `composeCapHooks`, reusing `BROWSH_QUEUE_TIMEOUT_MS` backstop allowance. (D4) Cap expiry never calls `markEngineBlocked`; only genuine block-page detection marks the breaker. (D5) `runEnginePool` exits early when unique URLs reach `max_results` or one URL is returned by two distinct engines (agreement counts engines, not intra-engine duplicates). (D6) DDG Instant Answer is backgrounded and awaited after tiers. (D7) Cold-path cheap fallback runs only when `anyCapped && mergedCount==0 && !budgetAborted`, bounded by `min(remaining, CHEAP_FALLBACK_MAX_MS)` with `CHEAP_FALLBACK_MIN_MS` floor; genuine empty remains `[]`. (D8) Below `MIN_USEFUL_RENDER_MS` (1500) short-circuit to cheap fallback, placed after cache lookup so cached tiny-budget queries stay cache hits.

**Alternatives rejected.** Cap render only (insufficient because startup dominates cold path). Abort `ensureStarted` (no signal contract; unsafe to kill shared boot). `queueAllowanceMs: 0` for cap (would expire during paused queue wait, restoring starvation). First-success pool abort (loses consensus signal). Moving D8 before cache lookup (bypasses cache for tiny-budget repeat queries).

**Consequences.** Charged work telescopes inside the original budget (arithmetic bound, no engine counting). The `[]` terminal-success contract survives via `anyCapped` gating. A capped engine costs at most half the remaining budget and does not poison the breaker. Sequential pool serialization and merge/dedup semantics are preserved.

**Rollback.** Raise `MAX_ENGINE_CAP_MS`/`MIN_USEFUL_RENDER_MS` or remove D7 branch in `shouldUseCheapFallback` to restore old behavior; `tests/search-engine-cap-tests.ts` and existing timeout suites signal regressions.

**[2026-12-02] [D277-2] [EXECUTION-DETECTED]:** Mojeek per-engine cap override (5000ms), half-TTL reprobe for blocked engines, flaky-skip after 3 consecutive failures.
- **Rationale:** Mojeek capped at 8000ms 209 times in live logs; Google remembered as blocked for full TTL degraded search quality.
- **Alternatives considered:** Permanently blocking Google (loses a tier); raising Mojeek cap (more wasted time).
- **Impact:** Reduced wasted slot time; blocked engines recover within half TTL; flaky engines skipped until recovery.

**[2026-12-02] [D277-3] [EXECUTION-DETECTED]:** Flaky skip expires after SEARCH_FLAKY_SKIP_TTL_MS (default 600000).
- **Rationale:** Permanent exclusion could drop a recovering engine forever.
- **Impact:** Flaky engines retry after TTL; regression test `recovers after TTL` pins it.

**[2026-12-03] [D279-1] [EXECUTION-DETECTED]:** Flaky-skip made failure-type-aware (threshold 5, TTL 120s, breaker guard).
- **Rationale:** Deployed logs showed Brave + Mojeek skipped as flaky after 3 transient failures, degrading search to Bing+DDG. Root cause: recordEngineOutcome counted every empty as failure.
- **Impact:** Only capped renders count; genuine empty/throw no longer exclude engines.
