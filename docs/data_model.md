# Data Model

This document describes every MCP tool's input schema and output shape. The MCP wire format is JSON-RPC 2.0 over stdio;

## Response Envelope

- **Success:** `result.content[0] = { type: "text", text: <string> }`, `isError: false`.
- **Failure:** `isError: true`, `content[0].text` is a `FetchError` message (never a mock success string).
  - Format: `FetchError: <message> [http <status>]` when the HTTP status is known.

## Tools

### 1. `fetch_web`

**Input (`selectors.fetch_web`)**

| Field          | Type                  | Required | Constraints               |
|----------------|-----------------------|----------|---------------------------|
| `url`          | string                | yes      | `http(s)://`, SSRF-guarded |
| `type`         | `"plain"|"html"|"markdown"|"pdf"` | yes  | deterministic   |
| `selector`     | string (CSS)          | no       | first match only |
| `max_chars`    | number                | no       | 100..2_000_000 |
| `wait_ms`      | number                | no       | 0..60_000     |
| `focus`        | string                | no       | BM25 query — relevance filter |
| `toc`          | boolean               | no       | heading outline only |
| `section`      | string                | no       | heading substring (case-insensitive) |
| `must_contain` | string                | no       | probe: substring or `/regex/` |
| `archive`      | `"auto"|"only"|"off"` | no       | Wayback resurrection |
| `stitch`       | boolean               | no       | follow rel=next (markdown only) |
| `deadline_ms`  | integer               | no       | 500..1_800_000 hard budget (deadline.hit) |
| `tier`         | `"auto"|"1"|"2"`      | no       | auto / 1 HTTP-only / 2 browser-only |
| `links`        | boolean               | no       | include [text](url) (default true, false saves 30%) |
| `media`        | boolean               | no       | include ![alt](url)/<img> (default true) |
| `since_last`   | boolean               | no       | change check — one-liner if unchanged |
| `offset`       | integer               | no       | 0..10_000_000 resume from next_offset |

When `type: "pdf"`, `selector`, `max_chars`, `wait_ms`, `focus`, `toc`, `section`, `must_contain`, `archive`, `stitch`, `deadline_ms`, `tier`, `links`, `media`, `since_last`, `offset` are ignored and the
browser is bypassed entirely: the PDF is downloaded directly (SSRF-guarded,
size-capped via `PDF_MAX_BYTES`, default 20 MB) and piped through `pdftotext`.

**Output:** `text` = requested content shape:
- `plain` → readable terminal text (or `selector`'s text content).
- `html` → full post-JS DOM; with `selector`, that element's inner HTML.
- `markdown` → html2markdown output of the main content (`selector` or readability-extracted body).
- `pdf` → extracted plain text from the PDF document (via pdftotext).
- `toc=true` → heading outline only (`# Table of Contents` with `h1..h6` + char estimates), no body.
- `section="..."` → that heading's section markdown (heading + siblings until next heading of same/higher level). Throws `FetchError` if not found.
- `focus="query"` → BM25-lite filtered markdown (only blocks scoring >0.25) with header `> Focus filter ...`; falls back to full page with `[focus: no blocks matched ...]` notice when nothing matches.
- `must_contain="..."` → probe collapsed output: `MATCH` or `NO-MATCH` for pattern + ≤3 excerpts (`…context…`). Full fetch still happens; only output collapses (token saver ~60 vs 4k).
- `archive="auto"` → on hard failure (404/paywall/timeout/network/empty extraction) serves a Wayback snapshot labeled `> [archive snapshot from YYYY-MM-DD via Wayback Machine ...]`. The availability API is the fast path; an `api-error` payload or transport failure is retried once, then the CDX API is queried with `filter=statuscode:200&limit=1`. When no snapshot exists the original error is rethrown unchanged (miss class logged to stderr: `no snapshot available | snapshot fetch failed | api-error`); `deadline.hit` expiry is NOT rescued (not a hard failure); `archive="only"` goes straight to Wayback and throws `archive.stale` only on a genuine miss.
- `stitch=true` → follows `rel=next` up to 6 parts / 48k chars, returns stitched markdown with `*(part N)*` markers; same-host only.
- `deadline_ms` → hard budget 500-1800000ms; on expiry throws `deadline.hit: fetch timed out after ...` with stable code.
- **HTTP status** → a status `>= 400` fails the fetch with `statusCode` set, on the HTTP tier and on the browser tier, EXCEPT a bot-guard status (`401|403|429`) on an HTML response in the auto tier: those proceed to the browser so `detectGuard` can report them, and a JSON 403 still fails. (`tier: "2"` has no content-type prior and proceeds on a bot-guard status.) Browsh renders a 404 body with HTTP 200, so the status is resolved (content-type sniff, or a HEAD probe when the sniff is skipped) before the browser boots and before anything is cached — a rendered error page is never `ok: true`.
- **Bot-guard verdict** → when the served content, or the DOM it was converted from, matches a challenge/rate-limit signature, EVERY type carries a visible marker: `html` appends `<!-- guard: <kind> host=<host> -->`, `markdown` prepends `> [guard: ...]`, `plain`/`pdf` prepend `[guard: ...]`. Detection is advisory: it never changes routing and never throws. `GUARD_DETECT=0` disables detection and the marker.
- **Bot-guard scan source and caps** → the detector scans the captured DOM (or raw archive body) and falls back to the served payload only when no richer source exists (Browsh terminal text, page-cache hit). A `must_contain` probe keeps `MATCH`/`NO-MATCH` on line one and is re-truncated after the notice. `max_chars` counts a prepended banner for `markdown`/`plain` and for probe responses; `pdf` and `html` payloads are never re-truncated by the notice. `offset` does not count the banner.
- **Bot-guard verdict scope** → a fresh render that flags records its verdict under the page cache key it populated (`pageGuardVerdicts`). A later page-cache hit for THAT page re-attaches the marker from the page verdict. `guardVerdictCache` remains host-scoped but is observability only — it never drives a notice, so a host that flagged any page does not taint every other page on it.
- **Chrome-only markdown** → a large rendered DOM (`>= 5000` chars) whose extracted markdown is short (`< 1200` chars) and almost entirely link/banner chrome (`< 200` prose chars) throws `empty.extraction` after exactly one full-DOM retry. `type: "html"` is exempt (its payload is markup) and `type: "plain"` has no DOM to measure.
- `tier="auto"|"1"|"2"` → `auto` (default, HTTP first → browser escalate), `1` HTTP-only, `2` browser-direct (skip sniff, always Browsh).
- `links=false` → strips `[text](url)` → `text` (saves ~30% tokens); `media=false` strips `![alt](url)` and `<img>`.
- `since_last=true` → fingerprint check (`blowsh-fetch-fingerprints.json`); unchanged → `unchanged since last fetch (fingerprint age)` one-liner; changed → `> [changed since last fetch — …]` banner.
- `offset=N` → skips N chars before `max_chars` truncation (resume via `next_offset` hint in DonSeTch parity).

### 2. `search_web`

**Input**

| Field            | Type    | Required | Constraints      |
|------------------|---------|----------|------------------|
| `query`          | string  | yes     | non-empty        |
| `max_results`    | integer | no      | 1..30, default 10 |
| `page`           | integer | no      | 1..10, default 1 |
| `enrich`         | boolean | no      | default false; top-3 snippets replaced with fetched markdown |
| `query_variants` | string[] | no     | max 2 alternate formulations, searched sequentially, merged |
| `intent`         | `"auto"|"web"|"code"|"paper"|"news"|"entity"` | no | default auto (detects) — code adds GitHub, paper arXiv, news HN, entity Wikipedia |
| `deadline_ms`    | integer | no      | 500..1_800_000, work budget. Defaults to `SEARCH_DEADLINE_MS` (900000) when omitted; time spent waiting for the render slot is excluded (paused), a never-paused budget expires at `deadline_ms`, and the backstop bounds the wall clock at `deadline_ms + BROWSH_QUEUE_TIMEOUT_MS`. On expiry in-flight renders are aborted and the call throws `deadline.hit` (after one bounded cheap-fallback attempt), never an unbounded hang |

Notes: `deadline_ms` is a **work** budget: the timer is paused while a render waits for the single browser slot, because that wait is another caller's work, so queued parallel searches no longer fail on each other. A never-paused budget expires at its own value; the backstop timer bounds total wall clock at `deadline_ms + BROWSH_QUEUE_TIMEOUT_MS`. The post-expiry cheap fallback (DDG-html + Mojeek over plain HTTP) spends ONE total cap of `min(2000, floor(budget/2))` ms with a 250 ms floor, so a 1500 ms budget can no longer return after 6.5 s. `page` synthesizes engine-specific offsets (Google/Startpage/Bing/Brave/Mojeek 10/page, DDG 20/page). Tiered fallback chain: Google attempted first with robot-block detection and short-circuits on clean results; Startpage proxy second; 4-engine consensus pool (Brave, Mojeek, Bing, DDG) third, rendered **sequentially** so one search holds at most one place in the queue. Blocked renders resolve to empty so the chain moves on. Every render goes through one serialized browser slot; a queued render is bounded by `BROWSH_QUEUE_TIMEOUT_MS` (default 600000) and by the request's abort signal, so a slow queue fails honestly instead of hanging. An engine whose page matched the block detector is remembered as blocked for `SEARCH_BLOCKED_ENGINE_TTL_MS` (default 600000) and skipped on later searches while another candidate remains untried. Brave/Mojeek add coverage beyond DDG/Bing. When DDG's Instant Answer API returns an abstract, a synthetic result with `url: ""` and `title: "Instant Answer"` is prepended; it counts toward `max_results`. `enrich: true` is best-effort — a failed enrichment fetch keeps the original snippet, and the phase is clamped to the remaining search budget. `query_variants` are searched sequentially (up to 3 queries including base) and merged with dedup (flat array, backwards compatible). `intent` selects verticals (code→GitHub, paper→arXiv, news→HN Algolia, entity→Wikipedia opensearch) fetched via direct axios (no Browsh). `deadline_ms` gates the whole search as a work budget; on expiry throws `deadline.hit`. Precedence rule: deadline expiry with zero data returns cheap-fallback partials when available, else throws `deadline.hit` — never a bare `[]`. An aborted engine under a fired global deadline is a deadline signal, not an ordinary empty set; a per-query `deadline.hit` propagates through `query_variants` instead of being swallowed. An empty organic result set with no deadline fired stays terminal success `[]`, with one narrow exception: when at least one attempted engine hit its per-engine cap, the merge is empty, and the budget is still live, the search makes one bounded browser-free probe (DDG-html + Mojeek, `min(remaining, CHEAP_FALLBACK_MAX_MS)` with a `CHEAP_FALLBACK_MIN_MS` floor) before answering. Each rendered engine is capped at `resolveEngineCapMs(remaining)=min(floor(remaining/2), MAX_ENGINE_CAP_MS)` covering startup+render; the cap pauses during queue wait and never marks the blocked-engine breaker. The consensus pool exits early once `max_results` unique URLs exist or two distinct engines agree on a URL; when the resolved per-engine cap falls below `MIN_USEFUL_RENDER_MS` (under about 3 s of budget), the pool and the fallback short-circuit to the cheap probe.

**Output** `text` = pretty-printed JSON array:

```json
[
  { "title": "Browsh", "url": "https://www.brow.sh/", "snippet": "…", "fetched_at": 1754250000000 }
]
```

Each result carries `fetched_at` (UTC epoch milliseconds, per `docs/conventions.md`)
so consumers can assess staleness. The synthetic Instant Answer result uses the
same field with `url: ""` — consumers MUST accept an empty `url` (it still counts
toward `max_results`). Engines are rendered sequentially and merged by consensus; an empty organic result set is
terminal success `[]`. Query cache (intent-aware TTL) dedups repeats.

### 3. `crawl_web`

**Input (`selectors.crawl_web`)**

| Field            | Type      | Required | Constraints |
|------------------|-----------|----------|-------------|
| `url`            | string    | yes      | http(s) seed, SSRF-guarded |
| `mode`           | `"full"|"map"|"content"` | no | default full (sitemap map + content) |
| `focus`          | string    | no       | BM25-lite topic — ranks frontier and filters pages (seed included: a non-matching seed is skipped as `focus filtered (no match)`) |
| `max_pages`      | integer   | no       | 1..200, default 10 |
| `max_depth`      | integer   | no       | 0..10. full/content: default 2 (0=seed only). map: no default = unlimited inventory; when set, limits the map to that path depth below the seed path |
| `max_total_chars`| integer   | no       | 4000..500_000, default 60_000 |
| `per_page_max`   | integer   | no       | 400..40_000, default 8_000 |
| `include_paths`  | string[]  | no       | globs to include (e.g. ["/docs/*"]) |
| `exclude_paths`  | string[]  | no       | globs to exclude (merged with defaults: login, cart, tags, archive ...) |
| `same_host`      | boolean   | no       | default true |
| `respect_robots` | boolean   | no       | default true (reads Disallow + crawl-delay) |
| `deadline_s`     | integer   | no       | 5..600, default 120 |
| `resume`         | string    | no       | resume token (30 min disk-backed) |
| `since_last`     | boolean   | no       | delta: skip unchanged (<24h fingerprint) |

**Output** `text` = pretty-printed JSON object:

```json
{
  "seed": "https://docs.example.com",
  "pages": [
    { "url": "https://docs.example.com/a", "title": "Auth", "kind": "Docs", "markdown": "# Auth\n…", "chars": 3200, "quality": 0.82, "duplicate": false, "parent": "https://docs.example.com", "score": 1.5, "lastmod": "2026-08-10" }
  ],
  "map": ["https://docs.example.com/a", "https://docs.example.com/b"],
  "queued": ["https://docs.example.com/c"],
  "filtered_out": 0,
  "skipped": [{ "url": "https://docs.example.com/private", "reason": "robots disallow" }],
  "stop": "MaxPages",
  "elapsed_s": 12.3,
  "resume": "crawl_abc123",
  "crawl_delay": 1.0
}
```

`stop` values: `FrontierEmpty` (done), `MaxPages`, `CharBudget`, `DepthLimit`, `Deadline`, `ThrottledOut`, `Cancelled`. `resume` is non-null when stopped early with remaining queue (30 min TTL, file at `os.tmpdir()/blowsh-crawl-resumes.json`). `since_last` uses fingerprint file `blowsh-crawl-fingerprints.json` (<24h). Quality 0-1 (length + headings/code/table heuristics); kind `Article|Listing|Docs|Table|Page`.

**Map ordering.** `mode: "map"` is seed-path-scoped, not a host inventory in sitemap order. The seed is always the first entry (even when the sitemap never listed it), then candidates are ordered by path affinity (same path, then under the seed path, then same host), then by depth below the seed, then by original sitemap order; the 120-entry cap is applied last. An explicit `max_depth` limits the map to that many path segments below the seed path (so `max_depth: 0` returns the seed only); omitted, the whole sitemap inventory is eligible.

### 4. `extract_links`

**Input**

| Field   | Type    | Default | Constraints        |
|---------|---------|---------|---------------------|
| `url`   | string  | –       | SSRF-guarded, http(s) |
| `limit` | integer | 50      | 1..200             |

**Output** `text` = pretty-printed JSON array:

```json
[
  { "text": "Learn more", "url": "https://iana.org/domains/example" }
]
```
Internal de-duplication applied; `javascript:`/`mailto:`/`tel:`/`data:`/`blob:`/`#` hrefs are dropped; relative URLs are absolutized against the page URL.

### 5. `fetch_web_batch`

**Input**

| Field       | Type             | Required | Constraints      |
|-------------|------------------|----------|------------------|
| `urls`      | string[]         | yes     | 1..10 urls         |
| `type`      | enum (as fetch_web) | yes    |        |
| `selector`  | string           | no      |  |
| `max_chars` | integer          | no      |  |
| `wait_ms`   | integer          | no      |  |
| `deadline_ms` | integer        | no      | 500..1_800_000 per-item budget; slow items fail fast with `ok:false` |

Batch supports only these fields — `focus/toc/section/must_contain/archive/stitch/tier/links/media/since_last/offset` stay single-fetch-only by contract. URLs are fetched **sequentially** (every render shares one browser slot, so concurrency would only stack queue waiters) and the render cache is reused between items. Render transport timeouts carry a transient-retry hint with URL attribution.

**Output** `text` = pretty-printed JSON array, per-URL result (a single bad URL never fails the batch):

```json
[
  { "url": "https://example.com", "ok": true, "content": "# Example Domain\n…" },
  { "url": "http://127.0.0.1:4333/", "ok": false, "error": "FetchError: SSRF guard: refused to fetch private address '127.0.0.1'" }
]
```

## Shared Data Rules

- **URLs:** absolute, `http(s)`; relative resolved against the source page; extracted links are absolute.
- **Caching keys:** `url + settleKey(type, selector, wait_ms, focus, toc, section, must_contain, archive, stitch, tier, links, media, since_last, offset, deadline_ms)` for page renders; `url + ":links"` for link lists. Truncation (`max_chars`) is applied at read time; never cached truncated. Archive-only fetches use distinct key `archive-only|...`. `offset` is applied post-cache before truncation; `since_last` fingerprint file `blowsh-fetch-fingerprints.json` handled outside cache.
- **JS settle:** with `wait_ms > 0`, successive independent renders of the same URL are compared; if two consecutive DOMs are identical the render is considered settled.
- **Crawl resume:** tokens are `crawl_<ts>_<rand>` stored in `os.tmpdir()/blowsh-crawl-resumes.json`, swept on every use (30 min TTL), atomic write via rename.
- **Fraction of numbers:** duration/timestamps are in UTC ms (per `docs/conventions.md`).
