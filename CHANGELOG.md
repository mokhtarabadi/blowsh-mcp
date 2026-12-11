# Changelog

## [Unreleased]

## [2.10.3] - 2026-12-11

### Fixed

- `src/extract.ts`: main-content scoring no longer calls Cheerio `.text().trim()` and `.find("[lang]")` on every `div` / `section` / `p`. That walk is quadratic on a nested DOM and it runs on the HTTP thread after the browser slot is released, so a large page stopped `GET /health` and `POST /mcp` from being accepted. Each node is measured once, the winner is serialized once, and a walk that exceeds two seconds logs and returns `<body>` instead of holding the accept loop. Ranking behavior is unchanged: page-language paragraphs still beat mixed wrappers, and monolingual pages still rank by length with first-wins ties. Regression coverage in `tests/event-loop-density-tests.ts` (2000 nested elements under one second) and `tests/multilingual-relevance-guard-regression.ts`.

## [2.10.2] - 2026-12-03

### Fixed

- `src/tools/searchWeb.ts`: flaky-skip is now failure-type-aware. `recordEngineOutcome` accepts a reason (`capped`/`blocked`/`empty`/`throw`/`success`); only `capped` renders count toward flaky. Threshold raised from 3 to 5, TTL lowered from 600s to 120s. Breaker guard ensures at least 2 pool engines remain runnable. Genuine empty and transport errors no longer exclude engines, restoring Brave + Mojeek participation.

### Changed

- `src/browshManager.ts`: per-render wall-clock cap (`BROWSH_RENDER_WALL_CLOCK_MS`, default 120000) wraps each render in `fetchRawInner` with an AbortController so a hung page releases the browser mutex; teardown hardened with null-safe idempotent `clearProcess` and SIGKILL escalation.

### Fixed

- `src/tools/searchWeb.ts`, `src/browshManager.ts`, `tests/mcp-resilience-tests.ts`: flaky skip now expires after `SEARCH_FLAKY_SKIP_TTL_MS` (default 600000) via `getFlakySkipTtlMs`; wall-clock timer uses `wallStart` and `.unref()` to avoid holding the event loop; teardown sweep wrapped in try/catch on both null and tail paths.
- `src/tools/searchWeb.ts`: Mojeek per-engine cap overridden to 5000ms via `ENGINE_MAX_CAP_OVERRIDES`; blocked engines reprobe after half their TTL; flaky engines skipped after 3 consecutive failures.
- `src/cache.ts`: added `TtlCache.delete(key)` for single-key removal.
- `tests/mcp-resilience-tests.ts`: new regression tests for wall-clock clamp, pid safety, escalation, engine caps, reprobe, flaky skip.

## [2.10.0] - 2026-11-30

### Fixed

- `search_web` cold searches now cap each engine render at
  `min(floor(remaining/2), 8000)` ms across startup and render, pause the cap
  during queue wait, and exit the consensus pool early once `max_results`
  unique URLs or two-engine agreement is reached. When at least one attempted engine hit its cap and the merge is empty while budget remains, a bounded browser-free cheap fallback runs instead of returning an empty success. A purely genuine no-result search still returns `[]`. Sequential pool serialization, breaker safety, DeadlineBudget
  pause/backstop, and `deadline.hit` precedence are preserved. Deterministic
  regression coverage in `tests/search-engine-cap-tests.ts`; existing timeout
  suites remain green.
- `fetch_web` now detects bot-wall/challenge pages served with HTTP 200 on the
  pre-conversion DOM and reports the verdict on every output type. `markdown`
  and `plain` payloads previously returned the wall as a clean success.
- Guard notices keep `max_chars` and the `MATCH`/`NO-MATCH` probe token intact
  (`markdown`/`plain` and probe responses are re-truncated; `pdf` is never
  shortened), and a page flagged on its previous render now carries a visible
  marker when served from the page cache. The verdict is page-scoped and a
  fresh clean render clears it, so a host that flagged any page no longer
  taints every other page on it.

## [2.9.3] - 2026-11-29

### Fixed

- `search_web` no longer charges render-queue wait to the caller's budget. `src/deadline.ts` adds `DeadlineBudget`, a refcounted pause/resume work budget wired to `RenderQueue.acquire` through `QueueWaitHooks`, with a never-paused backstop at `budget + BROWSH_QUEUE_TIMEOUT_MS`. Six parallel searches at `deadline_ms: 6000` no longer fail while queued, and the tier-3 consensus pool renders sequentially so one search holds one queue place. Regression coverage in `tests/deadline-budget-tests.ts`, `tests/render-queue-pause-tests.ts` and `tests/search-timeout-hardening-tests.ts`.
- The post-expiry cheap search fallback is bounded by ONE total cap, `cheapFallbackSliceMs(budget) = clamp(budget/2, 250, 2000)` ms, instead of two 8 s timeouts running past the deadline: a 1500 ms budget can no longer return after 6.5 s.
- A browser-tier HTTP 404/5xx is a failed fetch. `sniffContentType` accepts every status instead of throwing, `preflightStatus` resolves and validates the status before the browser boots, and the failure carries `statusCode`; tier 2 uses a tri-state HEAD probe. A bot-guard status (`401|403|429`) on HTML proceeds to the browser so `detectGuard` can report it, and both probes send the packaged `User-Agent`. The check precedes every cache write, so a rendered error page is never `ok: true` or cached as success. Regression coverage in `tests/browser-tier-status-tests.ts`.
- `crawl_web` map mode is seed-path-scoped. The seed is always the first entry, candidates are ordered by path affinity then depth then sitemap order before the 120 cap, sitemap discovery promotes seed-path entries, and an explicit `max_depth` limits the map to that path depth below the seed (omitted = unlimited). Regression coverage in `tests/crawl-map-scope-tests.ts`.
- Chrome-only markdown extraction (large DOM, short content, almost no prose) now throws `empty.extraction` after one full-DOM retry instead of returning nav/banner text as `ok: true`. `html` stays exempt and scoped/collapsed markdown modes are exempt via `chromeOnlyEligible`. Regression coverage in `tests/chrome-only-extraction-tests.ts`.
- `fetch_web_batch` is described as fetching sequentially (it always did; every render shares one browser slot), and the stale `blowsh-mcp/2.3.2` fallback `User-Agent` is replaced by `USER_AGENT` from the new `src/version.ts`, whose `VERSION` is tied to `package.json` by `tests/version-single-source-tests.ts`.

### Added

- `npm run verify` runs the TypeScript build plus every `tests/*.ts` suite.

## [2.9.2] - 2026-11-26

### Fixed

- Wayback archive rescue no longer treats the availability API's transient timeout payload as a genuine miss. `classifyWaybackAvailability` now returns `api-error` for error-bearing payloads, `fetchWaybackOutcome` retries once, then queries CDX with `filter=statuscode:200&limit=1`. `archive: "only"` still throws `archive.stale` only on a true miss, `archive: "auto"` still rethrows the original live error when no snapshot exists, and `deadline.hit` remains rescue-ineligible. Empty-extraction failures now qualify for archive rescue. Regression coverage in `tests/task10-stress-fixes.ts` (31 checks). See Task 266.
- Firefox WebRTC no longer exposes host public or local/private IPs through Browsh. Every generated `user.js` now appends `media.peerconnection.enabled=false`, `media.peerconnection.ice.proxy_only=true`, and `media.peerconnection.ice.no_host=true` in direct, HTTP, and SOCKS5 modes. The six `PROXY_*` variables, proxy routing, loopback bypass, and every-boot profile overwrite remain unchanged. Regression coverage in `tests/proxy-config-tests.ts` (22 checks). See Task 272.

## [2.9.1] - 2026-11-25

### Fixed

- Sweep orphaned Firefox for the Browsh profile on teardown, spawn, and unexpected exit; delete stale lock files only when pgrep confirms no process references the profile. Allowlisted profile paths (/data or os.tmpdir at depth 3+) and safe degrade when pkill/pgrep are missing. Regression coverage in `tests/browser-crash-circuit-tests.ts` (49 checks). See Task 270.

## [2.9.0] - 2026-11-21

### Fixed

- False "Browsh did not start in HTTP mode within timeout" on slow hosts. The startup health probe in `src/browshManager.ts` used a hardcoded 800 ms axios timeout against Browsh's `/` endpoint, which re-renders the welcome page and takes ~0.9-2 s here, so every probe timed out while the endpoint was answering HTTP 200. Added `BROWSH_HEALTH_PROBE_TIMEOUT_MS` (default 5000, clamped 1000-60000) through `resolveRenderTimeouts`, and used it in `waitForReady`. The overall `BROWSH_STARTUP_TIMEOUT_MS` budget is unchanged. Also stopped quarantining a healthy Firefox profile on a pure probe timeout; quarantine remains reserved for path and lock failures. Regression assertions added to `tests/search-timeout-hardening-tests.ts`. See Task 269.

## [2.8.0] - 2026-11-20

### Added

- Env-driven upstream proxy support for Docker deployments. Six new knobs in `.env.example` and `README.md` (`PROXY_TYPE`, `PROXY_HOST`, `PROXY_PORT`, `PROXY_USERNAME`, `PROXY_PASSWORD`, `PROXY_BYPASS`) drive both egress paths without an image rebuild. `src/proxyConfig.ts` seeds `HTTP_PROXY`/`HTTPS_PROXY`/`NO_PROXY` for the existing axios calls and writes `network.proxy.*` preferences into `<BROWSH_PROFILE_DIR>/.config/browsh/firefox_profile/user.js` before every Browsh spawn, because Firefox ignores proxy environment variables. Direct mode writes only `network.proxy.type=0` to defeat stale volume state, and `localhost`/`127.0.0.1` are always bypassed so the `127.0.0.1:4333` control channel stays direct. README documents host-proxy reachability (`host.docker.internal`, `--add-host=host-gateway`, `--network host`) and two worked recipes. Regression coverage in `tests/proxy-config-tests.ts` (17 checks, no browser or network). SSRF guard, render queue, and timeout ladder unchanged. See `tasks/qa/268-env-driven-proxy-configuration.md`.

### Fixed

- `search_web` / `fetch_web` calls timed out under parallel load because one crashed Browsh child stalled the single render slot. Diagnosis from the live singleton: 9 Go interfacer panics (`nil pointer dereference` in `startHeadlessFirefox()` / `quitFirefox()`) and 35 browser respawns in 2 days, 58 `caller aborted while queued` events, a queue that reached 20 waiters, and 312% CPU. `BrowshManager` now observes the child's `exit`/`error` events directly, so an unexpected exit clears process state immediately (Node's `ChildProcess.killed` stays false when a child dies on its own) and re-arms the boot prewarm; intentional recycle/idle/shutdown teardown is excluded because it nulls the process reference before killing. A pure `CrashCircuit` (3 unexpected exits in 60 s -> 30 s cooldown) rejects new renders before they queue, and the suspect Firefox profile is quarantined to `<dir>.corrupt-<ts>` after a storm. `isRunning` also checks `exitCode`/`signalCode`. New env knobs: `BROWSH_CRASH_WINDOW_MS`, `BROWSH_CRASH_THRESHOLD`, `BROWSH_CRASH_COOLDOWN_MS`.
- Multi-variant searches no longer inflate the render queue: `query_variants` now run sequentially instead of in parallel, so peak queued renders scale with one query rather than three (previously up to ~27 renders for a 2-variant search with enrichment). Engine tiers and consensus ranking inside a single query are unchanged. Enrichment now sheds itself when `browshManager.queuePressure` reports a busy or waiting slot, so a search stops growing the backlog it is stuck behind. The four-budget ladder is deliberately unchanged (ADR 2026-11-13); fail-fast comes from the crash circuit instead. Regression coverage in `tests/browser-crash-circuit-tests.ts` (19 checks, no browser, no network).

- QA hotfix: the sequential `query_variants` loop now throws `createDeadlineError` when the global budget fires between queries instead of `break`-ing into a partial or bare empty success, so the outer cheap fallback still runs. Profile quarantine now arms only on a true in-window storm (`stormPending`, set by `CrashCircuit.record` opening the circuit) and uses the configured `BROWSH_CRASH_THRESHOLD`, instead of a lifetime `totalCrashes` counter compared to the default constant. `CrashCircuit.reset` is documented as a test seam only. `isQueueLoaded` is exported as a pure helper for no-browser pressure tests. The regression suite now has 29 checks (added spaced-crash, pressure, and deadline-classification cases).

## [2.7.0] - 2026-11-15

### Changed

- Bundled the two in-flight tasks into one META (search timeout hardening + governance audit) so they close as a single unit with one diff and one all-or-nothing QA gate. The two source task files are archived to `tasks/archive/` with `**Status:** superseded` and a `**Superseded-By:**` marker, and stay reachable through `git log --follow`.
- Governance audit of `AGENTS.md` and `docs/conventions.md` against the Target Audit Criteria. Fixed: `.opencode/goals/` (live per-session goal and evidence state) was not gitignored — it is now, alongside the legacy goal-state paths; `src/DECISIONS.md` was missing entirely, so the server-side slice had no decision record (added, seven ADRs grounded in the actual code: the bounded render queue, the queue-timer trap where `.unref()` made the timeout unreachable, the four-budget ladder invariant, session health through the mutex, the profile `HOME` redirect, the DNS-level SSRF guard, and the TTL render cache); 13 of 14 source files lacked the mandatory `// Sibling Docs:` code pointer (all now carry it, 14 of 14); two `AGENTS.md` guardrails were written as meta-language ("Agents MUST be instructed…") and are now direct directives. `docs/conventions.md` already held every required section, and no deprecated sections or Lite Mode markers exist anywhere in the live tree.
- New env knobs documented in `.env.example` and `README.md`: `BROWSH_QUEUE_TIMEOUT_MS`, `SEARCH_DEADLINE_MS`, `SEARCH_BLOCKED_ENGINE_TTL_MS`, `ENRICH_BUDGET_MS`. `docs/architecture.md` records the serialized-slot cost of the tier chain and the ladder invariant.

### Fixed

- Wayback archive rescue is diagnosed but **not yet fixed** — tracked as a backlog task. The availability API returns a transient timeout payload (`{archived_snapshots:{}, error:{code:"timeout"}}`) for popular URLs, and `classifyWaybackAvailability` reads that as "no snapshot", so `archive: "auto"` / `"only"` report a miss for URLs that are demonstrably archived. Verified: `https://www.yahoo.com` fails while `example.com` and `wikipedia.org` succeed; the CDX API returns a real timestamp for `yahoo.com`.
- Browsh's render-abort body was served as page content. When Browsh cannot render a page it answers HTTP **200** with a short apology as the whole body (`Browsh rendering aborted after 30s timeout.`), and that string is ordinary prose, so the empty-extraction guard accepted it — `fetch_web` on an unrenderable URL returned the apology instead of an error. `isRenderAbortNotice()` (`src/extract.ts`) now rejects it for every output type: the body must start with the notice's subject and be short, so a real page that merely discusses render failures is never matched. The `30s` figure is Browsh's own constant and is deliberately not matched, so the check survives a Browsh version change. Fails with the existing `empty.extraction` code. Regression coverage in `tests/empty-extraction-guard-tests.ts`.
- Parallel multi-step `search_web` calls failed or timed out: every render goes through one serialized browser slot, so a 3-query `query_variants` search could queue up to 18 renders, and the per-render timeout started only *after* the slot was granted — leaving the queue wait unbounded and invisible to the caller. The wait is now bounded by `BROWSH_QUEUE_TIMEOUT_MS` (default 600000 ms) and by the request's `AbortSignal`, so a queued render fails with an honest `FetchError` instead of hanging. A waiter that gives up is skipped by `release()`, so the slot is never handed to a settled promise. The queue lives in the exported `RenderQueue` class, covered by `tests/search-timeout-hardening-tests.ts` (42 checks, no browser, no network).
- `search_web` had no outer deadline unless the caller passed `deadline_ms`, so the client gave up while the server was still rendering. Every search now runs under a budget — `deadline_ms` when given, otherwise `SEARCH_DEADLINE_MS` (default 900000 ms) — and on expiry the in-flight renders are aborted, so a timed-out search releases the browser slot instead of rendering on in the background. The `deadline_ms` ceiling rose 600000 → 1800000 ms in the schemas, the tool descriptions, `fetch_web`, and `docs/data_model.md`, so the runtime clamp no longer silently rejected a schema-valid value.
- The four timeout budgets contradicted each other and are now one coherent ladder: `SEARCH_DEADLINE_MS` (900000) ≥ `BROWSH_QUEUE_TIMEOUT_MS` (600000) + `BROWSH_REQUEST_TIMEOUT_MS` (180000), and the queue funds two renders. Previously the 180 s search budget was shorter than the 240 s queue wait it contained, so the budget expired before the queue bound could ever matter. The invariant is asserted in `tests/search-timeout-hardening-tests.ts` rather than as four magic numbers, so raising one knob alone fails there with the arithmetic printed.
- A malformed budget env var could abort every search instantly. `SEARCH_DEADLINE_MS=abc` produced `NaN`, which propagates through `Math.min`/`Math.max` and makes `setTimeout(fn, NaN)` fire in about 1 ms. Both `SEARCH_DEADLINE_MS` and `ENRICH_BUDGET_MS` now parse through `intEnvOrDefault`, which rejects non-finite values and falls back to the default.
- Dead search tiers cost a render on every query: Google and Startpage are usually robot-blocked from datacenter IPs, so 2 of the up to 6 serialized renders per query returned nothing. An engine whose page matched the block detector is now remembered for `SEARCH_BLOCKED_ENGINE_TTL_MS` (default 600000 ms) and skipped on later searches. The breaker may only skip an engine while another candidate is untried, so it can never turn a working search into an empty one.
- Enrichment could outlive its search: the phase used a fresh `ENRICH_BUDGET_MS` window and each `fetch_web` started a new full render budget. Both are now clamped to the remaining search budget, and `ENRICH_BUDGET_MS` rose 45000 → 180000 ms so it can fund one render.
- `BROWSH_REQUEST_TIMEOUT_MS` default raised 30000 → 180000 ms, and `BROWSH_STARTUP_TIMEOUT_MS` 60000 → 120000 ms, so a merely slow page or cold start is no longer a failed render (the queue bound and search budget keep this from becoming a hang).

## [2.6.2] - 2026-11-11

### Fixed

- Browsh cold start killed about one second before it was ready: `spawnAndWait` waited a hardcoded 30 s for the Browsh HTTP endpoint, while the measured cold start in the fat image is ~31 s, so the first fetch after a container start always failed with `Browsh did not start in HTTP mode within timeout` (HTTP singleton mode never prewarms — boot prewarm runs on the stdio transport only). The window is now `BROWSH_STARTUP_TIMEOUT_MS` (default 60000, clamped 10000-300000) and documented in `.env.example`.
- `fetch_web` silent empty success: a render that produced no readable text (JS-heavy SPA shell behind bot protection, login wall, image-only page) used to return a one-byte body as a success and cache it. Extraction now funnels through one guard at the render exit (`guardEmptyExtraction`, stable code `empty.extraction`) plus the same guard on the stitch, archive, and pdf paths, so an empty body throws a `FetchError` with the stable code `empty.extraction` and the message `empty extraction for <url> via <source> [dom N chars, text M chars]` instead of passing as content. Text types fail on whitespace-only output; `type: "html"` keeps its markup exemption (a shell with no visible text still returns its DOM). Markdown gets one full-DOM retry when the readability pass narrowed to an empty shell while the DOM still held text. Empty results are never cached. New `tests/empty-extraction-guard-tests.ts` (15 checks, renderer stubbed, no network).

## [2.6.1] - 2026-10-19

### Fixed

- Search parser hardening: removed generic `a[href]` fallbacks in Brave/Mojeek parsers (strict organic containers with snippet sibling + deny-list), `isBlockedPage` structural signals now win over stale organic containers, Google `/url?q=` rescue deny-listed, query-relevance guard drops zero-overlap garbage before merge. New `tests/search-parser-hardening-regression.ts` (9 checks).
- Multilingual quality gaps: `passesRelevanceGuard` tokenizer is now Unicode-aware (`\p{L}` + numbers), so Persian/Arabic/Cyrillic queries yield tokens instead of slipping through the empty exemption; `extractMainHtml` prefers page-language paragraphs, so multi-lang pages return English instead of the longest non-English paragraph. New `tests/multilingual-relevance-guard-regression.ts` (8 checks).
- QA follow-ups: mixed-language wrapper containers get no lang bonus (narrowest matched paragraph wins), `langBonus` properly typed via `domhandler` Element, Hebrew/CJK/wrapper-mono locks added (multilingual suite now 17 checks).
- Version drift: AGENTS.md overview now states current 2.6.0; docs/architecture.md structure header, diagram, §3.1, and distribution tag unified on 2.6.0 (matches package.json and src/server.ts).
- Clock-injection scope: docs/conventions.md now exempts in-memory TTL/elapsed-time `Date.now()` use (no durable timestamps in this server); ban applies if durable scheduling is introduced.
- Folder docs + env: src/README.md and src/tools/README.md added; .env.example documents ENRICH_BUDGET_MS (now env-overridable, default 45000) and correct MCP_TRANSPORT values; task-number prose already clean outside allowed homes.

## [2.6.0] - 2026-10-05

### Added
- `search_web` tiered keyless fallback chain: Google attempted first with robot-block detection and short-circuits on clean results (~6x speedup); Startpage proxy second; 4-engine consensus pool (Brave, Mojeek, Bing, DDG) third. Relative `/url?q=` Google redirects decoded. `isBlockedPage` hardened against snippet-text false positives. No new env keys.

## [2.5.0] - 2026-09-29

### Added
- Legacy SSE transport: `MCP_TRANSPORT=sse` serves stateful SSE on `GET /sse` + `POST /messages?sessionId=…` plus `GET /health` (default 127.0.0.1:8108), for hosts that cannot speak streamable HTTP (deprecated upstream, kept for compatibility). Verified via Docker: SSE stream 200 + endpoint event, initialize accepted, `tools/list` returns all 5 tools over the stream.
- Native streamable-HTTP transport (Task 10): `MCP_TRANSPORT=http` serves stateless streamable HTTP on `/mcp` plus `GET /health`; `MCP_HOST`/`MCP_PORT` (default 127.0.0.1:8107). `src/server.ts` refactored into a `createServer()` factory; stdio stays the byte-identical default. New `express` dependency. Singleton recipe: one `--restart unless-stopped` container with `-p 127.0.0.1:8107:8107` shared by all sessions via opencode `type: remote`. Verified: containerized initialize + tools/list 200, end-to-end tool call through the singleton.

### Fixed
- Singleton hardening: invalid `MCP_PORT` falls back to the transport default with an error log instead of passing `NaN` to listen; SSE `GET /sse` and `POST /messages` wrapped in try/catch with safe 500 JSON; Dockerfile exposes 8107 + 8108; `.env.example` and architecture docs now document `MCP_TRANSPORT`/`MCP_HOST`/`MCP_PORT`.

## [2.4.0] - 2026-09-18

### Fixed
- `search_web` **deadline expiry returning bare `[]`** (Task 10 D3): an empty engine merge under a fired global deadline now throws the typed `deadline.hit` error (shared `createDeadlineError()` helper, stable code `deadline.hit`) so the outer race runs the cheap browser-free fallback (partials) instead of resolving an empty list indistinguishable from genuine no-results; per-query `deadline.hit` propagates through `query_variants` instead of being swallowed by `.catch(() => [])`. Precedence rule documented in `docs/data_model.md`. 18 checks pass (`tests/task10-stress-fixes.ts`).
- `fetch_web` **archive=auto silent Wayback miss** (Task 10 D2): `fetchWaybackSnapshot()` refactored into outcome-aware `fetchWaybackOutcome()` (`hit | no-snapshot | snapshot-fetch-failed | api-error`) with a stderr log line per miss class, so "attempted but empty" is distinguishable from "never tried"; pure `classifyWaybackAvailability()` exported for tests. Original error still rethrown unchanged when no snapshot rescues; `deadline.hit` documented as rescue-ineligible (`isHardFailure()` stays false). Tool description now lists timeout/network as hard failures (matches code + `data_model.md`).
- `fetch_web_batch` **timeout contract** (Task 10 D1): render transport timeouts now carry an explicit transient-retry hint (`transient render timeout after Nms; retry this URL alone or in a smaller batch`) with URL attribution; per-item `deadline_ms` budget supported (bounds each item so one slow URL fails fast instead of stalling the batch); tool description documents that other single-fetch options stay unsupported in batch. Verified: axios timeout starts after mutex acquisition (no lock change — timer already measures the render, not the wait); batch per-URL isolation preserved.
- Docs: internal task label removed from the deadline precedence note in `docs/data_model.md` (task-number discipline for prompt-facing docs).
- Docs/contracts: `crawl_web` `focus` documents that the seed is filtered like any page (non-matching seed skipped as `focus filtered (no match)`); `search_web` documents that the synthetic Instant Answer result carries `url: ""` which consumers must accept; `docs/architecture.md` contradiction removed (stale `CI/CD: none currently` line), `src/guard.ts` duty documented in §3.4 (extends `ssrf.ts`, not a duplicate), and §9 roadmap prioritized (SSRF allowlist first, browser actions explicitly deferred) with role-based owners per item.

### Added
- Browsh hardening (Task 08): persistent Firefox profile via `BROWSH_PROFILE_DIR` (default `/data/browsh-profile`, HOME-redirection for the Browsh child; Dockerfile declares `VOLUME`; corrupt profile quarantined to `<dir>.corrupt-<ts>` with one fresh-boot retry), boot-time `prewarm()` (brings the browser up at server start; the first fetch awaits it via `awaitWarmup()` instead of racing it; `BROWSH_PREWARM=0` disables), terminal dims `BROWSH_COLS`/`BROWSH_ROWS` (160x60) passed as `COLUMNS`/`LINES`, `TZ=UTC`, and spawn telemetry on stderr. Verified live: volume holds real profile (`cookies.sqlite`, `cert9.db`), second boot reuses it, `prewarm complete` in logs.
- Bot-guard detection + logging (Task 08, new `src/guard.ts`): strong-marker → immediate kind (`captcha`, `rate-limit`, `ip-block`, `browser-check`, `consent-wall`...), weak rule now (≥2 weak + structural signal `<form`/`<iframe`/`type=password`/`data-sitekey`) OR ≥3 weak (fewer blog-post false positives), 1h `TtlCache` verdict cache capped at 1000 entries (`cacheGuardVerdict()`, LRU via `deleteOldest`), one JSON stderr line per fetch (`event:fetch` + host + guard status + duration; `GUARD_DETECT=0` kill-switch), additive HTML-comment trailer on guarded HTML only (non-HTML guarded hits return bytes unchanged). 20 unit checks pass (`tests/guard-detector-tests.ts`).
- `.env.example`: documents `BROWSH_PROFILE_DIR`, `BROWSH_COLS`, `BROWSH_ROWS`, `BROWSH_PREWARM`, `BROWSH_RECYCLE_REQUESTS`, `GUARD_DETECT`, `GUARD_CACHE_TTL_MS`.
- QA hotfix (Task 08): `quarantineProfileDir` default-deny allowlist (only under `/data` or OS TMP, never the roots, depth ≥3 — refuses with loud log instead of risking host paths); `BROWSH_COLS/ROWS` clamped (80–250/24–100, fallback 160x60 + warning); boot logs `fresh profile dir` vs `reusing profile (N entries)`. Verified live: corrupt-profile recovery (EEXIST → quarantine → fresh boot → `prewarm complete`); width A/B stayed unproven (Browsh fresh-startup flake under load, host egress fine) — A3 unchecked with caveat.

## [2.3.2] - 2026-09-12

### Fixed
- `fetch_web` **section** empty body (Task 07 P1): `extractSectionHtml()` now normalizes heading text (edit-link anchors stripped), hoists wrapped headings (`div.mw-heading > h2 + span.mw-editsection`) via `hoistHeading()`, skips edit spans during collection, and falls back to a document-order walk when content is not a flat sibling of the heading. `extractToc()` char estimates use the same collector. Verified live: `Experimental progress` section went from 153 chars (heading only) to real body text.
- `search_web` **news/entity empty on long queries** (Task 07 P2): empty-only fallback — original vertical runs first; only when merged results are empty, retry once with `simplifyQuery()` (strips quotes, `site:`, AND/OR/NOT, +/- prefixes), then once as plain `web` intent. Non-empty first passes untouched (simple-query baseline cannot regress).
- `search_web` **deadline.hit with zero data** (Task 07 P3): on outer deadline with no results, a cheap browser-free fallback (plain-HTTP DDG-html + Mojeek parse) returns partial results instead of a bare error; original `deadline.hit` thrown only when fallback is also empty. Verified live: 3s deadline returned 5 ranked partials (server log `returning 5 cheap-fallback partial results`).
- `search_web` **paper relevance** (Task 07 P4): arXiv vertical drops withdrawn/retracted entries (`/\bwithdrawn\b|\bretract(?:ed|ion)?s?\b/i` word-boundary on title+summary — keeps legitimate "Retractable" titles), fetches 10 candidates, and re-ranks by title-phrase > title-token > summary-phrase scoring. Verified live: zero withdrawn matches, title-matched papers on top.

## [2.3.1] - 2026-09-01

### Added
- `fetch_web`: **deadline_ms** (hard budget 500-600000ms → `FetchError: deadline.hit: fetch timed out ...` with stable code `"deadline.hit"`; Promise.race inside `fetchWeb()`).
- `fetch_web`: **tier** (`auto|1|2` — `auto` HTTP first → browser escalate (default), `1` HTTP-only direct axios, `2` browser-direct skip sniff; handled in `renderOnce()` via `tierMode`).
- `fetch_web`: **links** (`links=false` strips `[text](url)` → `text` via `stripLinks()` — saves ~30%; default true for backward compat) and **media** (`media=false` strips `![alt](url)` and `<img>` via `stripMedia()`).
- `fetch_web`: **since_last** (`since_last=true` fingerprint check via `blowsh-fetch-fingerprints.json` — unchanged → `unchanged since last fetch (fingerprint age)` one-liner ~30 tokens; changed → `> [changed since last fetch — …]` banner; SHA256 hash, 200-entry prune).
- `fetch_web`: **offset** (`offset=N` skips N chars before `max_chars` truncation via `applyOffset()` — parity with DonSeTch `next_offset` resume; `settleKey` now includes `off:N` + `dl:N`).
- `src/extract.ts`: added `stripLinks()`, `stripMedia()`, `applyOffset()` helpers (shared by fetch and crawl).

### Changed
- Bumped version to 2.3.1 (`package.json` + `server.ts` MCP version + `docs/architecture.md` + `docs/data_model.md`).
- `docs/data_model.md`: extended fetch_web input table with 6 new rows (deadline_ms, tier, links, media, since_last, offset) and output descriptions (deadline.hit, tier modes, links/media stripping, since_last banner, offset).
- `DESIGN.md`: updated token-economy principle (links/media), output rules (links/media/since_last/offset), error codes (fetch deadline.hit), naming (tier enum), golden path (links/since_last example).
- `README.md`: Tool API fetch_web row now lists 16 params (up to offset).

### Fixed
- `src/tools/crawlWeb.ts`: hardened crawler SSRF guard — every dequeued `item.url` is now validated via `assertSafeUrl` before `fetchDom`; on failure records `skipped: {url, reason: "ssrf: ..."}` and `continue`. Frontier expansion also validates each `abs` via `assertSafeUrl` before `pushQueue`, silently skipping private/loopback targets.
- `src/tools/fetchWeb.ts`: fixed `since_last` & `offset` cache pipeline — removed `o.offset` from `settleKey()` (no `off:N` bifurcation), ensured `pageCache.set(key, rawRendered)` saves clean rendered content BEFORE `applyOffset`/`handleSinceLast`/link/media stripping; those transforms now happen strictly on the read path after cache retrieval (both hits and fresh renders). Prevents duplicate `> [changed …]` banners and enables `offset` reuse on hits.
- `tests/qa-boundary-tests.ts`: expanded to V3 suites — `V3a` verifies `applyOffset` on cache hits without key bifurcation (`settleKey` no `off:`), `V3b` verifies `since_last` repeated fetch returns stable one-liner without duplicate banners (and changed banner on actual change), `V3c` verifies `crawlWeb` SSRF private IP rejection via `isPrivateAddress` (127.0.0.1, 10/8, 192.168/16, 172.16/12, 169.254/16).

### Notes
- Remaining DonSeTch gaps deferred: `budget_tokens`, `image_text` (OCR), `actions`/`shot` (browser control), reference handles (L/S) — require Ghost browser / OCR runtime not present in blowsh image. Documented in `tasks/qa/06-` and `docs/architecture.md` roadmap.

## [2.3.0] - 2026-09-01

### Added
- `fetch_web`: **focus** (BM25-lite relevance filter — keeps only blocks scoring against query, header `> Focus filter ...`, falls back with `[focus: no blocks matched ...]`; 50-80% token reduction) — DonSeTch parity.
- `fetch_web`: **toc** (heading outline only, `extractToc()`) and **section** (single section by heading substring, `extractSectionHtml()`) — two cheap calls replace one expensive full-page fetch.
- `fetch_web`: **must_contain** probe mode (MATCH/NO-MATCH + ≤3 excerpts, `probeMustContain()`; substring or `/regex/` case-insensitive, ~60 tokens vs 4k) — verification without context bloat.
- `fetch_web`: **archive** resurrection (`archive="auto"` on hard failure serves Wayback `archive.org/wayback/available` snapshot labeled `> [archive snapshot from YYYY-MM-DD ...]`; `archive="only"` goes straight to Wayback; `archive.stale` error when none).
- `fetch_web`: **stitch** (`stitch=true` follows `rel=next` up to 6 parts / 48k chars, `findNextUrl()` + `fetchStitchedMarkdown()`, same-host only, `*(part N)*` markers).
- `search_web`: **query_variants** (max 2 alternate formulations, searched in parallel via `searchSingleQuery()` per variant, merged with dedup).
- `search_web`: **intent** (`auto|web|code|paper|news|entity`, `detectIntent()` — code→GitHub, paper→arXiv, news→HN Algolia, entity→Wikipedia opensearch, fetched via direct axios verticals).
- `search_web`: **deadline_ms** (hard budget 500-600000ms, races whole search → `FetchError: deadline.hit: search timed out ...` with stable code).
- `search_web`: expanded to **4 rendered engines** (DDG + Bing + Brave + Mojeek) fused by **consensus** (`mergeResults()` — cross-engine agreement sorting, not winner-takes-all) plus query cache (`queryCache`, intent-aware TTL 300s-1800s).
- **New tool `crawl_web`**: sitemap-aware crawl (`discoverSitemaps()` + `parseSitemapXml()`), frontier best-first (`scoreCandidate()` BM25-lite), Governor pacing (dwell variance + crawl-delay + exponential backoff on 429), globs (`scopeAllowed`/`effectiveExcludes`), `robots.txt` (`fetchRobots`/`isAllowed`), budgets (`max_pages`/`max_total_chars`/`deadline_s`/`max_depth`), disk-backed **resume tokens** (`blowsh-crawl-resumes.json`, 30 min TTL, atomic rename) and **since_last** delta (`blowsh-crawl-fingerprints.json`, <24h), `qualityScore`/`contentKind`, stop reasons (`FrontierEmpty|MaxPages|CharBudget|DepthLimit|Deadline|ThrottledOut`), `crawl_delay` surfacing.
- `src/extract.ts`: added helpers `focusFilter`, `extractToc`, `extractSectionHtml`, `probeMustContain`, `findNextUrl` (shared by fetch and crawl).

### Changed
- Bumped version to 2.3.0 (`package.json` + `server.ts` MCP version).
- `docs/data_model.md`: full input/output specs for fetch_web new params and crawl_web (5 tools total).
- `docs/architecture.md`: project structure + system diagram + component sections updated for 5 tools, new helpers, and crawl persistence files.
- `DESIGN.md`: token-economy principle extended (focus/toc/must_contain), output rules (focus/archive/stitch/probe/toc shapes), error codes (archive.stale, deadline.hit, Section not found, resume expired), naming (crawl_web), golden paths.
- `README.md`: Key Features, How it Works, Example Usage (focus/probe/crawl), Project Structure, Tool API (fetch_web/search_web/crawl_web), AI-Guided Selection updated for v2.3.0.

### Gap vs DonSeTch (remaining, deferred to v2.4)
- Reference handles (L/S), progressToken streaming, full page-memory diff, domain adapters (Reddit/npm/PyPI/crates), browser actions (click/type/press), temporal stealth/TLS — documented in `docs/architecture.md` roadmap and task backlog.

## [2.2.1] - 2026-08-23

### Fixed
- `search_web`: Bing search results now return real destination URLs instead of Bing redirect wrappers (`bing.com/ck/a?...`). Unified redirect decoding across DuckDuckGo (`uddg` param), Bing (`u` base64 param with 2-byte version prefix stripping), and Google (`/url?q=` param) into a single `decodeRedirect()` function.
- `fetch_web`: Added pre-fetch Content-Type sniff (5s timeout HEAD/GET probe) before invoking Browsh. Non-HTML endpoints (JSON APIs, plain text, SSL errors) now return immediately instead of wasting 30s on a Browsh timeout. Non-2xx statuses propagate with HTTP status code in the error message. Fixed GET fallback that used `maxContentLength: 0` (rejected every response body).
- `fetch_web` non-HTML fast path: Added 10 MB `maxContentLength` safety cap and `truncate()` to prevent OOM on oversized JSON/text responses. Exceeding the cap throws a descriptive `FetchError`.
- `fetch_web` plain text: Rewrote `cleanPlainText()` to detect and strip the minimum consistent leading indentation across all content lines, removing Browsh terminal padding while preserving relative indentation (e.g. code blocks, indented paragraphs).
- `extract_links`: Replaced simple semantic element stripping with scoring-based link ranking. Links are scored via URL depth, text descriptiveness, and DOM position heuristics. Noise links (login, settings, terms, status pages) are filtered out. Content links now consistently appear first.

### Changed
- Bumped version to 2.2.1.

## [2.2.0] - 2026-08-17

### Added
- Prebuilt container image published to GitHub Container Registry: `ghcr.io/mokhtarabadi/blowsh-mcp:latest`. New Docker users can pull and run the server directly without building locally.
- CI/CD: GitHub Actions workflow `.github/workflows/docker-publish.yml` builds and pushes the image on `main` pushes and `v*` tags (tag set: `latest`, branch, semver, `sha-<sha>`), with a container smoke test (MCP initialize → tools/list) that fails the run if the tool surface is broken.
- OCI provenance labels on the Docker image (`org.opencontainers.image.*`).

### Changed
- Bumped version to 2.2.0 (`package.json` + server-reported MCP version).
- README documents the prebuilt image (Quick Start) and opencode config examples now use `ghcr.io/mokhtarabadi/blowsh-mcp:latest` with a 120 s timeout.
- `docs/architecture.md` deployment section updated with registry + CI/CD distribution path.

## [2.1.1] - 2026-08-03

### Fixed
- `search_web` latency: DuckDuckGo and Bing are now rendered concurrently; the first engine to return results aborts the other (worst case bounded by the slowest single engine instead of the sum). The DDG Instant Answer probe runs in parallel too.
- `search_web` timeouts (`-32001`): enrichment is now sequential with a 45 s wall-clock budget, and searches can no longer exceed the engines' combined render time — total worst case ~50 s, safely inside the recommended 120 s client timeout.
- `browshManager` `ECONNREFUSED 127.0.0.1:4333`: one-shot respawn-and-retry now also engages when the renderer port is gone (browser crashed externally, not just after a recycle), via `ECONNREFUSED`/`ECONNRESET`/`EHOSTUNREACH`/`ENETUNREACH` detection; cancellation (engine race abort) passes through untouched.
- `search_web` results now carry `fetched_at` (UTC epoch ms) so stale search results are detectable by consumers.

### Changed
- Bumped version to 2.1.1.
- opencode MCP client config: blowsh server timeout and `experimental.mcp_timeout` raised from 30 s to 120 s (global + project configs).

## [2.1.0] - 2026-08-03

### Added
- `search_web`: `page` parameter for paginated search results (1–10, DuckDuckGo & Bing offset synthesis).
- `search_web`: DuckDuckGo Instant Answer fast path — zero-click abstracts surfaced as a synthetic result when available.
- `search_web`: `enrich` opt-in flag — top-3 result snippets replaced with fetched markdown content (≤1500 chars).
- `fetch_web`: `type: "pdf"` — SSRF-guarded direct PDF download with pdftotext extraction (configurable size cap `PDF_MAX_BYTES`, default 20 MB).
- `browshManager`: request-count-based process recycling (`BROWSH_RECYCLE_REQUESTS`, default 100).
- `browshManager`: idle timeout with automatic kill + cache mop (`BROWSH_IDLE_TIMEOUT_MS`, default 10 min).

### Changed
- Bumped version to 2.1.0.
- Dockerfile: added `poppler-utils` for PDF text extraction.

## [2.0.0] - 2026-08-02

### Added
- `search_web` tool: search the web (DuckDuckGo HTML with Bing fallback) and return ranked results with snippets.
- `extract_links` tool: list hyperlinks (text + absolute URL) from a JS-rendered page.
- `fetch_web_batch` tool: fetch up to 10 URLs per call with per-URL error isolation.
- `fetch_web` options: CSS `selector` extraction, `max_chars` output cap, and `wait_ms` JS-settle polling.
- Readability-style main-content extraction for Markdown output (boilerplate stripping).
- In-memory TTL render cache (default 5 min, `CACHE_TTL_MS`).
- SSRF guard: blocks loopback, private, link-local, reserved, and IPv4-mapped-IPv6 addresses (DNS-resolved); disable with `ALLOW_PRIVATE_URLS=true`.
- Structured error signaling: tools throw `FetchError` (with HTTP status when available); MCP responses set `isError` instead of returning error strings.
- Configurable per-request timeout (`BROWSH_REQUEST_TIMEOUT_MS`, default 30 s).

### Changed
- Upgraded all dependencies to latest: `@modelcontextprotocol/sdk` 1.30.0, `axios` 1.19.0, `cheerio` 1.2.0, `dotenv` 17.4.2, `zod` 4.4.3, TypeScript 7.0.2.
- Replaced `ts-node` with `tsx` for `npm run dev`; `tsconfig` moved to `moduleResolution: NodeNext` (TS 7 requirement).
- Node engine requirement raised to `>=20.18.1` (zod 4).
- Dockerfile: multi-stage build, html2markdown bumped to v2.5.2, `BROWSH_FIREFOX_PATH` set to `/usr/bin/firefox-esr`.
- MCP server version reported as 2.0.0.
