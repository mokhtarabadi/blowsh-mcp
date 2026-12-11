# Task 280: Stop the density scan from wedging the HTTP server

**File:** `tasks/qa/280-event-loop-density-scan.md`
**Source:** manager
**Type:** bug
**Status:** in-progress
**Submitted:** 2026-12-11T20:15:39Z
**Started:** 2026-12-11T20:15:15Z

## Source Context

### Variant C: Manager (`**Source:** manager`)

## Goal

Keep the singleton HTTP server accepting `/health` and `/mcp` after a large render, by making main-content scoring linear and time-bounded, then release that fix as 2.10.3.

## Manager's Notes

The live `blowsh-singleton` container (image `ghcr.io/mokhtarabadi/blowsh-mcp:latest`, package 2.10.2) was started with `docker run`, host networking, `MCP_HOST=127.0.0.1`, `MCP_PORT=8107`, volume `browsh-profile-proxy`, and `PROXY_TYPE=none`. It is not a Compose service. The process was up for three days and stopped answering at 2026-12-11T15:44:01Z: the listen socket on `127.0.0.1:8107` accepted connections (accept queue grew past 38) and returned no HTTP bytes. The main thread stayed in `R` state at about one core. Its program counter sat in V8 JIT code that classifies UTF-16 whitespace (`cmp $0x20`, tab through carriage return). That is `String.prototype.trim` / `.text()`, which `extractMainHtml` calls once per `div`/`section`/`p`, plus a per-element `[lang]` walk. A container-side timing check showed the cost is quadratic: 800 nested elements took about 2.9s, which reaches hours near 50k elements. Deadlines cannot fire while that loop owns the event loop. Ship the fix as 2.10.3, push `main` and tag `v2.10.3` so CI publishes the image, then recreate the local singleton from that image.

Autopilot was requested. This repo has no `.opencode/cognitive-mode.json`, so the mode fails safe to manual and `brain_turn` was not called. The Manager's order is the plan.

Brainstorm: not required — one bug in an existing scorer, easy to reverse by restoring the per-element walk.

## Local TODOs

- [x] Confirm the live wedge (accept queue, thread state, post-release silence)
- [x] Score main content in one tree walk and keep the winning element until a single serialize
- [x] Bound the walk so a future regression returns `body` instead of freezing the server
- [x] Cover the multilingual ranking contract and a nested-DOM time bound
- [x] Bump the package to 2.10.3 and record verification

## Acceptance Criteria

- [x] `extractMainHtml` still prefers the page-language paragraph, rejects a mixed wrapper, and keeps monolingual length ranking and first-wins ties
- [x] A nested DOM of 2000 elements finishes `extractMainHtml` in under one second
- [x] The density walk cannot hold the event loop without a logged body fallback
- [x] Package version, `src/version.ts`, changelog, and the architecture version line all say 2.10.3

## Verification Evidence

- **Test command:** `rtk test npx tsx tests/multilingual-relevance-guard-regression.ts`; `rtk test npx tsx tests/event-loop-density-tests.ts`; `rtk test npx tsx tests/version-single-source-tests.ts`; `rtk test npm run build`
- **Expected result:** ranking suite 17 checks, density suite 4 checks under one second, version suite passes, `tsc` exits 0
- **Actual result:** ranking 17 checks passed; density 4 checks passed in 263ms for 2000 nested elements; version suite 18 checks passed; `tsc` exited 0 (`blowsh-mcp@2.10.3 build`)
- **Exit code:** 0 for each command
- **Stack skip:** repo root `/home/mohammad/blowsh-mcp`. Marker scan: no `src/ports/`, no `nest-cli.json`, no `next.config.*`, no `vite.config.*`. Matched skills: none. Gate used is `tsc` plus the three `tsx` suites above, because this repo's gatekeeper is strict `tsc` and there is no stack skill for a TypeScript MCP server.

> Verification runner rule: the first verification run MUST use the `rtk test` prefix. A raw rerun is allowed only after a failed RTK run.

## Definition of Done

The task is NOT done unless ALL of the following are true (unconditional, applies to every source type):

- [x] Build/Test/Lint pass with exit code 0
- [x] `lint_task_file` passes on the active task file
- [x] `CHANGELOG.md` updated via Parse-Then-Append
- [x] `testing-verification` applied and evidence recorded

> **Box-checking mandate:** During the implementation summary, check every Acceptance Criteria and Definition of Done box that the Verification Evidence actually satisfies.

## Risk & Rollback

- **Risk:** A scoring shortcut could pick a different block on a multi-language page, or the body fallback could return more chrome when the budget trips.
- **Rollback plan:** Restore the per-element `.text()` / `.find("[lang]")` loop in `src/extract.ts` and republish the previous image tag `2.10.2`. The running singleton is recreated from the image, so rolling the container back does not need a data migration.

---

## Decision Log

**[2026-12-11] [D1] [EXECUTOR-DETECTED]:** Replace the per-element Cheerio text and language walks with one memoized tree walk, and fall back to `body` if that walk exceeds two seconds.

- **Rationale:** The live process was wedged in V8's whitespace classifier after `browshManager` logged `release`. The only synchronous work on that path that is quadratic in DOM size is `extractMainHtml`'s density scan. A container benchmark of 800 nested elements took 2.9s and scales to hours. The HTTP accept loop shares that thread, so `/health` and `/mcp` stop.
- **Alternatives considered:** Restart the container only (the next large page wedges it again). Move extraction to a worker thread (correct isolation, much larger change, not required once the walk is linear). Rewrite `cleanPlainText`'s leading/trailing regex (timed on this V8; those patterns returned in milliseconds, so they are not this outage).
- **Impact:** Small pages keep the same winner. A pathological DOM returns within the budget, and the server keeps accepting.

## Execution Log & Reasoning

Assumption A1: the wedge is `extractMainHtml`, not `cleanPlainText`. The program counter was inside V8's whitespace classifier, which both `.trim()` and `\s` use. Timing `^(\s*\n)+` and `(\n\s*)+$` on this V8 finished a 200k-character input in about 1ms, so those patterns are not the four-hour spin. Timing the per-element `.text()` plus `.find("[lang]")` walk inside the running image gave 821ms at 400 nested elements and 2939ms at 800, which is quadratic and reaches hours near 50k elements.

The live container is `blowsh-singleton`, image `ghcr.io/mokhtarabadi/blowsh-mcp:latest` reporting package 2.10.2. `NetworkMode=host`, `MCP_HOST=127.0.0.1`, `MCP_PORT=8107`, volume `browsh-profile-proxy`. It is a `docker run` container, not a Compose service. `docker compose ls` does not list it. Last log line was `[browshManager] release` at 2026-12-11T15:44:01Z. After that the listen socket on port 8107 kept a growing accept queue and `curl` to `/health` and `POST /mcp` received zero bytes. Main-thread utime advanced about one core. RSS stayed near 131MB, which fits a large DOM, not a multi-gigabyte leak.

`src/extract.ts` now memoizes descendant text spans and language sets, keeps the winning element, and serializes it once. A walk past two seconds logs `[extract] density scan exceeded` and returns `body`. `tests/event-loop-density-tests.ts` covers the nested case. Version bumped to 2.10.3 in `package.json`, `package-lock.json`, `src/version.ts`, `CHANGELOG.md`, `AGENTS.md`, and `docs/architecture.md`. `src/DECISIONS.md` and `src/README.md` record the scoring change.

Mode: autopilot was requested. No `.opencode/cognitive-mode.json` is present, so the mode fails safe to manual and `brain_turn` was not called. The Manager's order is the plan. Brainstorm: not required.

## Factual Git Diff

<!-- BEGIN_GIT_DIFF -->
```diff
diff --git a/AGENTS.md b/AGENTS.md
index e029885..5bbccd0 100644
--- a/AGENTS.md
+++ b/AGENTS.md
@@ -2,7 +2,7 @@

 ## Project Overview

-blowsh-mcp is a Model Context Protocol (MCP) server that exposes Browsh — a fully JavaScript-capable terminal browser backed by headless Firefox — to AI agents. It renders any modern web page after full JS execution and returns plain text, HTML, or Markdown. Current version is 2.10.2 (see CHANGELOG.md); 2.0.0 added web search, link extraction, batch fetching, structured extraction, an SSRF guard, and a TTL render cache.
+blowsh-mcp is a Model Context Protocol (MCP) server that exposes Browsh — a fully JavaScript-capable terminal browser backed by headless Firefox — to AI agents. It renders any modern web page after full JS execution and returns plain text, HTML, or Markdown. Current version is 2.10.3 (see CHANGELOG.md); 2.0.0 added web search, link extraction, batch fetching, structured extraction, an SSRF guard, and a TTL render cache.

 **Tech stack:** TypeScript 7 (strict, NodeNext ESM), Node.js >= 20.18, @modelcontextprotocol/sdk 1.30, zod 4, axios, cheerio, html2markdown CLI (external binary), Browsh CLI + Firefox (external binaries), Docker (multi-stage fat image).

diff --git a/CHANGELOG.md b/CHANGELOG.md
index 6496996..c922d1f 100644
--- a/CHANGELOG.md
+++ b/CHANGELOG.md
@@ -2,6 +2,12 @@

 ## [Unreleased]

+## [2.10.3] - 2026-12-11
+
+### Fixed
+
+- `src/extract.ts`: main-content scoring no longer calls Cheerio `.text().trim()` and `.find("[lang]")` on every `div` / `section` / `p`. That walk is quadratic on a nested DOM and it runs on the HTTP thread after the browser slot is released, so a large page stopped `GET /health` and `POST /mcp` from being accepted. Each node is measured once, the winner is serialized once, and a walk that exceeds two seconds logs and returns `<body>` instead of holding the accept loop. Ranking behavior is unchanged: page-language paragraphs still beat mixed wrappers, and monolingual pages still rank by length with first-wins ties. Regression coverage in `tests/event-loop-density-tests.ts` (2000 nested elements under one second) and `tests/multilingual-relevance-guard-regression.ts`.
+
 ## [2.10.2] - 2026-12-03

 ### Fixed
diff --git a/docs/architecture.md b/docs/architecture.md
index 58f7256..11cba70 100644
--- a/docs/architecture.md
+++ b/docs/architecture.md
@@ -38,7 +38,7 @@ blowsh-mcp/
 [MCP Client / AI Agent]
       │  JSON-RPC (stdio)
       ▼
-[MCP Server: blowsh-mcp 2.10.2]
+[MCP Server: blowsh-mcp 2.10.3]
    ├─ tools: fetch_web, search_web, crawl_web, extract_links, fetch_web_batch
    ├─ assertSafeUrl()  ──►  SSRF blocklist (private/loopback/link-local)
    ├─ pageCache (TTL)  ──►  repeated calls served without re-render
@@ -56,7 +56,7 @@ blowsh-mcp/

 ### 3.1. MCP Server (`src/server.ts`)

-- Registers five tools (SDK 1.30 `ToolSchema`) — `fetch_web`, `search_web`, `crawl_web`, `extract_links`, `fetch_web_batch` — validates args with zod 4, routes to `src/tools/*`, wraps errors into `isError: true` responses. The reported version comes from `src/version.ts` and is 2.10.2 (matches package.json).
+- Registers five tools (SDK 1.30 `ToolSchema`) — `fetch_web`, `search_web`, `crawl_web`, `extract_links`, `fetch_web_batch` — validates args with zod 4, routes to `src/tools/*`, wraps errors into `isError: true` responses. The reported version comes from `src/version.ts` and is 2.10.3 (matches package.json).
 - Transport: `StdioServerTransport` (line-delimited JSON-RPC).
 - Lifecycle: graceful SIGINT/SIGTERM/exit shutdown → `browshManager.shutdown()`.

@@ -100,7 +100,7 @@ blowsh-mcp/
 ## 6. Deployment & Infrastructure

 - **Provider:** Any server with Docker; runs completely offline-of-host once the image is pulled.
-- **Distribution:** Prebuilt image on GitHub Container Registry — `ghcr.io/mokhtarabadi/blowsh-mcp:latest` (also tagged `2.10.2`, branch, semver, and `sha-<sha>`). Pull with `docker pull ghcr.io/mokhtarabadi/blowsh-mcp:latest`.
+- **Distribution:** Prebuilt image on GitHub Container Registry — `ghcr.io/mokhtarabadi/blowsh-mcp:latest` (also tagged `2.10.3`, branch, semver, and `sha-<sha>`). Pull with `docker pull ghcr.io/mokhtarabadi/blowsh-mcp:latest`.
 - **CI/CD:** GitHub Actions (`.github/workflows/docker-publish.yml`) builds the Dockerfile and pushes to ghcr on `main` pushes and `v*` tags, with a container smoke test (MCP initialize → tools/list) before the run completes.
 - **Form factor:** MCP server over stdio by default (no listening port). Optional singleton modes share one supervised instance: streamable HTTP (`MCP_TRANSPORT=http`, default 127.0.0.1:8107) and legacy SSE (`MCP_TRANSPORT=sse`, default 127.0.0.1:8108). The Browsh HTTP port stays container-private.

diff --git a/package-lock.json b/package-lock.json
index 6bd5735..8be84d5 100644
--- a/package-lock.json
+++ b/package-lock.json
@@ -1,12 +1,12 @@
 {
   "name": "blowsh-mcp",
-  "version": "2.10.2",
+  "version": "2.10.3",
   "lockfileVersion": 3,
   "requires": true,
   "packages": {
     "": {
       "name": "blowsh-mcp",
-      "version": "2.10.2",
+      "version": "2.10.3",
       "license": "MIT",
       "dependencies": {
         "@modelcontextprotocol/sdk": "^1.30.0",
diff --git a/package.json b/package.json
index b931d1e..a159779 100644
--- a/package.json
+++ b/package.json
@@ -1,6 +1,6 @@
 {
   "name": "blowsh-mcp",
-  "version": "2.10.2",
+  "version": "2.10.3",
   "description": "An MCP server exposing Browsh (the JavaScript-capable terminal browser) to AIs and agents over the Model Context Protocol.",
   "author": "Mohammad Reza Mokhtarabadi <mmokhtarabadi@gmail.com>",
   "license": "MIT",
diff --git a/src/DECISIONS.md b/src/DECISIONS.md
index 4f50c7b..b982338 100644
--- a/src/DECISIONS.md
+++ b/src/DECISIONS.md
@@ -204,3 +204,10 @@ Sibling of `src/README.md`. Tool-level records live in `src/tools/DECISIONS.md`.
 - **Rationale:** Hung renders (tinderpressroom 10.7h, vladmihalcea 1.4h) held the single browser mutex and starved the queue; Browsh Go interfacer panicked on idle-kill teardown (nil writer / nil process).
 - **Alternatives considered:** Raising axios timeout only (insufficient — a hung page never returns); removing idle kill (memory growth).
 - **Impact:** No single render can hold the slot beyond the cap; teardown no longer produces SIGSEGV in logs.
+
+## 2026-12-11 — Main-content scoring walks each node once
+
+- **Context:** The singleton accepted TCP on `127.0.0.1:8107` and returned no HTTP bytes. After Browsh logged `release`, `extractMainHtml` called Cheerio `.text().trim()` and `.find("[lang]")` on every `div` / `section` / `p`. On a nested DOM that is quadratic, and it runs on the same thread that accepts `/health` and `/mcp`. A deadline timer cannot fire while that loop owns the thread. 800 nested elements measured about 2.9s inside the published image, which reaches hours near 50k elements.
+- **Decision:** Memoize descendant text length and language sets so each node is measured once. Remember the winning element and serialize it once. If the walk still exceeds two seconds, log and return `<body>` rather than keep the accept queue growing.
+- **Consequences:** The multilingual ranking contract is unchanged for pages that finish inside the budget. A pathological DOM costs one linear walk, and the HTTP server stays able to accept the next request.
+- **Rollback:** Restore the per-element `.text()` / `.find("[lang]")` loop. The nested-DOM time test is the signal that the quadratic walk has returned.
diff --git a/src/README.md b/src/README.md
index c68f051..13a2bd8 100644
--- a/src/README.md
+++ b/src/README.md
@@ -11,7 +11,7 @@ All runtime code for the blowsh-mcp MCP server (TypeScript 7 strict, NodeNext ES
 | `cache.ts` | TTL in-memory render cache |
 | `deadline.ts` | Pause-aware `DeadlineBudget` (work budget + queue-wait pause + backstop) and the bounded cheap-fallback slice |
 | `version.ts` | Single `VERSION` / `USER_AGENT` literal, tied to `package.json` by a drift test |
-| `extract.ts` | Main-content extraction, selector/toc/section/focus/must_contain/stitch, chrome-only detection |
+| `extract.ts` | Main-content extraction, selector/toc/section/focus/must_contain/stitch, chrome-only detection. Density scoring walks each node once and returns `<body>` if the walk exceeds two seconds, so a large DOM cannot stop the HTTP server from accepting. |
 | `errors.ts` | `FetchError` + message formatting (never return error strings as success) |
 | `guard.ts` | Bot-guard detection + per-host verdict cache + fetch logging |
 | `proxyConfig.ts` | Resolve `PROXY_*` env, seed axios proxy env, write Firefox `user.js` into the redirected profile |
diff --git a/src/extract.ts b/src/extract.ts
index abfb37b..1461e0a 100644
--- a/src/extract.ts
+++ b/src/extract.ts
@@ -38,6 +38,151 @@ function stripNoise($: CheerioAPI): void {
   }
 }

+/**
+ * Hard stop for the density walk. The walk is linear, so ordinary pages
+ * finish in milliseconds. If a future edit makes it quadratic again, this
+ * bound returns `<body>` instead of freezing the HTTP accept loop. Deadlines
+ * cannot fire while synchronous scoring owns the main thread.
+ */
+const DENSITY_BUDGET_MS = 2_000;
+
+/** Same bonus the old per-element scorer added when the language matched. */
+const LANG_MATCH_BONUS = 10_000;
+
+/**
+ * Trimmed length of a concatenated string, stored so parent nodes can reuse
+ * their children's counts. `lead` / `trail` are the whitespace `String#trim`
+ * would drop. An all-whitespace span sets both to `raw`.
+ */
+interface TextSpan {
+  raw: number;
+  lead: number;
+  trail: number;
+}
+
+const EMPTY_SPAN: TextSpan = { raw: 0, lead: 0, trail: 0 };
+
+interface DomNode {
+  type?: string;
+  data?: string;
+  attribs?: Record<string, string | undefined>;
+  children?: DomNode[];
+  parent?: DomNode | null;
+}
+
+function domOf(el: Element): DomNode {
+  return el as unknown as DomNode;
+}
+
+function isElementNode(node: DomNode): boolean {
+  return node.type === "tag" || node.type === "script" || node.type === "style";
+}
+
+function spanOfString(value: string): TextSpan {
+  if (value.length === 0) return EMPTY_SPAN;
+  const trimmed = value.trim();
+  if (trimmed.length === 0) return { raw: value.length, lead: value.length, trail: value.length };
+  const lead = value.indexOf(trimmed);
+  const trail = value.length - lead - trimmed.length;
+  return { raw: value.length, lead, trail };
+}
+
+function concatSpan(left: TextSpan, right: TextSpan): TextSpan {
+  if (left.raw === 0) return right;
+  if (right.raw === 0) return left;
+  const leftBlank = left.lead === left.raw;
+  const rightBlank = right.lead === right.raw;
+  return {
+    raw: left.raw + right.raw,
+    lead: leftBlank ? left.raw + right.lead : left.lead,
+    trail: rightBlank ? right.raw + left.trail : right.trail,
+  };
+}
+
+function trimmedLength(span: TextSpan): number {
+  if (span.lead + span.trail >= span.raw) return 0;
+  return span.raw - span.lead - span.trail;
+}
+
+/**
+ * Descendant text of `node`, memoized. Each node is measured once, so a chain
+ * of nested divs costs O(n) instead of one full `.text().trim()` per ancestor.
+ */
+function textSpan(node: DomNode, memo: Map<DomNode, TextSpan>): TextSpan {
+  if (node.type === "text" || node.type === "cdata") return spanOfString(node.data ?? "");
+  const cached = memo.get(node);
+  if (cached) return cached;
+  let acc = EMPTY_SPAN;
+  for (const child of node.children ?? []) {
+    if (child.type === "text" || child.type === "cdata" || isElementNode(child)) {
+      acc = concatSpan(acc, textSpan(child, memo));
+    }
+  }
+  memo.set(node, acc);
+  return acc;
+}
+
+function primaryLang(raw: string | undefined): string {
+  return (raw ?? "").split(/[-_]/)[0]?.toLowerCase() ?? "";
+}
+
+function ownLang(node: DomNode): string {
+  return primaryLang(node.attribs?.lang);
+}
+
+/** Languages declared on descendants, not on the node itself. */
+function descendantLangs(node: DomNode, memo: Map<DomNode, Set<string>>): Set<string> {
+  const cached = memo.get(node);
+  if (cached) return cached;
+  const langs = new Set<string>();
+  for (const child of node.children ?? []) {
+    if (!isElementNode(child)) continue;
+    const own = ownLang(child);
+    if (own) langs.add(own);
+    for (const lang of descendantLangs(child, memo)) langs.add(lang);
+  }
+  memo.set(node, langs);
+  return langs;
+}
+
+/** Nearest explicit `lang`, including the node's own attribute. Empty when none. */
+function closestLang(node: DomNode, memo: Map<DomNode, string>): string {
+  const cached = memo.get(node);
+  if (cached !== undefined) return cached;
+  const own = ownLang(node);
+  if (own) {
+    memo.set(node, own);
+    return own;
+  }
+  const parent = node.parent;
+  if (!parent || parent.type === "root") {
+    memo.set(node, "");
+    return "";
+  }
+  const value = closestLang(parent, memo);
+  memo.set(node, value);
+  return value;
+}
+
+/**
+ * Language bonus matching the previous per-element rules: mixed descendant
+ * langs score 0, one descendant lang stands in for an untagged container, and
+ * an untagged monolingual tree receives the match bonus so length still ranks.
+ */
+function languageBonus(
+  node: DomNode,
+  pageLang: string,
+  descMemo: Map<DomNode, Set<string>>,
+  closeMemo: Map<DomNode, string>
+): number {
+  const desc = descendantLangs(node, descMemo);
+  if (desc.size > 1) return 0;
+  const sole = desc.size === 1 ? ([...desc][0] ?? "") : "";
+  const own = closestLang(node, closeMemo) || sole;
+  if (!own) return LANG_MATCH_BONUS;
+  return own === pageLang ? LANG_MATCH_BONUS : 0;
+}
+
 /**
  * Readability-style main-content extraction: prefers <main>, falls back to
  * <article>, then the largest text-density block, finally <body>.
@@ -46,29 +191,18 @@ function stripNoise($: CheerioAPI): void {
  * (or inherit it) score a bonus, so a multi-lang page yields the page-language
  * paragraph instead of whichever paragraph is longest. Monolingual pages are
  * unaffected (uniform bonus preserves length ranking, first wins ties).
+ *
+ * The density scan used to call Cheerio `.text().trim()` and `.find("[lang]")`
+ * on every `div` / `section` / `p`. On a nested DOM that is quadratic, and it
+ * runs on the HTTP thread after Browsh has already released the render slot,
+ * so a large page stopped `/health` and `/mcp` from being accepted. Scoring
+ * now walks each node once. The winning element is serialized once, at the end.
  */
 export function extractMainHtml(html: string): string {
   const $ = load(html);
   stripNoise($);

-  const pageLang = (($("html").attr("lang") || "en").split(/[-_]/)[0] ?? "en").toLowerCase();
-  const langOf = (lang: string | undefined): string => (lang ?? "").split(/[-_]/)[0]?.toLowerCase() ?? "";
-  const langBonus = (el: Element): number => {
-    // Mixed-language container check first: descendants carrying different
-    // explicit langs mean no single language wins — even when the container
-    // itself is untagged (no ancestor `lang` to inherit).
-    let langs = new Set<string>();
-    $(el).find("[lang]").each((_, desc) => {
-      const sub = langOf($(desc).attr("lang"));
-      if (sub) langs.add(sub);
-    });
-    if (langs.size > 1) return 0;
-    // Single descendant language stands in for an untagged container's own.
-    const sole = langs.size === 1 ? [...langs][0] ?? "" : "";
-    const own = langOf($(el).closest("[lang]").attr("lang")) || sole;
-    if (!own) return 10_000;
-    return own === pageLang ? 10_000 : 0;
-  };
+  const pageLang = primaryLang($("html").attr("lang") || "en");

   const candidates: string[] = ["main", "article", '[role="main"]', '[id="content"]', '[id="main"]', '[class*="content"]'];
   for (const sel of candidates) {
@@ -79,24 +213,33 @@ export function extractMainHtml(html: string): string {
     }
   }

-  let best = "";
+  const textMemo = new Map<DomNode, TextSpan>();
+  const descMemo = new Map<DomNode, Set<string>>();
+  const closeMemo = new Map<DomNode, string>();
+  const started = Date.now();
   let bestScore = 0;
   let bestLen = 0;
   let bestMatched = false;
-  $("div, section, p").each((_, el) => {
-    const textLen = $(el).text().trim().length;
-    const bonus = langBonus(el);
+  let bestEl: Element | null = null;
+  for (const el of $("div, section, p").toArray()) {
+    if (Date.now() - started > DENSITY_BUDGET_MS) {
+      console.error(`[extract] density scan exceeded ${DENSITY_BUDGET_MS}ms; falling back to body`);
+      return $("body").html() ?? "";
+    }
+    const node = domOf(el);
+    const textLen = trimmedLength(textSpan(node, textMemo));
+    const bonus = languageBonus(node, pageLang, descMemo, closeMemo);
     const score = textLen + bonus;
     if (score > bestScore) {
       bestScore = score;
       bestLen = textLen;
       bestMatched = bonus > 0;
-      best = $(el).html() ?? "";
+      bestEl = el;
     }
-  });
+  }
   // Raw-length gate preserves old behavior; a language-matched block is a
   // confident pick at the lower candidate threshold instead of body fallback.
-  if (bestLen > 100 || (bestMatched && bestLen > 50)) return best;
+  if (bestEl && (bestLen > 100 || (bestMatched && bestLen > 50))) return $(bestEl).html() ?? "";

   return $("body").html() ?? "";
 }
diff --git a/src/version.ts b/src/version.ts
index 7506440..cacbd5f 100644
--- a/src/version.ts
+++ b/src/version.ts
@@ -10,7 +10,7 @@
  * asserts it equals `package.json`. If that test ever fails, bump this file,
  * not the test.
  */
-export const VERSION = "2.10.2";
+export const VERSION = "2.10.3";

 /**
  * Outbound User-Agent for every direct-axios request (cheap search fallback,
diff --git a/tests/event-loop-density-tests.ts b/tests/event-loop-density-tests.ts
new file mode 100644
index 0000000..b574895
--- /dev/null
+++ b/tests/event-loop-density-tests.ts
@@ -0,0 +1,47 @@
+/**
+ * The density scan in extractMainHtml used to call .text().trim() and
+ * .find("[lang]") on every div. On a nested DOM that is quadratic and it
+ * runs on the HTTP thread, so a large page stopped the server from accepting
+ * /health and /mcp. This pins both the ranking result and a time bound.
+ *
+ * Run with: npx tsx tests/event-loop-density-tests.ts
+ */
+import { extractMainHtml } from "../src/extract.js";
+
+let passed = 0;
+function check(name: string, cond: boolean, detail = ""): void {
+  if (cond) {
+    passed++;
+    console.log(`ok - ${name}`);
+  } else {
+    console.error(`fail - ${name} ${detail}`);
+    process.exitCode = 1;
+  }
+}
+
+const NESTED = 2000;
+let html = `<html lang="en"><body>`;
+for (let i = 0; i < NESTED; i++) html += `<div class="shell">`;
+html += `<p lang="en">English documentation examples paragraph with enough words to win the language bonus over a longer neighbour.</p>`;
+html += `<p lang="ru">Данный домен предназначен для использования в примерах документации без необходимости разрешения от авторов.</p>`;
+for (let i = 0; i < NESTED; i++) html += `</div>`;
+html += `</body></html>`;
+
+const started = Date.now();
+const main = extractMainHtml(html);
+const elapsed = Date.now() - started;
+
+check("nested scan finishes inside one second", elapsed < 1000, `${elapsed}ms`);
+check("nested scan still prefers the english paragraph", main.includes("documentation examples"));
+check("nested scan does not return the mixed wrapper", !main.includes("Данный домен"));
+
+const monoParts = [`<html><body>`];
+monoParts.push(`<p>Short note.</p>`);
+monoParts.push(`<p>This is the longest paragraph on this monolingual page by a clear margin, so length ranking must pick it.</p>`);
+monoParts.push(`<p>Medium paragraph with some more words here.</p>`);
+monoParts.push(`</body></html>`);
+const mono = extractMainHtml(monoParts.join(""));
+check("monolingual ranking still picks the longest paragraph", mono.includes("longest paragraph"));
+
+console.log(`\n${passed} checks passed in ${elapsed}ms for ${NESTED} nested elements`);
+if (process.exitCode) process.exit(process.exitCode);
```
<!-- END_GIT_DIFF -->
