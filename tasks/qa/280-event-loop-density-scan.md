# Task 280: Stop the density scan from wedging the HTTP server

**File:** `tasks/qa/280-event-loop-density-scan.md`
**Source:** manager
**Type:** bug
**Status:** in-progress
**Finished:** 2026-12-11T20:16:11Z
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
**Factual Git Diff:** Stored in Commit Hash: `e25f2db952652a0a0f3cd3fbc7990911caa64e0a`
<!-- END_GIT_DIFF -->
