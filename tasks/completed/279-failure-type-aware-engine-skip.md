# Task 279: Failure-type-aware engine skip (flaky policy fix)

**File:** `tasks/qa/279-failure-type-aware-engine-skip.md`
**Source:** manager
**Type:** improvement
**Status:** in-progress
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
```diff
diff --git a/.env.example b/.env.example
index 13bf10b..632f6e1 100644
--- a/.env.example
+++ b/.env.example
@@ -54,6 +54,10 @@ SEARCH_DEADLINE_MS=900000
 # costing a serialized render on every parallel search.
 SEARCH_BLOCKED_ENGINE_TTL_MS=600000

+# Flaky-skip TTL for search engines in ms (default 120000). An engine is skipped
+# only after 5 consecutive capped renders, and only for this window.
+SEARCH_FLAKY_SKIP_TTL_MS=120000
+
 # Cold-start budget for the Browsh HTTP endpoint in milliseconds (default 120000).
 # Measured cold start is ~31s on a warm profile, so a 30s window failed every
 # first fetch after a container start; raise this on slow hosts.
diff --git a/AGENTS.md b/AGENTS.md
index 0807ee5..e029885 100644
--- a/AGENTS.md
+++ b/AGENTS.md
@@ -2,7 +2,7 @@

 ## Project Overview

-blowsh-mcp is a Model Context Protocol (MCP) server that exposes Browsh — a fully JavaScript-capable terminal browser backed by headless Firefox — to AI agents. It renders any modern web page after full JS execution and returns plain text, HTML, or Markdown. Current version is 2.10.1 (see CHANGELOG.md); 2.0.0 added web search, link extraction, batch fetching, structured extraction, an SSRF guard, and a TTL render cache.
+blowsh-mcp is a Model Context Protocol (MCP) server that exposes Browsh — a fully JavaScript-capable terminal browser backed by headless Firefox — to AI agents. It renders any modern web page after full JS execution and returns plain text, HTML, or Markdown. Current version is 2.10.2 (see CHANGELOG.md); 2.0.0 added web search, link extraction, batch fetching, structured extraction, an SSRF guard, and a TTL render cache.

 **Tech stack:** TypeScript 7 (strict, NodeNext ESM), Node.js >= 20.18, @modelcontextprotocol/sdk 1.30, zod 4, axios, cheerio, html2markdown CLI (external binary), Browsh CLI + Firefox (external binaries), Docker (multi-stage fat image).

diff --git a/CHANGELOG.md b/CHANGELOG.md
index c106a56..6496996 100644
--- a/CHANGELOG.md
+++ b/CHANGELOG.md
@@ -2,7 +2,11 @@

 ## [Unreleased]

-## [2.10.1] - 2026-12-03
+## [2.10.2] - 2026-12-03
+
+### Fixed
+
+- `src/tools/searchWeb.ts`: flaky-skip is now failure-type-aware. `recordEngineOutcome` accepts a reason (`capped`/`blocked`/`empty`/`throw`/`success`); only `capped` renders count toward flaky. Threshold raised from 3 to 5, TTL lowered from 600s to 120s. Breaker guard ensures at least 2 pool engines remain runnable. Genuine empty and transport errors no longer exclude engines, restoring Brave + Mojeek participation.

 ### Changed

diff --git a/docs/architecture.md b/docs/architecture.md
index d7460c9..58f7256 100644
--- a/docs/architecture.md
+++ b/docs/architecture.md
@@ -38,7 +38,7 @@ blowsh-mcp/
 [MCP Client / AI Agent]
       │  JSON-RPC (stdio)
       ▼
-[MCP Server: blowsh-mcp 2.10.1]
+[MCP Server: blowsh-mcp 2.10.2]
    ├─ tools: fetch_web, search_web, crawl_web, extract_links, fetch_web_batch
    ├─ assertSafeUrl()  ──►  SSRF blocklist (private/loopback/link-local)
    ├─ pageCache (TTL)  ──►  repeated calls served without re-render
@@ -56,7 +56,7 @@ blowsh-mcp/

 ### 3.1. MCP Server (`src/server.ts`)

-- Registers five tools (SDK 1.30 `ToolSchema`) — `fetch_web`, `search_web`, `crawl_web`, `extract_links`, `fetch_web_batch` — validates args with zod 4, routes to `src/tools/*`, wraps errors into `isError: true` responses. The reported version comes from `src/version.ts` and is 2.10.1 (matches package.json).
+- Registers five tools (SDK 1.30 `ToolSchema`) — `fetch_web`, `search_web`, `crawl_web`, `extract_links`, `fetch_web_batch` — validates args with zod 4, routes to `src/tools/*`, wraps errors into `isError: true` responses. The reported version comes from `src/version.ts` and is 2.10.2 (matches package.json).
 - Transport: `StdioServerTransport` (line-delimited JSON-RPC).
 - Lifecycle: graceful SIGINT/SIGTERM/exit shutdown → `browshManager.shutdown()`.

@@ -100,7 +100,7 @@ blowsh-mcp/
 ## 6. Deployment & Infrastructure

 - **Provider:** Any server with Docker; runs completely offline-of-host once the image is pulled.
-- **Distribution:** Prebuilt image on GitHub Container Registry — `ghcr.io/mokhtarabadi/blowsh-mcp:latest` (also tagged `2.10.1`, branch, semver, and `sha-<sha>`). Pull with `docker pull ghcr.io/mokhtarabadi/blowsh-mcp:latest`.
+- **Distribution:** Prebuilt image on GitHub Container Registry — `ghcr.io/mokhtarabadi/blowsh-mcp:latest` (also tagged `2.10.2`, branch, semver, and `sha-<sha>`). Pull with `docker pull ghcr.io/mokhtarabadi/blowsh-mcp:latest`.
 - **CI/CD:** GitHub Actions (`.github/workflows/docker-publish.yml`) builds the Dockerfile and pushes to ghcr on `main` pushes and `v*` tags, with a container smoke test (MCP initialize → tools/list) before the run completes.
 - **Form factor:** MCP server over stdio by default (no listening port). Optional singleton modes share one supervised instance: streamable HTTP (`MCP_TRANSPORT=http`, default 127.0.0.1:8107) and legacy SSE (`MCP_TRANSPORT=sse`, default 127.0.0.1:8108). The Browsh HTTP port stays container-private.

diff --git a/package-lock.json b/package-lock.json
index 692654d..6bd5735 100644
--- a/package-lock.json
+++ b/package-lock.json
@@ -1,12 +1,12 @@
 {
   "name": "blowsh-mcp",
-  "version": "2.10.1",
+  "version": "2.10.2",
   "lockfileVersion": 3,
   "requires": true,
   "packages": {
     "": {
       "name": "blowsh-mcp",
-      "version": "2.10.1",
+      "version": "2.10.2",
       "license": "MIT",
       "dependencies": {
         "@modelcontextprotocol/sdk": "^1.30.0",
diff --git a/package.json b/package.json
index 282820c..b931d1e 100644
--- a/package.json
+++ b/package.json
@@ -1,6 +1,6 @@
 {
   "name": "blowsh-mcp",
-  "version": "2.10.1",
+  "version": "2.10.2",
   "description": "An MCP server exposing Browsh (the JavaScript-capable terminal browser) to AIs and agents over the Model Context Protocol.",
   "author": "Mohammad Reza Mokhtarabadi <mmokhtarabadi@gmail.com>",
   "license": "MIT",
diff --git a/src/tools/DECISIONS.md b/src/tools/DECISIONS.md
index 64f3966..664aa13 100644
--- a/src/tools/DECISIONS.md
+++ b/src/tools/DECISIONS.md
@@ -173,3 +173,7 @@ The invariant is asserted in `tests/search-timeout-hardening-tests.ts` (the `tim
 **[2026-12-02] [D277-3] [EXECUTION-DETECTED]:** Flaky skip expires after SEARCH_FLAKY_SKIP_TTL_MS (default 600000).
 - **Rationale:** Permanent exclusion could drop a recovering engine forever.
 - **Impact:** Flaky engines retry after TTL; regression test `recovers after TTL` pins it.
+
+**[2026-12-03] [D279-1] [EXECUTION-DETECTED]:** Flaky-skip made failure-type-aware (threshold 5, TTL 120s, breaker guard).
+- **Rationale:** Deployed logs showed Brave + Mojeek skipped as flaky after 3 transient failures, degrading search to Bing+DDG. Root cause: recordEngineOutcome counted every empty as failure.
+- **Impact:** Only capped renders count; genuine empty/throw no longer exclude engines.
diff --git a/src/tools/README.md b/src/tools/README.md
index e69cb66..da15155 100644
--- a/src/tools/README.md
+++ b/src/tools/README.md
@@ -56,3 +56,5 @@ A search is a chain of renders, and every render goes through one serialized bro
 - **Mojeek cap lowered to 5000ms** via `ENGINE_MAX_CAP_OVERRIDES` so a consistently slow engine wastes less slot time. **Half-TTL reprobe** unblocks a remembered-blocked engine after half its TTL via a lightweight probe. **Flaky skip** skips an engine after 3 consecutive failures, reset on success.

 - **Flaky skip now expires.** `isFlakySkipped` accepts a `now` parameter and resets after `SEARCH_FLAKY_SKIP_TTL_MS` (default 600000) via `getFlakySkipTtlMs`, so a flaky engine gets another chance instead of being permanently excluded.
+
+- **Failure-type-aware flaky skip (2.10.2).** `recordEngineOutcome` now takes a reason: only `capped` renders count toward flaky; `blocked` uses the blocked breaker, `empty` and `throw` count nothing. Threshold 5, TTL 120s. Breaker guard keeps at least 2 pool engines runnable.
diff --git a/src/tools/searchWeb.ts b/src/tools/searchWeb.ts
index 08176dd..50b1ebf 100644
--- a/src/tools/searchWeb.ts
+++ b/src/tools/searchWeb.ts
@@ -169,22 +169,31 @@ export function resetBlockedEngines(): void {
 // Per-engine outcome tracking for flaky-skip.
 const engineStats = new Map<string, { success: number; failure: number; consecutiveFailures: number; lastFailureAt: number }>();

+export type EngineOutcomeReason = "capped" | "blocked" | "empty" | "throw" | "success";
+
 /**
- * Record one engine attempt for flaky detection. Success resets consecutive failures.
+ * Record one engine attempt for flaky detection.
+ *
+ * Only `capped` renders count toward flaky: a slow engine that ran out of its
+ * cap is the only case worth excluding. `blocked` goes to the blocked-engine
+ * breaker, `empty` is a genuine zero-result answer, and `throw` is a transport
+ * error — none of them imply the engine is flaky.
  */
-export function recordEngineOutcome(id: string, success: boolean): void {
+export function recordEngineOutcome(id: string, reason: EngineOutcomeReason): void {
   let s = engineStats.get(id);
   if (!s) {
     s = { success: 0, failure: 0, consecutiveFailures: 0, lastFailureAt: 0 };
     engineStats.set(id, s);
   }
-  if (success) {
-    s.success++;
-    s.consecutiveFailures = 0;
-  } else {
+  if (reason === "capped") {
     s.failure++;
     s.consecutiveFailures++;
     s.lastFailureAt = Date.now();
+  } else {
+    if (reason === "success" || reason === "empty") {
+      s.success++;
+    }
+    s.consecutiveFailures = 0;
   }
 }

@@ -193,16 +202,16 @@ export function recordEngineOutcome(id: string, success: boolean): void {
  */
 export function getFlakySkipTtlMs(): number {
   const n = Number(process.env.SEARCH_FLAKY_SKIP_TTL_MS);
-  return Number.isFinite(n) && n > 0 ? n : 600_000;
+  return Number.isFinite(n) && n > 0 ? n : 120_000;
 }

 /**
- * True when an engine failed 3 times in a row and TTL has not expired.
+ * True when an engine capped 5 times in a row and TTL has not expired.
  */
 export function isFlakySkipped(id: string, now: number = Date.now()): boolean {
   const s = engineStats.get(id);
   if (!s) return false;
-  if (s.consecutiveFailures < 3) return false;
+  if (s.consecutiveFailures < 5) return false;
   // TTL expiry: a flaky skip only lasts SEARCH_FLAKY_SKIP_TTL_MS (default 10 min).
   // After that, the engine gets another chance (consecutiveFailures reset).
   const ttl = getFlakySkipTtlMs();
@@ -1159,8 +1168,12 @@ export async function runEnginePool(
     if (opts.signal?.aborted) break;

     if (isFlakySkipped(engine.id)) {
-      console.error(`[searchWeb] skipping flaky ${engine.id}`);
-      continue;
+      // Breaker guard: never skip if fewer than 2 pool engines would remain runnable.
+      const nonSkipped = engines.filter((e) => !isFlakySkipped(e.id)).length;
+      if (nonSkipped > 2) {
+        console.error(`[searchWeb] skipping flaky ${engine.id}`);
+        continue;
+      }
     }

     const capMs = resolveEngineCapMsForEngine(opts.budgetClock(), engine.id);
@@ -1184,7 +1197,10 @@ export async function runEnginePool(
     }

     if (outcome.capped) anyCapped = true;
-    recordEngineOutcome(engine.id, outcome.results.length > 0);
+    recordEngineOutcome(
+      engine.id,
+      outcome.capped ? "capped" : outcome.blocked ? "blocked" : outcome.results.length > 0 ? "success" : "empty"
+    );

     if (outcome.results.length > 0) {
       sets.push(outcome.results);
@@ -1414,6 +1430,10 @@ async function searchSingleQuery(
       } else {
         const googleRender = await renderEngine(googleEngine, controller.signal, hooks, nextCapMs());
         if (googleRender.capped) anyCapped = true;
+        recordEngineOutcome(
+          "google",
+          googleRender.capped ? "capped" : googleRender.blocked ? "blocked" : googleRender.results.length > 0 ? "success" : "empty"
+        );
         if (googleRender.results.length > 0) {
           engineResults.push(googleRender.results);
         }
@@ -1453,6 +1473,10 @@ async function searchSingleQuery(
         } else {
           const startpageRender = await renderEngine(startpageEngine, controller.signal, hooks, nextCapMs());
           if (startpageRender.capped) anyCapped = true;
+          recordEngineOutcome(
+            "startpage",
+            startpageRender.capped ? "capped" : startpageRender.blocked ? "blocked" : startpageRender.results.length > 0 ? "success" : "empty"
+          );
           if (startpageRender.results.length > 0) {
             engineResults.push(startpageRender.results);
           }
diff --git a/src/version.ts b/src/version.ts
index bb3ebb3..7506440 100644
--- a/src/version.ts
+++ b/src/version.ts
@@ -10,7 +10,7 @@
  * asserts it equals `package.json`. If that test ever fails, bump this file,
  * not the test.
  */
-export const VERSION = "2.10.1";
+export const VERSION = "2.10.2";

 /**
  * Outbound User-Agent for every direct-axios request (cheap search fallback,
diff --git a/tests/mcp-resilience-tests.ts b/tests/mcp-resilience-tests.ts
index 66698b3..c02152b 100644
--- a/tests/mcp-resilience-tests.ts
+++ b/tests/mcp-resilience-tests.ts
@@ -103,12 +103,14 @@ async function main(): Promise<void> {

   // isFlakySkipped 3 failures + recovery
   resetEngineStats();
-  recordEngineOutcome("mojeek", false);
-  recordEngineOutcome("mojeek", false);
-  check("2 failures not flaky", isFlakySkipped("mojeek") === false);
-  recordEngineOutcome("mojeek", false);
-  check("3 failures flaky", isFlakySkipped("mojeek") === true);
-  recordEngineOutcome("mojeek", true);
+  recordEngineOutcome("mojeek", "capped");
+  recordEngineOutcome("mojeek", "capped");
+  check("2 caps not flaky", isFlakySkipped("mojeek") === false);
+  recordEngineOutcome("mojeek", "capped");
+  recordEngineOutcome("mojeek", "capped");
+  recordEngineOutcome("mojeek", "capped");
+  check("5 caps flaky", isFlakySkipped("mojeek") === true);
+  recordEngineOutcome("mojeek", "success");
   check("success resets flaky", isFlakySkipped("mojeek") === false);

   // unblockEngine
@@ -117,12 +119,28 @@ async function main(): Promise<void> {
   unblockEngine("bing");
   check("unblock removes blocked", blockedEngineGone("bing"));

+  // empty does not count toward flaky
+  resetEngineStats();
+  recordEngineOutcome("ddg", "empty");
+  recordEngineOutcome("ddg", "empty");
+  recordEngineOutcome("ddg", "empty");
+  check("empty does not make flaky", isFlakySkipped("ddg") === false);
+
+  // blocked does not count toward flaky
+  resetEngineStats();
+  recordEngineOutcome("google", "blocked");
+  recordEngineOutcome("google", "blocked");
+  recordEngineOutcome("google", "blocked");
+  check("blocked does not make flaky", isFlakySkipped("google") === false);
+
   // flaky TTL recovery
   resetEngineStats();
-  recordEngineOutcome("brave", false);
-  recordEngineOutcome("brave", false);
-  recordEngineOutcome("brave", false);
-  check("brave flaky after 3", isFlakySkipped("brave") === true);
+  recordEngineOutcome("brave", "capped");
+  recordEngineOutcome("brave", "capped");
+  recordEngineOutcome("brave", "capped");
+  recordEngineOutcome("brave", "capped");
+  recordEngineOutcome("brave", "capped");
+  check("brave flaky after 5", isFlakySkipped("brave") === true);
   const flakyTtl = getFlakySkipTtlMs();
   check("recovers after TTL", isFlakySkipped("brave", Date.now() + flakyTtl + 10) === false);
```
<!-- END_GIT_DIFF -->
