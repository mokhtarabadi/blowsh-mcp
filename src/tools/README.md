# src/tools — MCP tool handlers

One file per tool. Each handler validates with zod, calls `assertSafeUrl` first, and returns the shape in `docs/data_model.md`.

| File | Tool | Notes |
| --- | --- | --- |
| `fetchWeb.ts` | `fetch_web` | plain/html/markdown/pdf + selector, focus, toc/section, must_contain, archive, stitch, tier, links/media, since_last, offset |
| `searchWeb.ts` | `search_web` | Google-first tiered fallback → Startpage → 4-engine consensus + verticals; per-engine cap `min(floor(remaining/2),8000)`ms covers startup+render (paused during queue wait), pool exits early on `max_results` unique or two-engine agreement, below `MIN_USEFUL_RENDER_MS` or capped-empty with live budget goes to bounded cheap fallback; `SEARCH_DEADLINE_MS` default budget (explicit `deadline_ms` wins), `ENRICH_BUDGET_MS` bounds enrich, per-engine block breaker skips dead tiers, variants run sequentially, enrichment sheds under queue load |
| `crawlWeb.ts` | `crawl_web` | Sitemap-aware crawl, Governor pacing, resume tokens, fingerprints |
| `extractLinks.ts` | `extract_links` | Hyperlinks from rendered DOM |
| `extractPdf.ts` | (pdf path) | SSRF-guarded download → pdftotext, size-capped |
| `fetchWebBatch.ts` | `fetch_web_batch` | Up to 10 URLs, per-URL `{ok, content|error}`, per-item `deadline_ms` |

Batch supports only the documented subset — single-fetch options stay single-fetch by contract.

## Empty-extraction contract (`fetch_web`)

A render that produces no usable text is an error, never a success body.

- **Guard:** `guardEmptyExtraction(content, { url, type, domChars, source })` in `fetchWeb.ts` throws `FetchError` with code `empty.extraction` and the message `empty extraction for <url> via <source> [dom N chars, text M chars]`. `hasUsableExtraction()` holds the per-type rule.
- **Render-abort body:** Browsh answers HTTP 200 with a short apology (`Browsh rendering aborted after 30s timeout.`) when it cannot render a page, so a failed render arrives looking like a successful one. `isRenderAbortNotice()` in `extract.ts` catches it for every type — the body must start with the notice's subject and be short, so a real page that merely discusses render failures is never matched. The `30s` figure is Browsh's own constant and is deliberately not matched.
- **Single exit:** `render()` guards the result of `renderOnce()`, so every renderer branch (Browsh plain/DOM, HTTP-only, non-HTML direct, enhanced `processDomForType`) is covered. The stitch, archive-snapshot, and pdf paths bypass `render()` and call the same guard themselves.
- **Type rule:** `markdown`/`plain`/`pdf` fail on whitespace-only output or output with no readable text (`hasReadableText()`); `type: "html"` fails only on a blank DOM, because its payload is markup.
- **Fallback:** markdown conversion retries once from the full DOM (`convertMarkdownWithRetry`) when the readability pass narrowed to an empty shell while the DOM still held text, and only then fails.
- **Cache:** `pageCache` stores only content the guard already accepted; an empty body is never cached.

## Browser-tier status and chrome-only extraction (`fetch_web`)

A rendered page has no status: Browsh answers HTTP 200 for the body of a 404. `fetch_web` therefore resolves the status BEFORE the browser boots and fails on any `>= 400` with `statusCode` set — the content-type sniff for the auto tier, a tri-state HEAD probe for `tier: "2"` (a HEAD error status falls back to GET, so a HEAD-only 403/405 does not fail a page; only a transport failure or a GET-confirmed 405/501 is "unknown", and an unknown never fails a legitimate page). Bot-guard statuses (`401|403|429`) on an HTML response are the exception: they proceed to the browser so `detectGuard` can report them, while a JSON 403 still fails. Both probes send the packaged `USER_AGENT`. The check runs before the cache write, so an error page is never cached as success. A preflight failure runs through the same `archive="auto"` rescue as the render path.

Chrome-only markdown is a separate failure mode: a large DOM (`>= 5000` chars) that extracts to short content (`< 1200` chars) with almost no prose (`< 200` chars) throws `empty.extraction` after one full-DOM retry. `type: "html"` is exempt and `type: "plain"` has no DOM to measure. Helpers: `proseTextLength`, `markdownProseLength`, `isChromeOnlyExtraction`, `isChromeOnlyMarkdown` in `extract.ts`.

## `crawl_web` map scope

`mode: "map"` is seed-path-scoped. `orderMapCandidates` always puts the seed first, then sorts by path affinity (same path → under the seed path → same host), then depth below the seed, then sitemap order, and applies the 120 cap last. An explicit `max_depth` limits the map to that path depth below the seed (`0` = seed only); omitted, the whole sitemap inventory is eligible. Sitemap discovery promotes seed-path entries before the `cap * 4` window, so a changelog-first sitemap cannot crowd out the seed's own subtree.

## Wayback rescue contract (`fetch_web`)

The availability API remains the fast path. An error-bearing payload or transport failure is `api-error`, not `no-snapshot`, and is retried once before the rescue queries CDX with `filter=statuscode:200&limit=1`. A genuine miss keeps `archive.stale` for `archive="only"` and the original live error for `archive="auto"`. `deadline.hit` is never rescued, while empty-extraction failures are eligible because the live render failed.

## Search budgets and the render queue (`search_web`)

A search is a chain of renders, and every render goes through one serialized browser slot. Without an explicit bound on that chain, a "parallel" search degrades into a long serial queue and the caller sees a hang.

- **Two budgets, not one.** `BROWSH_REQUEST_TIMEOUT_MS` (default 180000 ms) bounds one render, and `BROWSH_QUEUE_TIMEOUT_MS` (default 600000 ms) bounds how long a render may wait behind the slot before it fails honestly. The per-render timeout only starts once the slot is granted, so the queue budget is what makes the chain bounded end to end.
- **Queue wait is excluded from the search budget (2.9.3).** `src/deadline.ts` exports `DeadlineBudget`, a work budget that is paused while its render sits in the queue and resumed when the slot is granted. `RenderQueue.acquire` accepts optional `QueueWaitHooks`; `search_web` wires them to `pause()`/`resume()`. Parallel searches therefore no longer burn their own `deadline_ms` while waiting for another caller's render. A separate, never-paused backstop (`budget + BROWSH_QUEUE_TIMEOUT_MS`) bounds total wall clock, so a lost resume cannot hang a caller.
- **Queue wait is abortable.** `RenderQueue` in `browshManager.ts` takes the request's `AbortSignal`. A waiter whose signal fires leaves the queue marked `aborted`; `release()` skips it, so the slot is handed to a live waiter instead of deadlocking.
- **Search deadline.** `search_web` runs under a work budget: the caller's `deadline_ms` when given, otherwise `SEARCH_DEADLINE_MS` (default 900000 ms, ceiling 1800000 ms). On expiry the in-flight renders are aborted — so a timed-out search stops holding the browser slot — and the call returns cheap-fallback partials or an honest `deadline.hit`.
- **The wall-clock bound.** Total wall clock is at most `SEARCH_DEADLINE_MS + BROWSH_QUEUE_TIMEOUT_MS`; a queued render must still fit inside `BROWSH_QUEUE_TIMEOUT_MS + BROWSH_REQUEST_TIMEOUT_MS`, and the queue funds at least two renders. `tests/search-timeout-hardening-tests.ts` asserts the restated invariants and `tests/deadline-budget-tests.ts` proves the pause/backstop contract.
- **Cheap fallback is bounded.** The post-expiry fallback (DDG-html + Mojeek over plain HTTP) runs under ONE total cap, `cheapFallbackSliceMs(budget) = clamp(budget/2, 250, 2000)`: the second GET gets the cap minus elapsed time, and no request starts below the floor. A 1500 ms budget can no longer return after 6.5 s.
- **Blocked-engine breaker.** An engine whose page matched `isBlockedPage()` is remembered as blocked for `SEARCH_BLOCKED_ENGINE_TTL_MS` (default 10 min). Known-dead tiers are skipped instead of costing a serialized render on every query, which is the main saving for multi-variant searches. The breaker may only skip an engine while another candidate is untried, so it can never turn a working search into an empty one.
- **Enrichment stays in budget.** The enrichment phase is clamped to the remaining search budget, and each enrichment fetch inherits that remaining window.
- **Peak pressure is capped.** `query_variants` are searched sequentially rather than in parallel: three parallel variants could put up to 18 engine renders in the queue before the first finished. The tier-3 consensus pool is likewise rendered **sequentially** (2.9.3): every render serializes on one browser slot, so a concurrent fan-out only stacks queue waiters. Merge and dedup semantics are unchanged, and peak queue depth per search is one. `browserQueueLoaded()` reads `browshManager.queuePressure` via the pure `isQueueLoaded()` helper and skips enrichment when another caller holds or waits for the slot. If the global budget fires between variants, the loop throws `createDeadlineError` rather than breaking, so deadline expiry reaches the cheap fallback instead of returning a bare empty or partial success.


- **Mojeek cap lowered to 5000ms** via `ENGINE_MAX_CAP_OVERRIDES` so a consistently slow engine wastes less slot time. **Half-TTL reprobe** unblocks a remembered-blocked engine after half its TTL via a lightweight probe. **Flaky skip** skips an engine after 3 consecutive failures, reset on success.

- **Flaky skip now expires.** `isFlakySkipped` accepts a `now` parameter and resets after `SEARCH_FLAKY_SKIP_TTL_MS` (default 600000) via `getFlakySkipTtlMs`, so a flaky engine gets another chance instead of being permanently excluded.

- **Failure-type-aware flaky skip (2.10.2).** `recordEngineOutcome` now takes a reason: only `capped` renders count toward flaky; `blocked` uses the blocked breaker, `empty` and `throw` count nothing. Threshold 5, TTL 120s. Breaker guard keeps at least 2 pool engines runnable.
