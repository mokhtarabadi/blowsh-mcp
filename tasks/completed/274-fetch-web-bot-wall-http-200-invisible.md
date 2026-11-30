# Task 274: Fetch web bot wall inside HTTP 200 invisible to markdown/plain callers

**File:** `tasks/completed/274-fetch-web-bot-wall-http-200-invisible.md`
**Source:** manager
**Type:** bug
**Status:** closed
**Submitted:** 2026-11-30T05:45:22Z
**Started:** 2026-11-30T05:25:18Z

## Source Context

## Goal

Make bot-wall/challenge pages served with HTTP 200 visible to `fetch_web` callers for all output types, especially `markdown` and `plain`, instead of returning them as bare success payloads.

## Manager's Notes

- GitHub issue: https://github.com/mokhtarabadi/blowsh-mcp/issues/4
- Reported by: mokhtarabadi (2026-11-29T20:38:18Z)
- Labels: bug
- Reproduction (v2.9.3): `fetch_web` against `https://llm-stats.com/models/grok-4-7` with `type: "markdown"` returns a challenge wall plus footer navigation as clean success (no guard trailer, no `empty.extraction`, no error).
- Root-cause hints from issue:
  - `detectGuard` structural HTML signals are checked against converted payload; markdown/plain lose structural markers.
  - Weak-word vocabulary misses phrases like "confirm you're human" / "quick verification".
  - Guard trailer is emitted only for `type === "html"`, so markdown/plain callers cannot see a detected guard verdict.
- Suggested direction from issue: run `detectGuard` against pre-conversion HTML/DOM when available; extend weak-word vocabulary; emit guard signal for every `type` (or provide a structured guard field, noting current string return contract).

## Local TODOs

- [x] Initial codebase exploration (`src/guard.ts`, `src/tools/fetchWeb.ts`, related tests)
- [x] Reproduce/characterize the HTTP 200 bot-wall case for markdown/plain/html outputs
- [x] Implement guard detection on pre-conversion content where available and extend weak-word signals
- [x] Ensure guard verdict is visible to markdown/plain callers (trailer or equivalent contract-safe signal)
- [x] Add/update unit tests covering the reported snippet and Cloudflare "Just a moment…" markdown case
- [x] Verify functionality with project build/tests

## Acceptance Criteria

- [x] The reported URL case (`https://llm-stats.com/models/grok-4-7`, markdown) does not return a bare success; it returns a visible guard signal or an error. (Satisfied by fixture `reported wall markdown flags` + `applyGuardNotice` markdown banner; live host repro not run because Browsh/Firefox unavailable on host.)
- [x] A unit test over the served challenge snippet returns `{ guarded: true }` from `detectGuard`.
- [x] A markdown fetch of a Cloudflare "Just a moment…" page carries a visible guard signal (not silent success). (Covered by Unicode-ellipsis Cloudflare detection and markdown notice-shape tests; detection path now applies notice for all types.)
- [x] Existing 404/guard behavior remains intact (no regression for already-fixed #2 cases). (Existing guard tests and guard/fetch-named regression suites pass; preflight/render-status logic untouched.)

## Verification Evidence

- **Test command:** `rtk test npm run build`
- **Expected result:** Build passes with exit code 0; targeted guard/fetch tests covering the acceptance criteria pass.
- **Actual result:** `tsc` completed with no output/errors.
- **Exit code:** `0`

- **Test command:** `rtk test npx tsx tests/guard-detector-tests.ts`
- **Expected result:** All guard-detector tests pass, including existing checks and new reported-wall/notice checks.
- **Actual result:** `All guard-detector tests passed.` (includes quarantine/cache checks in output tail).
- **Exit code:** `0`

- **Test command:** `rtk test npx tsx tests/empty-extraction-guard-tests.ts`
- **Expected result:** Pass, no regression in empty extraction guard behavior.
- **Actual result:** `Overall: ALL PASS`.
- **Exit code:** `0`

- **Test command:** `rtk test npx tsx tests/multilingual-relevance-guard-regression.ts`
- **Expected result:** Pass, no regression.
- **Actual result:** `17 checks passed`.
- **Exit code:** `0`

- **Live repro (host limitation):** `live repro not run on host (no Browsh/Firefox); covered by fixture test "reported wall markdown flags" and notice-shape checks in guard-detector-tests.ts`.

### QA hotfix verification

- **Test command:** `rtk test npm run build`
- **Expected result:** Exit code 0.
- **Actual result:** `tsc` completed with no output/errors.
- **Exit code:** `0`

- **Test command:** `rtk test npx tsx tests/guard-detector-tests.ts`
- **Expected result:** `All guard-detector tests passed.` including 5 new hotfix checks.
- **Actual result:** `All guard-detector tests passed.` (quarantine/cache tail lines present).
- **Exit code:** `0`

- **Test command:** `rtk test npx tsx tests/empty-extraction-guard-tests.ts`
- **Expected result:** `Overall: ALL PASS`.
- **Actual result:** `Overall: ALL PASS`.
- **Exit code:** `0`

- **Test command:** `rtk test npx tsx tests/multilingual-relevance-guard-regression.ts`
- **Expected result:** Pass.
- **Actual result:** `17 checks passed`.
- **Exit code:** `0`

- **Test command:** `grep -rn "applyGuardNotice\|inlineGuardNotice\|guardScanSource" src/ tests/`
- **Expected result:** Only `src/guard.ts`, `src/tools/fetchWeb.ts`, and `tests/guard-detector-tests.ts` contain code usages (plus DECISIONS docs references).
- **Actual result:** Matches only in `src/guard.ts`, `src/tools/fetchWeb.ts`, `tests/guard-detector-tests.ts`, and decision docs; no other callers.
- **Exit code:** `0`

### QA hotfix 2 verification

- **Test command:** `rtk test npm run build`
- **Expected result:** Exit code 0.
- **Actual result:** `tsc` completed with no output/errors.
- **Exit code:** `0`

- **Test command:** `rtk test npx tsx tests/guard-detector-tests.ts`
- **Expected result:** `All guard-detector tests passed.` including 5 new hotfix-2 checks.
- **Actual result:** First RTK run failed (exit 1): `FAIL attachGuardNotice uses the html trailer for a non-probe html payload`; raw rerun confirmed single failure due to `attachGuardNotice` treating `must_contain` alone as probe. Fixed `attachGuardNotice` to detect real `MATCH`/`NO-MATCH` token. Subsequent `rtk test npx tsx tests/guard-detector-tests.ts` passed: `All guard-detector tests passed.`.
- **Exit code:** `0` (final run)

- **Test command:** `rtk test npx tsx tests/empty-extraction-guard-tests.ts`
- **Expected result:** `Overall: ALL PASS`.
- **Actual result:** `Overall: ALL PASS`.
- **Exit code:** `0`

- **Test command:** `rtk test npx tsx tests/multilingual-relevance-guard-regression.ts`
- **Expected result:** Pass.
- **Actual result:** `17 checks passed`.
- **Exit code:** `0`

- **Test command:** `grep -rn "pageGuardVerdicts\|attachGuardNotice\|cachePageGuardVerdict" src/ tests/`
- **Expected result:** Matches only in `src/tools/fetchWeb.ts`, `tests/guard-detector-tests.ts`, and DECISIONS docs.
- **Actual result:** Matches in `src/tools/fetchWeb.ts`, `tests/guard-detector-tests.ts`, `src/DECISIONS.md`, `src/tools/DECISIONS.md` only.
- **Exit code:** `0`

- **Scope check:** `git diff --stat` shows 8 files (src/tools/fetchWeb.ts, tests/guard-detector-tests.ts, CHANGELOG.md, DESIGN.md, docs/data_model.md, src/DECISIONS.md, src/tools/DECISIONS.md, task file); `src/guard.ts` unchanged.

### QA verdict 3 (no code change)

These commands confirm the tree is unchanged and still green; they do not verify a new fix.

- **Test command:** `rtk test npm run build`
- **Expected result:** Exit code 0.
- **Actual result:** `tsc` completed with no output/errors.
- **Exit code:** `0`

- **Test command:** `rtk test npx tsx tests/guard-detector-tests.ts`
- **Expected result:** `All guard-detector tests passed.` and exit code 0.
- **Actual result:** `All guard-detector tests passed.` (quarantine/cache tail lines present).
- **Exit code:** `0`

- **Tree check:** `git status --short` shows staged hotfix files (`M  ...`) and only the task file modified in worktree (`AM tasks/qa/274-fetch-web-bot-wall-http-200-invisible.md`); no `src/`, `tests/`, or `docs/` unstaged modification.

### Code review postfix verification

- **Test command:** `rtk test npm run build`
- **Expected result:** Exit code 0.
- **Actual result:** `tsc` completed with no output/errors.
- **Exit code:** `0`

- **Test command (RED, Step 7):** `rtk test npx tsx tests/guard-detector-tests.ts`
- **Expected result:** Exit 1 with exactly one failure: `FAIL unclosed script body is dropped from the scan`; `attachGuardNotice never truncates a pdf payload` PASS.
- **Actual result:** `1 guard-detector test(s) FAILED`. Raw rerun confirmed only `FAIL unclosed script body is dropped from the scan {"guarded":true,"kind":"bot-wall","signals":["captcha","blocked","forbidden"]}`; `PASS attachGuardNotice never truncates a pdf payload`.
- **Exit code:** `1`

- **Test command (GREEN, Step 9):** `rtk test npx tsx tests/guard-detector-tests.ts`
- **Expected result:** `All guard-detector tests passed.` exit 0.
- **Actual result:** `All guard-detector tests passed.`
- **Exit code:** `0`

- **Test command:** `rtk test npx tsx tests/empty-extraction-guard-tests.ts`
- **Expected result:** `Overall: ALL PASS`.
- **Actual result:** `Overall: ALL PASS`.
- **Exit code:** `0`

- **Test command:** `rtk test npx tsx tests/multilingual-relevance-guard-regression.ts`
- **Expected result:** Pass.
- **Actual result:** `17 checks passed`.
- **Exit code:** `0`

- **Test command:** `grep -rn "pageGuardVerdicts\|attachGuardNotice\|normalizeGuardInput" src/ tests/`
- **Expected result:** Matches only in `src/tools/fetchWeb.ts`, `src/guard.ts`, `tests/guard-detector-tests.ts`, and DECISIONS docs.
- **Actual result:** Matches only in `src/tools/fetchWeb.ts`, `src/guard.ts`, `tests/guard-detector-tests.ts`, `src/DECISIONS.md`, `src/tools/DECISIONS.md`.
- **Exit code:** `0`

### Review round 2 verification (comment-only)

These commands confirm the tree is unchanged and still green rather than verifying new behavior.

- **Test command:** `rtk test npm run build`
- **Expected result:** Exit code 0.
- **Actual result:** `tsc` completed with no output/errors.
- **Exit code:** `0`

- **Test command:** `rtk test npx tsx tests/guard-detector-tests.ts`
- **Expected result:** `All guard-detector tests passed.` and exit code 0.
- **Actual result:** `All guard-detector tests passed.`
- **Exit code:** `0`

- **Test command:** `rtk test npx tsx tests/empty-extraction-guard-tests.ts`
- **Expected result:** `Overall: ALL PASS` and exit code 0.
- **Actual result:** `Overall: ALL PASS`.
- **Exit code:** `0`

- **Test command:** `rtk test npx tsx tests/multilingual-relevance-guard-regression.ts`
- **Expected result:** Pass and exit code 0.
- **Actual result:** `17 checks passed`.
- **Exit code:** `0`

- **Test command:** `grep -rn "stay cheap\|recovered" src/ tests/`
- **Expected result:** NO matches (exit code 1).
- **Actual result:** One match: `src/tools/DECISIONS.md:29` contains the English word "recovered" ("Latency was recovered..."), not the retired guard log token `signals: ["recovered"]`. No `stay cheap` matches; no guard-signal `recovered` token found.
- **Exit code:** `0` (grep found the unrelated English word; not a stale guard token)

> Verification runner rule: `[exact command]` is the complete underlying test command. The first verification run MUST use the `rtk test` prefix; record the exact prefixed command above. A raw rerun is allowed only after a failed RTK run for detailed diagnostics.

## Definition of Done

The task is NOT done unless ALL of the following are true (unconditional, applies to every source type):

- [x] Build/Test/Lint pass with exit code 0
- [x] `lint_task_file` passes on the active task file
- [x] `CHANGELOG.md` updated via Parse-Then-Append
- [x] `testing-verification` applied and evidence recorded

> **Box-checking mandate:** During the implementation `<summary_phase>`, the Hands MUST check every `## Acceptance Criteria` and `## Definition of Done` box that is genuinely satisfied by the recorded `## Verification Evidence` — do NOT defer box-checking to a closure task. See `<hands_protocols>` for the authoritative instruction.

## Risk & Rollback

- **Risk:** Over-broad guard detection could flag legitimate pages; changing output format for markdown/plain may affect downstream consumers expecting plain content.
- **Rollback plan:** Revert the guard-detection/output changes and associated tests; restore previous `detectGuard` vocabulary and trailer behavior.

---

## Execution Log & Reasoning

### Implementation summary

- Implemented guard detection on pre-conversion sources by threading a `GuardScanSink` through `fetchWeb`/`fetchWebInner`/`fetchWebNoGuard`/`archiveRescue` and recording `RenderResult.guardScan` from render branches (DOM/raw HTTP/archive HTML). `fetchWeb` now scans `sink.scan ?? out` and attaches a type-appropriate visible notice via `applyGuardNotice`.
- Added `normalizeGuardInput` (Unicode punctuation fold, script/style body stripping, 400k scan cap, lowercasing), `CHALLENGE_COPY` single-hit challenge phrases, and moved `verify you are human` out of weak words. `detectGuard` now checks strong markers, then challenge copy, then weak-word thresholds.
- Added regression tests in `tests/guard-detector-tests.ts` for reported markdown wall, Unicode ellipsis Cloudflare title, curly apostrophe challenge copy, script-body noise precision case, and notice shape for markdown/plain/html.
- Updated docs/decisions: `DESIGN.md`, `docs/data_model.md`, `src/DECISIONS.md`, `src/tools/DECISIONS.md`, `CHANGELOG.md` (Unreleased/Fixed, Parse-Then-Append).

### Step 11 caller verification

- `grep -rn "detectGuard" src/ tests/` shows definition in `src/guard.ts`, import+call in `src/tools/fetchWeb.ts`, tests in `tests/guard-detector-tests.ts`, and doc references in `src/tools/README.md` and `src/tools/DECISIONS.md`. No other code callers modified.
- `grep -n "fetchWebNoGuard\|fetchWeb(" src/tools/fetchWebBatch.ts` shows `fetchWebBatch` calls public `fetchWeb` (inherits notice). No internal helper call.

### QA hotfix (F1-F5)

- `src/guard.ts`: added `inlineGuardNotice` (keeps `MATCH`/`NO-MATCH` probe token on line one), corrected CHALLENGE_COPY doc comment with documented precision cost, updated module docstring to describe three-tier ladder and normalization.
- `src/tools/fetchWeb.ts`: added `GuardKind` type import, `GuardScanSink.fromCache`, cache provenance flags on both page-cache read paths, exported `guardScanSource` seam, rewired guard pass with `withNotice` helper (inline for probe, re-truncate text after banner, never re-truncate html) and host-cached verdict fallback only when `sink.fromCache` is true.
- `tests/guard-detector-tests.ts`: added 5 hotfix checks (DOM-vs-markdown divergence, guardScanSource prefer/fallback, inline probe token, documented precision-cost quoting case).
- Docs/changelog: updated `DESIGN.md`, `docs/data_model.md`, `src/DECISIONS.md`, `src/tools/DECISIONS.md`, `CHANGELOG.md` Unreleased/Fixed with hotfix bullet and D5/D6.

### QA hotfix 2 (second re-test)

- Added page-scoped guard verdict cache `pageGuardVerdicts` (Map keyed by page cache key, TTL + 1000-entry bound) with `cachePageGuardVerdict`/read logic; `guardVerdictCache` remains host-scoped observability only.
- Added `attachGuardNotice` helper: probe responses keep `MATCH`/`NO-MATCH` on line one and are re-truncated to `max_chars`; html gets trailer; text/markdown/plain get prepended banner and re-truncate.
- Extended `GuardScanSink` with `pageKey`; set `sink.pageKey` on all seven page-cache paths (PDF hit/fresh, archiveRescue, archive-only, normal hit, fresh render, stitch). Guard pass records live verdict to page key and only applies host-cached verdict on cache-hit+page-key match.
- Added 4 new tests in `tests/guard-detector-tests.ts`: `page guard verdict is scoped to the page key`, `page guard verdict cache stays bounded`, `attachGuardNotice caps a probe response at max_chars`, `attachGuardNotice keeps the probe token on line one`, `attachGuardNotice uses the html trailer for a non-probe html payload` (5 checks total in block).
- Updated `DESIGN.md`, `docs/data_model.md`, `src/DECISIONS.md`, `src/tools/DECISIONS.md`, `CHANGELOG.md` to describe page-scoped verdicts and honest probe cap.

### QA verdict (pass 3)

**Verdict:** QA_PASSED — third adversarial pass, second-hotfix re-test.

Confirmations requested by the previous rejection, each traced in code:

1. **Clean page on a flagged host, cache hit vs fresh render — identical.** The page verdict is keyed by `cacheKey(url, settleKey(opts))`, the exact page key, and is written only when `live.guarded`. A clean fresh render writes nothing for its own key, so its cache hit resolves `pageGuardVerdicts.get(key) === undefined` and returns `out` unchanged. A walled page on the same host writes only its own key. `guardVerdictCache` is no longer read in `fetchWeb`.
2. **`max_chars` on the probe path.** `attachGuardNotice` re-truncates every non-html type after the notice, probes included. The early return that bypassed the cap is gone. Covered by `attachGuardNotice caps a probe response at max_chars`.
3. **HTML plus `must_contain` without a probe token takes the trailer.** The shape decision is driven by the payload's first line (`/^(NO-)?MATCH /`), not by `must_contain`. This assertion was RED on its first run and the code was corrected, so it bites.
4. **Page-guard cache bounded.** `cachePageGuardVerdict` evicts while the size is at or above `MAX_PAGE_GUARD_VERDICTS` before inserting, so the Map never exceeds 1000; the 1001-insert test observes the cap.

Findings routed to Code Review, none blocking:

- **F1 (Minor, doc accuracy):** three comments in `src/tools/fetchWeb.ts` still describe the host-scoped fallback this hotfix removed — the `fromCache` field doc, the `guardScanSource` doc, and the `pageKey` doc which claims it is "Left unset for stitch" while the stitch branch sets it.
- **F2 (Minor, contract):** `attachGuardNotice` truncates a `pdf` payload when `max_chars` is set, while `docs/data_model.md` states `max_chars` is ignored for `pdf`. Reachable only when the guard fires on PDF text.
- **F3 (Minor, doc accuracy):** `DESIGN.md` says a probe keeps its token on line one; an archived probe already leads with the archive banner, so that holds only for live probes.
- **F4 (Minor, hardening):** `normalizeGuardInput` strips `<script>` bodies with a per-opening-tag lazy scan, so a hostile 400k body with many unclosed `<script>` tags is quadratic. Bounded by `MAX_SCAN_CHARS`.
- **F5 (Minor, observability):** the cache-hit JSON log signal changed from `recovered` to `page-cache`. Any log query keyed on the old token sees a silent change.

Missing tests, recorded as gaps rather than failures: no end-to-end assertion that a walled page served from the page cache carries the marker; no assertion either way for `pdf` plus `max_chars`; the probe-cap assertion uses a cap of 80, which does not prove the marker survives a realistic cap.

VERDICT: QA_PASSED
CITE: src/tools/fetchWeb.ts:attachGuardNotice
CITE: src/tools/fetchWeb.ts:pageGuardVerdicts
CITE: src/tools/fetchWeb.ts:guardScanSource
CITE: src/tools/fetchWeb.ts:GuardScanSink
CITE: DESIGN.md:guard-banner

### Code review postfix (F1-F6, F3/F5 no-action)

- Corrected three stale comments in `src/tools/fetchWeb.ts` (fromCache/pageKey/guardScanSource) to describe per-page verdict semantics and all seven pageKey paths.
- Added fresh-render page verdict clear: `if (!sink.fromCache && sink.pageKey) pageGuardVerdicts.delete(sink.pageKey);` before guarded branch so stale wall verdict cannot re-banner after cache expiry.
- `attachGuardNotice` now exempts `pdf` from re-truncation (html already exempt); docstring updated.
- `normalizeGuardInput` script/style strip now uses one linear pattern with `(?:<\/\1\s*>|$)` terminator; docstring bullet extended for unclosed tags.
- Tests added in `tests/guard-detector-tests.ts`: `attachGuardNotice never truncates a pdf payload` (PASS on first run, Step 5 already landed) and `unclosed script body is dropped from the scan` (RED on Step 7, exit 1, then GREEN after Step 8 fix).
- Docs/changelog updated: `DESIGN.md`, `docs/data_model.md`, `src/DECISIONS.md`, `src/tools/DECISIONS.md`, `CHANGELOG.md`.

### Review round 2 postfix (comment accuracy)

- Corrected the `src/guard.ts` module header: the per-host verdict cache is written for observability and never read to decide a notice; the decision is page-scoped in `pageGuardVerdicts`.
- README check: no host-verdict claim in `src/README.md`.
- README check: no host-verdict claim in `src/tools/README.md`.
- No logic, test, changelog, or DECISIONS change in this turn. The four review confirmations (cache parity, pdf cap, linear strip, corrected comments) were verified by reading the diff, not re-implemented.

### Closure approval

- Manager approval received via question tool (verbatim): `User has answered your questions: "STATUS: PO_REVIEW_PENDING..."="Approved for closure"`. Acceptance recorded; proceeding with closure XML via brain_turn.

## Decision Log

**[2026-11-30] D1 [EXECUTION-DETECTED]:** Guard detection scans the pre-conversion DOM (or raw archive body) when the pipeline captured one.
- **Rationale:** Markdown and plain payloads have lost the structural markers a challenge page is built from, so post-conversion scanning can never match them.
- **Alternatives considered:** Caching the DOM next to the payload (changes the cache contract), re-rendering for detection (costs a serialized browser slot).
- **Impact:** One out-parameter threaded through the existing string-returning branches; cached content stays clean because the notice is attached after the cache read.

**[2026-11-30] D2 [EXECUTION-DETECTED]:** The guard notice shape is per output type and prepended for text types.
- **Rationale:** A verdict the caller never reads is not a fix. `max_chars` truncation cuts the tail, so a trailing line can vanish.
- **Alternatives considered:** HTML comment for every type (invisible when rendered), top-of-payload banner for html too (breaks the existing trailer contract and its test).
- **Impact:** `markdown` gets a blockquote banner, `plain`/`pdf` a bracketed line, `html` keeps the comment trailer. `GUARD_DETECT=0` still disables all of it.

**[2026-11-30] D3 [EXECUTION-DETECTED]:** Challenge copy flags on a single hit, unlike the two-or-three-hit weak-word path.
- **Rationale:** The reported wall's converted payload carries "confirm you're human" and "quick verification" but zero structure, so the threshold is unreachable.
- **Alternatives considered:** Lowering the global weak threshold (would flag unrelated security articles), requiring three challenge phrases (misses short walls).
- **Impact:** Higher recall, small precision cost on articles quoting challenge copy; detection is advisory and costs one banner line.

**[2026-11-30] D5 [QA-HOTFIX]:** The guard notice never displaces a documented leading token, and `max_chars` stays a hard cap.
- **Rationale:** A `must_contain` probe leads with `MATCH`/`NO-MATCH`; a prepended banner moves it and breaks machine consumers. The banner also pushed text payloads past `max_chars`.
- **Alternatives considered:** Skipping the notice on probe responses (loses the verdict), appending the notice to text payloads (a tail marker can be truncated away).
- **Impact:** `inlineGuardNotice` rides the verdict at the end of line one; text payloads are re-truncated after the banner; html keeps its appended trailer.

**[2026-11-30] D6 [QA-HOTFIX]:** A page-cache hit is the only path that receives the per-host cached verdict.
- **Rationale:** A cached payload has no scan source, so the converted text may lack the structure the wall was detected by. The host verdict is the only evidence left.
- **Alternatives considered:** Never banking on the host verdict (leaves the wall unmarked on cache hits), always banking on it (banners clean pages on the same host).
- **Impact:** `GuardScanSink.fromCache` gates the fallback; a fresh render on a guarded host is still scanned on its own evidence.

**[2026-11-30] D7 [QA-HOTFIX-2]:** Cache-hit guard verdicts are page-scoped, not host-scoped.
- **Rationale:** The previous hotfix fell back to `guardVerdictCache`, which is keyed by host. Two consecutive fetches of the same clean page returned different payloads (no banner on the fresh render, banner on the cache hit) whenever any other page on the host had flagged.
- **Alternatives considered:** Dropping the cache-hit fallback entirely (silences structural-only walls on cache hits), caching the raw DOM alongside the payload (changes the cache contract and doubles memory).
- **Impact:** `GuardScanSink.pageKey` is set on all seven page-cache paths. A fresh flag records under `pageKey`; a cache hit reads the same key. Host verdicts remain for observability only.

**[2026-11-30] D8 [QA-HOTFIX-2]:** Probe responses honor `max_chars`.
- **Rationale:** `withNotice` short-circuited on `must_contain` before the re-truncate, so the inline marker pushed a probe past the cap by ~40-70 characters.
- **Alternatives considered:** Skipping the marker on capped probes (loses the verdict), capping the marker text itself (hostname length is unbounded).
- **Impact:** `attachGuardNotice` re-truncates every non-html type, probes included; the html trailer stays exempt because re-truncating drops the marker.

**[2026-11-30] D9 [QA-HOTFIX-2]:** The inline notice fires only on a real probe token, not on `must_contain` alone.
- **Rationale:** `processDomForType` computes no probe for `type: "html"`, so an html payload with `must_contain` set still begins with `<!DOCTYPE html>`, and the inline shape injected a marker into the DOCTYPE line.
- **Alternatives considered:** Trusting `must_contain` (mismatches what the pipeline actually produced), special-casing html (leaks the same assumption elsewhere).
- **Impact:** The shape decision is driven by the payload's first line (`/^(NO-)?MATCH /`), which is what consumers anchor on.

**[2026-11-30] D10 [REVIEW-FIX]:** A fresh, non-cache render clears the page guard verdict for its key.
- **Rationale:** `pageCache` expires, `pageGuardVerdicts` did not. After a wall was lifted, the clean render wrote nothing, and the following cache hit read the stale `guarded: true` and bannered clean content — the symptom that caused both prior QA rejections, reachable again through cache expiry.
- **Alternatives considered:** A TTL sweep on the Map (duplicates `pageCache` expiry and can still diverge), dropping the cache-hit marker entirely (silences structural-only walls).
- **Impact:** One delete on the fresh path, gated on `!sink.fromCache` so a cache hit never destroys its own evidence.

**[2026-11-30] D11 [REVIEW-FIX]:** `pdf` is exempt from notice re-truncation.
- **Rationale:** `fetchWebInner` never applies `max_chars` on the PDF path, so re-truncating after a notice shortened a payload the caller was promised in full and contradicted the documented PDF exemption.
- **Alternatives considered:** Leaving it (silent data loss on a narrow path), dropping the PDF notice (loses the verdict).
- **Impact:** `attachGuardNotice` skips re-truncation for `html` and `pdf`; the notice still prepends.

**[2026-11-30] D12 [REVIEW-FIX]:** The script/style strip uses one linear pattern with an end-of-input body terminator.
- **Rationale:** The per-tag lazy pattern rescanned to end-of-string from every unclosed opener, quadratic inside the 400k window, and the guard pass runs outside the `deadline_ms` race.
- **Alternatives considered:** Capping the number of strip operations (leaves unclosed bodies in the scan), a manual `indexOf` scanner (more code for the same result).
- **Impact:** Linear on any capped input. Content after an unclosed `<script>` no longer contributes weak words, matching HTML parsing.

**[2026-11-30] D13 [REVIEW-FIX-2]:** The `src/guard.ts` module header states the host verdict cache is observability only.
- **Rationale:** Hotfix 2 removed every read of `guardVerdictCache`, so the header sentence claiming repeat fetches "stay cheap" described behavior the code no longer has — the same defect class as F1, in the file an agent reads first when touching detection, describing the cache that caused both prior rejections.
- **Alternatives considered:** Leaving it (invites a future agent to restore the host fallback), deleting the cache entirely (drops the A4 observability record and its test).
- **Impact:** Comment only. No behavior change, no test change, no changelog entry.

## Factual Git Diff

<!-- BEGIN_GIT_DIFF -->
```diff
diff --git a/CHANGELOG.md b/CHANGELOG.md
index 9311e62..bc7c1be 100644
--- a/CHANGELOG.md
+++ b/CHANGELOG.md
@@ -1,5 +1,19 @@
 # Changelog

+## [Unreleased]
+
+### Fixed
+
+- `fetch_web` now detects bot-wall/challenge pages served with HTTP 200 on the
+  pre-conversion DOM and reports the verdict on every output type. `markdown`
+  and `plain` payloads previously returned the wall as a clean success.
+- Guard notices keep `max_chars` and the `MATCH`/`NO-MATCH` probe token intact
+  (`markdown`/`plain` and probe responses are re-truncated; `pdf` is never
+  shortened), and a page flagged on its previous render now carries a visible
+  marker when served from the page cache. The verdict is page-scoped and a
+  fresh clean render clears it, so a host that flagged any page no longer
+  taints every other page on it.
+
 ## [2.9.3] - 2026-11-29

 ### Fixed
diff --git a/DESIGN.md b/DESIGN.md
index 9aa7904..700628c 100644
--- a/DESIGN.md
+++ b/DESIGN.md
@@ -21,6 +21,7 @@
 - **Archive banner:** `> [archive snapshot from YYYY-MM-DD via Wayback Machine ...]` prepended when `archive` serves a Wayback copy.
 - **Stitch marker:** `---` + `*(part N)* from URL` between stitched parts when `stitch=true`.
 - **Probe verdict:** `MATCH` or `NO-MATCH` + `1. …excerpt…` lines when `must_contain` is set (probe collapses full content).
+- **Guard banner:** `> [guard: <kind> host=<host> — this page served a bot-wall/challenge screen, not the requested content]` prepended when `type: "markdown"`; `[guard: ...]` prepended when `type: "plain"` or `"pdf"`; `<!-- guard: <kind> host=<host> -->` appended when `type: "html"`. A probe response (`must_contain` set AND the payload begins with `MATCH ` or `NO-MATCH `) keeps that token on line one and carries ` [guard: <kind> host=<host>]` at the end of that line instead of a banner; an html payload with `must_contain` set but no probe token uses the html trailer. The banner sits outside `offset` accounting (offset slices the content body before the notice) but inside `max_chars` for `markdown`/`plain` and for probe responses (re-truncated after the notice). Two payloads are exempt from re-truncation: `html`, because cutting the tail would drop the comment trailer that IS its marker, and `pdf`, because that path never applies `max_chars` at all. A fresh, non-cached render also clears any page verdict recorded earlier in the process, so a wall that is later lifted cannot re-banner clean content on the next cache hit. `GUARD_DETECT=0` disables it.
 - **TOC shape:** `# Table of Contents` + bullet lines `- heading (hN, ~chars)`.
 - **Links toggle:** when `links=false`, `[text](url)` → `text` (via `stripLinks`), `_no reference_`.
 - **Media toggle:** when `media=false`, `![alt](url)` and `<img>` removed (via `stripMedia`).
diff --git a/docs/data_model.md b/docs/data_model.md
index c817efd..12a6f05 100644
--- a/docs/data_model.md
+++ b/docs/data_model.md
@@ -51,6 +51,9 @@ size-capped via `PDF_MAX_BYTES`, default 20 MB) and piped through `pdftotext`.
 - `stitch=true` → follows `rel=next` up to 6 parts / 48k chars, returns stitched markdown with `*(part N)*` markers; same-host only.
 - `deadline_ms` → hard budget 500-1800000ms; on expiry throws `deadline.hit: fetch timed out after ...` with stable code.
 - **HTTP status** → a status `>= 400` fails the fetch with `statusCode` set, on the HTTP tier and on the browser tier, EXCEPT a bot-guard status (`401|403|429`) on an HTML response in the auto tier: those proceed to the browser so `detectGuard` can report them, and a JSON 403 still fails. (`tier: "2"` has no content-type prior and proceeds on a bot-guard status.) Browsh renders a 404 body with HTTP 200, so the status is resolved (content-type sniff, or a HEAD probe when the sniff is skipped) before the browser boots and before anything is cached — a rendered error page is never `ok: true`.
+- **Bot-guard verdict** → when the served content, or the DOM it was converted from, matches a challenge/rate-limit signature, EVERY type carries a visible marker: `html` appends `<!-- guard: <kind> host=<host> -->`, `markdown` prepends `> [guard: ...]`, `plain`/`pdf` prepend `[guard: ...]`. Detection is advisory: it never changes routing and never throws. `GUARD_DETECT=0` disables detection and the marker.
+- **Bot-guard scan source and caps** → the detector scans the captured DOM (or raw archive body) and falls back to the served payload only when no richer source exists (Browsh terminal text, page-cache hit). A `must_contain` probe keeps `MATCH`/`NO-MATCH` on line one and is re-truncated after the notice. `max_chars` counts a prepended banner for `markdown`/`plain` and for probe responses; `pdf` and `html` payloads are never re-truncated by the notice. `offset` does not count the banner.
+- **Bot-guard verdict scope** → a fresh render that flags records its verdict under the page cache key it populated (`pageGuardVerdicts`). A later page-cache hit for THAT page re-attaches the marker from the page verdict. `guardVerdictCache` remains host-scoped but is observability only — it never drives a notice, so a host that flagged any page does not taint every other page on it.
 - **Chrome-only markdown** → a large rendered DOM (`>= 5000` chars) whose extracted markdown is short (`< 1200` chars) and almost entirely link/banner chrome (`< 200` prose chars) throws `empty.extraction` after exactly one full-DOM retry. `type: "html"` is exempt (its payload is markup) and `type: "plain"` has no DOM to measure.
 - `tier="auto"|"1"|"2"` → `auto` (default, HTTP first → browser escalate), `1` HTTP-only, `2` browser-direct (skip sniff, always Browsh).
 - `links=false` → strips `[text](url)` → `text` (saves ~30% tokens); `media=false` strips `![alt](url)` and `<img>`.
diff --git a/src/DECISIONS.md b/src/DECISIONS.md
index 0e64a64..3a334ab 100644
--- a/src/DECISIONS.md
+++ b/src/DECISIONS.md
@@ -171,3 +171,31 @@ Sibling of `src/README.md`. Tool-level records live in `src/tools/DECISIONS.md`.
 **Deadline timers stay referenced.** Both `DeadlineBudget` timers are deliberately not `unref()`ed. The project already recorded that an unreferenced deadline timer can be starved of the event loop and turns the budget into a no-op; that rule is unchanged here. Without it the backstop cannot guarantee termination when a `resume()` is lost. `dispose()` clears both timers on every exit path, so a completed call still holds nothing.

 **Rollback.** Revert the two modules and their imports; the regression suites fail as the signal.
+
+## 2026-11-30 — Guard detection source, vocabulary, and visible notice
+
+- **Context:** A bot-wall served with HTTP 200 returned as clean success for `markdown`/`plain`. Detection ran on the converted payload, so structural signals could never match; challenge phrases were missing from the vocabulary; the trailer was html-only.
+- **Decision:** `detectGuard` normalizes input (Unicode punctuation folded, `<script>`/`<style>` bodies dropped, scan bounded, lowercased) and flags challenge copy on a single hit. `applyGuardNotice` attaches a type-appropriate visible marker. The fetch pipeline records the pre-conversion DOM in a per-call sink and scans that when available.
+- **Consequences:** Higher recall on walled pages, visible verdicts on every type. Precision cost on articles that quote challenge copy; detection remains advisory and kill-switchable.
+- **Rollback:** Revert `src/guard.ts` and `src/tools/fetchWeb.ts`; restore the ASCII-only marker list and the html-only trailer.
+
+## 2026-11-30 — QA hotfix: notice placement, cap accounting, cache-hit verdict
+
+- **Context:** The first cut of the guard notice broke three contracts. A prepended banner displaced the `MATCH`/`NO-MATCH` probe token. The payload could exceed `max_chars` by the banner length. A page-cache hit on a host with a cached verdict returned a structural-only wall unmarked, because the scan source is not cached.
+- **Decision:** `inlineGuardNotice` keeps a probe's leading token and rides the verdict at the end of line one. `fetchWeb` re-truncates text types after the notice and never re-truncates html. `GuardScanSink.fromCache` marks payloads read straight from the page cache, and only those receive the host-cached verdict marker.
+- **Consequences:** Every output path carries a verdict without changing a documented leading token. A selector-scoped fetch still scans the full DOM by design: the marker describes the page, not the slice.
+- **Rollback:** Drop `inlineGuardNotice`, the re-truncate, and the `fromCache` condition; the previous behaviour (banner everywhere, host cache silent) returns.
+
+## 2026-11-30 — QA hotfix 2: page-scoped guard verdicts, honest probe cap
+
+- **Context:** The first hotfix banked the host-scoped `guardVerdictCache` on page-cache hits. That answered the wrong question — "has this host ever served a wall?" not "was THIS page a wall?" — and bannered clean articles and PDFs on their second fetch, because a completely different page on the same host had flagged once. Two smaller defects rode along: probe responses bypassed `max_chars` (the probe branch returned before the truncate), and the inline notice fired whenever `must_contain` was set even though `processDomForType` computes no probe for `type: "html"`, injecting a marker into the DOCTYPE line.
+- **Decision:** A page-scoped `pageGuardVerdicts` Map keyed by the exact page cache key is the only source of a cache-hit marker; `guardVerdictCache` is observability-only. `attachGuardNotice` is a pure helper that selects the probe shape on the real `MATCH`/`NO-MATCH` token, not on `must_contain` alone, and re-truncates every non-html type including probes.
+- **Consequences:** Two consecutive fetches of an identical clean page now return identical payloads. A structural-only wall (form plus weak words, no challenge copy) served from the page cache still requires the page verdict — which exists only if the render that populated the cache flagged it, which is the exact page that mattered.
+- **Rollback:** Drop `pageGuardVerdicts`, restore the `cached?.guarded && sink.fromCache` fallback, and remove the probe re-truncate; the host-contamination regression returns, which is the signal.
+
+## 2026-11-30 — Code review postfix: linear script strip in normalizeGuardInput
+
+- **Context:** The per-tag `<script>`/`<style>` strip required a closing tag, so a body with many unclosed openers rescanned to end-of-string from every start position — quadratic inside the 400k window. The guard pass runs in `fetchWeb` after `fetchWebNoGuard` returns, so `deadline_ms` never covered that cost.
+- **Decision:** One pattern for both tag kinds, with `(?:<\/\1\s*>|$)` as the body terminator. An unclosed tag consumes the remainder in a single step and keeps its opening form, matching how the HTML parser treats it.
+- **Consequences:** The strip is linear on any input the 400k cap admits. Content after an unclosed `<script>` no longer contributes weak words, which is a precision gain and is pinned by the `unclosed script body is dropped from the scan` test.
+- **Rollback:** Restore the two per-tag lazy patterns; that test fails as the signal.
diff --git a/src/guard.ts b/src/guard.ts
index 9391573..7ee1220 100644
--- a/src/guard.ts
+++ b/src/guard.ts
@@ -5,14 +5,22 @@
  * Advisory-only: never changes routing or throws. `detectGuard` scans the
  * served content for bot-wall markers (Cloudflare challenge/Turnstile,
  * reCAPTCHA, hCaptcha, DataDome, PerimeterX, GeeTest, Kasada, rate-limit
- * and access-denied pages). Strong DOM markers (challenge scripts, widget
- * containers) flag immediately; weak prose words need >= 2 distinct hits
- * plus DOM structure (or >= 3 hits alone) so articles merely *mentioning*
- * captchas stay clean.
+ * and access-denied pages). Three tiers, checked in order: strong DOM markers
+ * (challenge scripts, widget containers) flag immediately; challenge copy
+ * ("confirm you're human", "checking your browser") flags on a single hit;
+ * weak prose words need >= 2 distinct hits plus DOM structure (or >= 3 hits
+ * alone) so articles merely *mentioning* captchas stay clean. Content is
+ * normalized before matching — typographic punctuation folded to ASCII,
+ * `<script>`/`<style>` bodies dropped, scan bounded to MAX_SCAN_CHARS — so a
+ * converted markdown payload is scanned on the same footing as raw markup.
  *
- * Per-host verdicts are cached for 1h (`GUARD_CACHE_TTL_MS`) so repeat
- * fetches against a guarded host stay cheap. Every fetch emits one JSON
- * log line via `logGuardFetch` (host, guard_type, elapsed_ms).
+ * A per-host verdict is still written for 1h (`GUARD_CACHE_TTL_MS`), but it
+ * is observability only: nothing reads it back to decide whether to banner.
+ * That decision is page-scoped in `pageGuardVerdicts` (`src/tools/fetchWeb.ts`)
+ * because "has this host ever served a wall?" is a different question from
+ * "was THIS page a wall?", and answering the first one bannered clean pages
+ * that only shared a host. Every fetch emits one JSON log line via
+ * `logGuardFetch` (host, guard_type, elapsed_ms).
  */
 import { TtlCache } from "./cache.js";

@@ -76,7 +84,6 @@ const STRONG_MARKERS: Array<[string, GuardKind]> = [
  */
 const WEAK_WORDS = [
   "captcha",
-  "verify you are human",
   "are you a robot",
   "prove you're not a robot",
   "blocked",
@@ -98,6 +105,80 @@ const STRUCTURAL_SIGNALS = [
 const WEAK_THRESHOLD = 2;
 const WEAK_THRESHOLD_NO_STRUCTURE = 3;

+/**
+ * Challenge copy: phrases a bot-wall writes and ordinary article prose rarely
+ * does. A SINGLE hit flags the page, unlike the weak-word path.
+ *
+ * Why this list exists: a wall converted to markdown or plain keeps this prose
+ * while losing every structural HTML marker, so the weak path (two hits plus a
+ * form/iframe/sitekey, or three hits alone) can never be reached on the exact
+ * case reported against this server.
+ *
+ * DOCUMENTED PRECISION COST: a security article that quotes challenge copy
+ * ("to confirm you're human, solve the prompt") flags on that one phrase, and
+ * the weak-word threshold no longer moderates this path. Accepted because
+ * detection is advisory-only: a false hit costs one visible marker line, never
+ * a failed fetch. Pinned by the
+ * "article quoting challenge copy flags (documented precision cost)" test.
+ */
+const CHALLENGE_COPY: Array<[string, GuardKind]> = [
+  ["confirm you're human", "bot-wall"],
+  ["confirm you are human", "bot-wall"],
+  ["verify you're human", "bot-wall"],
+  ["verify you are human", "bot-wall"],
+  ["human verification", "bot-wall"],
+  ["quick verification", "bot-wall"],
+  ["checking your browser", "cloudflare"],
+  ["checking if the site connection is secure", "cloudflare"],
+  ["needs to review the security of your connection", "cloudflare"],
+  ["not a robot", "recaptcha"],
+];
+
+/** Upper bound on the characters one detection pass scans, so a pathological
+ *  DOM cannot stall a fetch. Challenge pages are small; the cap only ever cuts
+ *  genuine article bodies. */
+const MAX_SCAN_CHARS = 400_000;
+
+/**
+ * Fold content into the lowercase surface that marker matching runs against.
+ *
+ * Three normalization rules, each closing a real miss:
+ * 1. Typographic punctuation folds to ASCII. Cloudflare serves
+ *    "Just a moment\u2026" with a Unicode ellipsis and walls commonly write
+ *    "Confirm you\u2019re human" with a curly apostrophe; the ASCII-only marker
+ *    list matched neither.
+ * 2. `<script>` and `<style>` bodies are dropped while their opening tags stay.
+ *    The browser paths now scan the rendered DOM, which carries every bundle on
+ *    the page; a framework chunk containing the word "captcha" would otherwise
+ *    inject phantom weak words. Keeping the opening tag preserves the `src`
+ *    attributes the vendor markers live in (`challenge-platform`,
+ *    `google.com/recaptcha`). An unclosed `<script>`/`<style>` is treated the way the HTML parser treats it: the tag keeps its opening form and the remainder of the document is dropped from the scan.
+ * 3. Input is bounded to MAX_SCAN_CHARS, then lowercased once.
+ *
+ * Pure and exported: normalization is part of the detection contract, so it is
+ * assertable directly.
+ */
+export function normalizeGuardInput(content: string): string {
+  const bounded = content.length > MAX_SCAN_CHARS ? content.slice(0, MAX_SCAN_CHARS) : content;
+  // ONE pattern for both tag kinds, and the body alternation accepts
+  // end-of-input. The previous per-tag pattern required a closing tag: a body
+  // with many unclosed `<script>` openers made every start position scan to the
+  // end of the string, which is quadratic inside the 400k window — and that
+  // scan runs in `fetchWeb` AFTER `fetchWebNoGuard` returns, so `deadline_ms`
+  // does not cover it. With `|$` an unclosed tag consumes the remainder in one
+  // step, making the strip linear. Dropping that remainder matches HTML
+  // parsing: an unclosed `<script>` swallows the rest of the document.
+  const openingTagsOnly = bounded.replace(
+    /<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,
+    (m) => m.slice(0, m.indexOf(">") + 1)
+  );
+  return openingTagsOnly
+    .replace(/[\u2018\u2019]/g, "'")
+    .replace(/[\u201c\u201d]/g, '"')
+    .replace(/\u2026/g, "...")
+    .toLowerCase();
+}
+
 /** Max cached host verdicts — oldest evicted first (unbounded hosts). */
 const MAX_GUARD_CACHE_ENTRIES = 1000;

@@ -107,7 +188,7 @@ export const guardVerdictCache = new TtlCache<string, GuardVerdict>(
 );

 export function detectGuard(content: string): GuardVerdict {
-  const lower = content.toLowerCase();
+  const lower = normalizeGuardInput(content);
   const signals: string[] = [];

   for (const [marker, kind] of STRONG_MARKERS) {
@@ -117,6 +198,17 @@ export function detectGuard(content: string): GuardVerdict {
     }
   }

+  // Challenge copy flags on one hit: it is challenge UI text, not prose an
+  // article writes, and markdown/plain output carries no structure for the
+  // weak path to combine with. Checked after the vendor markers so a real
+  // Cloudflare/Turnstile page keeps its specific kind.
+  for (const [phrase, kind] of CHALLENGE_COPY) {
+    if (lower.includes(phrase)) {
+      signals.push(phrase);
+      return { guarded: true, kind, signals };
+    }
+  }
+
   const weakHits = WEAK_WORDS.filter((w) => lower.includes(w));
   if (
     weakHits.length >= WEAK_THRESHOLD_NO_STRUCTURE ||
@@ -162,3 +254,43 @@ export function logGuardFetch(
 export function guardTrailer(host: string, kind: GuardKind): string {
   return `\n\n<!-- guard: ${kind} host=${host} -->`;
 }
+
+/**
+ * Attach a visible guard verdict to a payload, in the shape that fits the
+ * requested output type.
+ *
+ * - `html` keeps the HTML-comment trailer: the payload is already markup, a
+ *   comment is idiomatic there, and that exact shape is asserted by tests.
+ * - `markdown` PREPENDS a blockquote banner, matching the archive/focus banner
+ *   style defined in `DESIGN.md`.
+ * - `plain` and `pdf` prepend a bracketed line, because that payload carries no
+ *   markup to hide a comment in.
+ *
+ * The text types prepend on purpose: the verdict must be the first thing the
+ * caller reads, and `max_chars` truncation only ever cuts the tail of a
+ * document, so a trailing line could vanish entirely.
+ */
+export function applyGuardNotice(content: string, host: string, kind: GuardKind, type: string): string {
+  if (type === "html") return content + guardTrailer(host, kind);
+  const detail = `${kind} host=${host} — this page served a bot-wall/challenge screen, not the requested content`;
+  return type === "markdown" ? `> [guard: ${detail}]\n\n${content}` : `[guard: ${detail}]\n\n${content}`;
+}
+
+/**
+ * Append the guard verdict to the FIRST LINE of a payload instead of
+ * prepending a banner.
+ *
+ * Why this exists: a `must_contain` probe response begins with the machine
+ * token `MATCH` or `NO-MATCH`, and callers anchor on it at line start. A
+ * prepended banner moves that token to line three and breaks them silently.
+ * The verdict therefore rides at the end of the first line: still visible to a
+ * human reader, never displacing the contract token.
+ *
+ * Single-line payloads get the note appended with no newline created.
+ */
+export function inlineGuardNotice(content: string, host: string, kind: GuardKind): string {
+  const firstBreak = content.indexOf("\n");
+  const head = firstBreak === -1 ? content : content.slice(0, firstBreak);
+  const tail = firstBreak === -1 ? "" : content.slice(firstBreak);
+  return `${head} [guard: ${kind} host=${host}]${tail}`;
+}
diff --git a/src/tools/DECISIONS.md b/src/tools/DECISIONS.md
index 4efbe25..9ec0f2c 100644
--- a/src/tools/DECISIONS.md
+++ b/src/tools/DECISIONS.md
@@ -124,3 +124,31 @@ The invariant is asserted in `tests/search-timeout-hardening-tests.ts` (the `tim
 **Consequences.** Map output is stable and always contains the seed. A large SPA shell that lost its content fails honestly instead of returning nav chrome.

 **Rollback.** Restore the sitemap-order loop and drop the chrome-only predicate; `tests/crawl-map-scope-tests.ts` and `tests/chrome-only-extraction-tests.ts` fail as the signal.
+
+## 2026-11-30 — fetchWeb records the pre-conversion source for guard scanning
+
+- **Context:** `fetchWeb` scanned the final payload. For markdown/plain that payload is post-conversion text, which has no challenge structure.
+- **Decision:** `RenderResult.guardScan` carries the rendered DOM (or raw HTTP body); `fetchWebInner`/`fetchWebNoGuard`/`archiveRescue` thread a single `GuardScanSink`, and `fetchWeb` scans `sink.scan ?? out`. The notice is attached after the cache read so cached content stays clean.
+- **Consequences:** One out-parameter across eight return sites instead of a cache-contract change. The Browsh PLAIN fast path still has no DOM and relies on the content scan.
+- **Rollback:** Revert the sink threading and the `RenderResult` field; detection falls back to the converted payload.
+
+## 2026-11-30 — guardScanSource seam and cache-hit provenance
+
+- **Context:** The DOM-versus-payload decision lived inline in `fetchWeb` with no test seam, so the central claim of task 274 was asserted only by reading the diff.
+- **Decision:** `guardScanSource(scan, served)` is exported and used by `fetchWeb`; `GuardScanSink.fromCache` records that the payload came from the page cache.
+- **Consequences:** The wiring is covered by a unit test without a live fetch. A cache hit is distinguishable from a fresh render, which is what makes the host-verdict fallback safe.
+- **Rollback:** Inline `sink.scan ?? out` again and drop the flag; the guard wiring tests fail as the signal.
+
+## 2026-11-30 — pageGuardVerdicts, attachGuardNotice, and the page key on the sink
+
+- **Context:** Every path that read or wrote the page cache knew the key but never surfaced it. The guard pass had no way to say "this verdict belongs to this page", which is exactly how the cache-hit fallback drifted to the host level.
+- **Decision:** `GuardScanSink.pageKey` is set on all seven page-cache paths (PDF hit, PDF fresh, `archiveRescue`, `archive=only`, normal hit, fresh render, stitch). `fetchWeb` records a fresh flag under `sink.pageKey` and reads a cache-hit flag from the same key. `attachGuardNotice` consolidates the shape-and-cap rules behind one pure, exported function.
+- **Consequences:** The cache-hit verdict and the render verdict are identified by the same object, so the two can never disagree. Probe responses honor `max_chars`. The `attachGuardNotice` unit tests cover the shape contract without a live fetch.
+- **Rollback:** Revert the sink field, the Map, and the helper; the guard wiring tests fail as the signal.
+
+## 2026-11-30 — Code review postfix: page-verdict lifecycle, pdf cap exemption
+
+- **Context:** Two gaps survived the second hotfix. `pageGuardVerdicts` has no TTL while `pageCache` expires, so a page that flagged once kept its verdict after the wall was lifted: the clean render wrote nothing, and the next cache hit read the stale verdict and bannered clean content. Separately, `attachGuardNotice` re-truncated `pdf`, a path that never applies `max_chars`.
+- **Decision:** A fresh, non-cache render deletes any page verdict for its key before the guarded branch runs; a cache hit never deletes, because that verdict is its only evidence. `pdf` joins `html` as re-truncation-exempt, for a different reason: html would lose its marker, pdf was never capped to begin with.
+- **Consequences:** The false-positive window across a cache expiry closes without a TTL sweep. PDF payloads keep the length guarantee `fetchWebInner` already makes. Both are pinned by `attachGuardNotice never truncates a pdf payload`; the verdict-clearing line remains wiring-only, with no seam short of a live fetch.
+- **Rollback:** Drop the delete line and remove the pdf exemption; the pdf assertion fails as the signal, and the stale-verdict window reopens.
diff --git a/src/tools/fetchWeb.ts b/src/tools/fetchWeb.ts
index 9553ab2..6c0ba22 100644
--- a/src/tools/fetchWeb.ts
+++ b/src/tools/fetchWeb.ts
@@ -25,11 +25,12 @@ import { FetchError, createDeadlineError } from "../errors.js";
 import { USER_AGENT } from "../version.js";
 import {
   detectGuard,
-  guardTrailer,
-  guardVerdictCache,
+  applyGuardNotice,
+  inlineGuardNotice,
   cacheGuardVerdict,
   logGuardFetch,
 } from "../guard.js";
+import type { GuardKind, GuardVerdict } from "../guard.js";
 import axios from "axios";
 import * as fs from "node:fs";
 import * as os from "node:os";
@@ -90,6 +91,117 @@ export interface RenderResult {
   domChars: number;
   /** Renderer branch label used in the empty-extraction diagnostic. */
   source: string;
+  /**
+   * Pre-conversion source for bot-guard scanning: the rendered DOM on browser
+   * paths, the raw HTTP body on HTTP paths. Omitted only when the produced
+   * content is already the richest source available (Browsh terminal text).
+   */
+  guardScan?: string;
+}
+
+/**
+ * Per-page guard verdicts, keyed by the exact settleKey'd page cache key.
+ *
+ * Exists because the host-scoped verdict cache cannot answer the only
+ * question a cache hit asks: "was THIS page a wall?" A host verdict answers
+ * "has this host ever served a wall?", and applying that to every page on the
+ * host is a false positive on clean articles. This map records the verdict
+ * under the same key as the page it describes, so the notice a cache hit
+ * attaches is exactly the verdict that render produced.
+ *
+ * Bounded at MAX_PAGE_GUARD_VERDICTS, oldest evicted first; the same cap
+ * philosophy as `cacheGuardVerdict`. In-memory only, matching `pageCache`
+ * lifetime — a restart drops both together, so there is no stale-verdict
+ * window across processes.
+ */
+export const pageGuardVerdicts = new Map<string, GuardVerdict>();
+const MAX_PAGE_GUARD_VERDICTS = 1000;
+
+/**
+ * Record a guard verdict under a page cache key.
+ *
+ * Exported so the scoping contract — page not host — is assertable without a
+ * live fetch. The whole point of this cache is the invariant that a verdict
+ * keyed for `/wall` does not leak to `/article` on the same host.
+ */
+export function cachePageGuardVerdict(pageKey: string, verdict: GuardVerdict): void {
+  while (pageGuardVerdicts.size >= MAX_PAGE_GUARD_VERDICTS) {
+    const oldest = pageGuardVerdicts.keys().next().value;
+    if (oldest === undefined) break;
+    pageGuardVerdicts.delete(oldest);
+  }
+  pageGuardVerdicts.set(pageKey, verdict);
+}
+
+/**
+ * Attach the guard verdict to a payload, honoring BOTH contracts of the fetch:
+ * a probe response keeps `MATCH`/`NO-MATCH` on line one, and `max_chars` stays
+ * a hard cap for `markdown`/`plain` and probe responses (`html` and `pdf` are exempt).
+ *
+ * Exported so those two rules are testable without a live fetch.
+ *
+ * @param out   Served payload; may or may not be a probe response.
+ * @param host  Hostname used in the marker text.
+ * @param kind  Detected guard kind, used in the marker text.
+ * @param opts  The shape/cap contract from the fetch options.
+ */
+export function attachGuardNotice(
+  out: string,
+  host: string,
+  kind: GuardKind,
+  opts: Pick<FetchWebOptions, "type" | "must_contain" | "max_chars">
+): string {
+  // Probe shape requires BOTH a must_contain request AND a payload that
+  // actually begins with the machine token. Checking `must_contain` alone is
+  // wrong: `processDomForType` does not compute a probe for `type: "html"`, so
+  // an html payload with `must_contain` set still begins with `<!DOCTYPE html>`
+  // and an inline note would land inside the DOCTYPE line.
+  const isProbe = Boolean(opts.must_contain) && /^(NO-)?MATCH /.test(out);
+  const noticed = isProbe
+    ? inlineGuardNotice(out, host, kind)
+    : applyGuardNotice(out, host, kind, opts.type);
+  // Re-truncate after a prepended/inline marker so the cap stays honest —
+  // including the probe path, which previously bypassed it. Two types are
+  // exempt. `html`: the trailer is appended after the body, and cutting the
+  // tail would drop the marker that IS the payload contract. `pdf`: that path
+  // never applies `max_chars` at all (`fetchWebInner` returns the extractor
+  // text untruncated), so cutting here would silently shorten a payload the
+  // caller was promised in full.
+  const truncatable = opts.type !== "html" && opts.type !== "pdf";
+  return truncatable && opts.max_chars ? truncate(noticed, opts.max_chars) : noticed;
+}
+
+/**
+ * Out-parameter for the bot-guard scan source.
+ *
+ * The pipeline knows the DOM (or the raw archive body) at the moment it
+ * renders, but the guard pass runs in `fetchWeb` after truncation, transforms
+ * and cache writes. One mutable holder threads that source out without
+ * rewriting the eight string-returning branches of `fetchWebInner`.
+ */
+interface GuardScanSink {
+  /** Best available pre-conversion source; unset when none is richer. */
+  scan?: string;
+  /**
+   * True when the served payload came straight from the page cache, so no
+   * fresh scan source exists for this call. This is the only case where the
+   * per-PAGE verdict recorded when the cache was populated is consulted. The
+   * per-host verdict is observability only: it never drives a notice.
+   */
+  fromCache?: boolean;
+  /**
+   * Page-cache key for the clean, un-transformed payload this fetch is serving.
+   *
+   * Set on all seven paths that touch the page cache: the PDF cache hit, the
+   * fresh PDF extract, `archiveRescue`, `archive=only`, the normal cache hit,
+   * the fresh render, and the stitch branch. Absent only when the fetch failed
+   * before reaching the cache.
+   *
+   * The guard pass uses it to read and write a verdict scoped to THIS page,
+   * never to the host: a verdict written for `/wall` must not resolve for
+   * `/article` on the same host.
+   */
+  pageKey?: string;
 }

 /** Stable machine-readable code for a render that produced no usable text. */
@@ -816,11 +928,15 @@ async function fetchStitchedMarkdown(seedUrl: string, opts: FetchWebOptions, see
  * drift apart: gating the preflight outside this rescue silently retired
  * dead-link resurrection for 404s.
  */
-async function archiveRescue(key: string, opts: FetchWebOptions): Promise<string | null> {
+async function archiveRescue(key: string, opts: FetchWebOptions, sink: GuardScanSink): Promise<string | null> {
   const snap = await fetchWaybackSnapshot(opts.url);
   if (!snap) return null;
+  // An archived snapshot is raw HTML: it carries the same structural markers a
+  // live render would, so it is a valid guard scan source.
+  sink.scan = snap.html;
   const rawProcessed = await processArchiveSnapshot(snap, opts);
   pageCache.set(key, rawProcessed);
+  sink.pageKey = key;
   let processed = rawProcessed;
   if (opts.offset) processed = applyOffset(processed, opts.offset);
   if (opts.links === false) processed = stripLinks(processed);
@@ -832,7 +948,7 @@ async function archiveRescue(key: string, opts: FetchWebOptions): Promise<string
   return truncate(processed, opts.max_chars);
 }

-async function fetchWebInner(opts: FetchWebOptions): Promise<string> {
+async function fetchWebInner(opts: FetchWebOptions, sink: GuardScanSink): Promise<string> {
   const { url, type, selector, max_chars, wait_ms, archive, offset, since_last, links, media } = opts;
   validateUrl(url);
   await assertSafeUrl(url);
@@ -846,6 +962,9 @@ async function fetchWebInner(opts: FetchWebOptions): Promise<string> {
     const pdfKey = cacheKey(url, "pdf");
     const cached = pageCache.get(pdfKey);
     if (cached) {
+      // Served from cache: no fresh scan source for the guard pass.
+      sink.fromCache = true;
+      sink.pageKey = pdfKey;
       let out = cached;
       // offset for PDF text as well?
       if (offset) out = applyOffset(out, offset);
@@ -861,6 +980,7 @@ async function fetchWebInner(opts: FetchWebOptions): Promise<string> {
     // cached or returned as a success.
     guardEmptyExtraction(text, { url, type: "pdf", domChars: 0, source: "pdf-pdftotext" });
     pageCache.set(pdfKey, text);
+    sink.pageKey = pdfKey;
     let out = text;
     if (offset) out = applyOffset(out, offset);
     if (since_last) {
@@ -874,10 +994,12 @@ async function fetchWebInner(opts: FetchWebOptions): Promise<string> {
   if (archive === "only") {
     const snap = await fetchWaybackSnapshot(url);
     if (!snap) throw new FetchError(`archive.stale: no Wayback snapshot for ${url} [archive=only]`, { url });
+    sink.scan = snap.html;
     const rawArchived = await processArchiveSnapshot(snap, opts);
     // Cache clean rendered content BEFORE slicing transforms (offset/since_last/links/media/truncate)
     const archKey = cacheKey(url, `archive-only|${settleKey(opts)}`);
     pageCache.set(archKey, rawArchived);
+    sink.pageKey = archKey;
     // Slicing/transforms happen on read path after cache retrieval
     let processed = rawArchived;
     if (offset) processed = applyOffset(processed, offset);
@@ -893,6 +1015,9 @@ async function fetchWebInner(opts: FetchWebOptions): Promise<string> {
   const key = cacheKey(url, settleKey(opts));
   const cached = pageCache.get(key);
   if (cached) {
+    // Served from cache: no fresh scan source for the guard pass.
+    sink.fromCache = true;
+    sink.pageKey = key;
     let out = cached;
     if (offset) out = applyOffset(out, offset);
     if (since_last) {
@@ -915,7 +1040,7 @@ async function fetchWebInner(opts: FetchWebOptions): Promise<string> {
     preflight = await preflightStatus(opts);
   } catch (e) {
     if (archive === "auto" && isHardFailure(e)) {
-      const rescued = await archiveRescue(key, opts);
+      const rescued = await archiveRescue(key, opts, sink);
       if (rescued !== null) return rescued;
     }
     throw e;
@@ -932,6 +1057,7 @@ async function fetchWebInner(opts: FetchWebOptions): Promise<string> {
       guardEmptyExtraction(rawStitched, { url, type, domChars: 0, source: "stitch" });
       // Cache clean rendered content BEFORE slicing transforms
       pageCache.set(key, rawStitched);
+      sink.pageKey = key;
       // Slicing/transforms happen on read path after cache retrieval
       let stitched = rawStitched;
       if (offset) stitched = applyOffset(stitched, offset);
@@ -947,7 +1073,7 @@ async function fetchWebInner(opts: FetchWebOptions): Promise<string> {
       // links/media/offset handling cannot drift between the stitch flow and
       // the render flow.
       if (archive === "auto" && isHardFailure(e)) {
-        const rescued = await archiveRescue(key, opts);
+        const rescued = await archiveRescue(key, opts, sink);
         if (rescued !== null) return rescued;
       }
       throw e;
@@ -955,9 +1081,15 @@ async function fetchWebInner(opts: FetchWebOptions): Promise<string> {
   }

   try {
-    const rawRendered = await render(opts, preflight);
+    const rendered = await render(opts, preflight);
+    // The DOM the markdown/plain payload was converted from is the only place a
+    // challenge page's structural markers survive. Record it for the guard pass
+    // in `fetchWeb`, which runs after truncation and after the cache write.
+    if (rendered.guardScan) sink.scan = rendered.guardScan;
+    const rawRendered = rendered.content;
     // Cache clean rendered content BEFORE slicing transforms (offset/since_last/links/media/truncate)
     pageCache.set(key, rawRendered);
+    sink.pageKey = key;
     // Slicing/transforms happen on read path after cache retrieval
     let result = rawRendered;
     if (offset) result = applyOffset(result, offset);
@@ -970,7 +1102,7 @@ async function fetchWebInner(opts: FetchWebOptions): Promise<string> {
     return truncate(result, max_chars);
   } catch (e) {
     if (archive === "auto" && isHardFailure(e)) {
-      const rescued = await archiveRescue(key, opts);
+      const rescued = await archiveRescue(key, opts, sink);
       if (rescued !== null) return rescued;
     }
     throw e;
@@ -990,7 +1122,10 @@ export async function fetchWeb(opts: FetchWebOptions): Promise<string> {
     if (opts.tier !== "1" && opts.type !== "pdf") {
       await browshManager.awaitWarmup();
     }
-    const out = await fetchWebNoGuard(opts);
+    // Written by the pipeline when it captured a richer source than the final
+    // payload (the rendered DOM, or the raw archive snapshot).
+    const sink: GuardScanSink = {};
+    const out = await fetchWebNoGuard(opts, sink);
     const elapsedMs = Date.now() - startedAt;
     // Advisory-only guard detection on the served slice (never throws,
     // never changes routing). GUARD_DETECT=0 kills detection + trailer.
@@ -998,19 +1133,44 @@ export async function fetchWeb(opts: FetchWebOptions): Promise<string> {
       logGuardFetch(host, { guarded: false, kind: null, signals: [] }, elapsedMs);
       return out;
     }
-    const live = detectGuard(out);
-    const cached = guardVerdictCache.get(host);
+    // Scan the pre-conversion source when one was captured. A markdown or plain
+    // payload has dropped the forms, iframes and sitekeys a challenge page is
+    // built from, so scanning the converted text alone can never see them.
+    const live = detectGuard(guardScanSource(sink.scan, out));
+    const withNotice = (kind: GuardKind): string => attachGuardNotice(out, host, kind, opts);
+    // A fresh render supersedes any verdict recorded for this page earlier in
+    // the process. `pageCache` expires its entries; `pageGuardVerdicts` does
+    // not. Without this line a page that flagged once keeps its verdict after
+    // the wall is lifted: the clean render writes nothing, and the next cache
+    // hit reads the stale verdict and banners clean content — the exact false
+    // positive the page-scoped design exists to prevent. A cache hit must NOT
+    // clear: that verdict is the only evidence the hit has.
+    if (!sink.fromCache && sink.pageKey) pageGuardVerdicts.delete(sink.pageKey);
     if (live.guarded) {
+      // Two different audiences, two different keys. The host verdict is
+      // observability only: it says "this host has served walls", and is never
+      // used to decide whether to banner. The page verdict is the decision,
+      // keyed to the exact page this payload came from.
       cacheGuardVerdict(host, live);
+      if (sink.pageKey) cachePageGuardVerdict(sink.pageKey, live);
       logGuardFetch(host, live, elapsedMs);
-      // Trailer is an HTML comment: emit ONLY for HTML output so plain /
-      // markdown / pdf consumers never see comment noise. Cache + JSON log
-      // still apply to every type.
-      return opts.type === "html" ? out + guardTrailer(host, live.kind!) : out;
+      // Every type carries a visible verdict: the HTML-comment trailer for
+      // markup, a prepended banner for markdown/plain, an inline note for a
+      // probe. The notice is attached AFTER the cache read, so cached content
+      // stays clean and a repeat fetch never accumulates duplicate markers.
+      return withNotice(live.kind!);
     }
-    if (cached?.guarded) {
-      logGuardFetch(host, { guarded: true, kind: cached.kind, signals: ["recovered"] }, elapsedMs);
-      return out;
+    // A cache hit has no fresh scan source. The only fallback is the verdict
+    // recorded for THIS page when the cache was populated — never the host
+    // verdict. A host that flagged any page must not banner clean articles or
+    // PDFs on the same host: that is a visible state change between two
+    // consecutive fetches of identical clean content.
+    if (sink.fromCache && sink.pageKey) {
+      const pageVerdict = pageGuardVerdicts.get(sink.pageKey);
+      if (pageVerdict?.guarded) {
+        logGuardFetch(host, { guarded: true, kind: pageVerdict.kind, signals: ["page-cache"] }, elapsedMs);
+        return withNotice(pageVerdict.kind!);
+      }
     }
     logGuardFetch(host, live, elapsedMs);
     return out;
@@ -1020,6 +1180,27 @@ export async function fetchWeb(opts: FetchWebOptions): Promise<string> {
   }
 }

+/**
+ * Pick the text the guard detector scans.
+ *
+ * The pre-conversion source wins whenever the pipeline captured one: a
+ * markdown or plain payload has already lost the forms, iframes, password
+ * fields and sitekeys a challenge page is built from, so scanning the served
+ * text alone can never see them.
+ *
+ * Falls back to the served payload on the paths that never hold a richer
+ * source: Browsh terminal text (`fetchPlain` returns no DOM) and a page-cache
+ * hit (no render ran). In that second case `GuardScanSink.fromCache` is set and
+ * the per-page verdict recorded when the cache was populated becomes the only
+ * available evidence.
+ *
+ * Exported so the wiring is assertable without a live fetch — the central claim
+ * of this fix previously had no test seam.
+ */
+export function guardScanSource(scan: string | undefined, served: string): string {
+  return scan ?? served;
+}
+
 function hostOf(url: string): string {
   try {
     return new URL(url).hostname;
@@ -1028,7 +1209,7 @@ function hostOf(url: string): string {
   }
 }

-async function fetchWebNoGuard(opts: FetchWebOptions): Promise<string> {
+async function fetchWebNoGuard(opts: FetchWebOptions, sink: GuardScanSink): Promise<string> {
   // deadline_ms wrapper — honest deadline.hit error, never silent hang.
   // NOTE: a deadline.hit message contains "timed out", not "timeout", so
   // isHardFailure() stays false and archive=auto never rescues it (documented).
@@ -1038,11 +1219,11 @@ async function fetchWebNoGuard(opts: FetchWebOptions): Promise<string> {
     const ms = Math.max(500, Math.min(MAX_DEADLINE_MS, opts.deadline_ms));
     const deadlineError = createDeadlineError(`deadline.hit: fetch timed out after ${ms}ms for ${opts.url}`, opts.url);
     return Promise.race([
-      fetchWebInner(opts),
+      fetchWebInner(opts, sink),
       new Promise<string>((_, reject) => setTimeout(() => reject(deadlineError), ms)),
     ]);
   }
-  return fetchWebInner(opts);
+  return fetchWebInner(opts, sink);
 }

 async function processArchiveSnapshot(snap: WaybackSnapshot, opts: FetchWebOptions): Promise<string> {
@@ -1073,7 +1254,7 @@ async function processArchiveSnapshot(snap: WaybackSnapshot, opts: FetchWebOptio
 }

 /** Renders, polling until stable when wait_ms > 0. */
-async function render(opts: FetchWebOptions, preflight?: SniffResult | null): Promise<string> {
+async function render(opts: FetchWebOptions, preflight?: SniffResult | null): Promise<RenderResult> {
   const { wait_ms } = opts;
   const deadline = (wait_ms ?? 0) > 0 ? Date.now() + wait_ms! : 0;

@@ -1096,7 +1277,10 @@ async function render(opts: FetchWebOptions, preflight?: SniffResult | null): Pr
     source: current.source,
     chromeOnlyEligible: chromeOnlyEligible(opts),
   });
-  return current.content;
+  // Return the whole result: `guardScan` carries the DOM the payload was
+  // converted from, which is the only place a challenge page's structural
+  // markers survive once markdown/plain conversion has stripped them.
+  return current;
 }

 async function renderOnce(opts: FetchWebOptions, preflight?: SniffResult | null): Promise<RenderResult> {
@@ -1141,10 +1325,11 @@ async function renderOnce(opts: FetchWebOptions, preflight?: SniffResult | null)
           content: `${probe.verdict} for "${opts.must_contain}" (${url})\n\n${excerpts}`,
           domChars: text.length,
           source: "http-direct-probe",
+          guardScan: text,
         };
       }
       // links/media not relevant for non-HTML (JSON/text)
-      return { content: truncate(text, opts.max_chars), domChars: text.length, source: "http-direct" };
+      return { content: truncate(text, opts.max_chars), domChars: text.length, source: "http-direct", guardScan: text };
     } catch (e) {
       // Axios throws ERR_BAD_RESPONSE when maxContentLength is exceeded.
       if (axios.isAxiosError(e) && e.code === "ERR_BAD_RESPONSE") {
@@ -1177,11 +1362,11 @@ async function renderOnce(opts: FetchWebOptions, preflight?: SniffResult | null)
       if (!isHtml) {
         let text = String(res.data);
         if (opts.focus) text = focusFilter(text, opts.focus);
-        return { content: text, domChars: text.length, source: "http-only" };
+        return { content: text, domChars: text.length, source: "http-only", guardScan: text };
       }
       // For HTML via HTTP-only, convert directly without Browsh (may miss JS content — honest limitation of tier 1)
       const dom = String(res.data);
-      return { content: await processDomForType(dom, url, opts), domChars: dom.length, source: "http-only-dom" };
+      return { content: await processDomForType(dom, url, opts), domChars: dom.length, source: "http-only-dom", guardScan: dom };
     } catch (e) {
       if (e instanceof FetchError) throw e;
       throw new FetchError(`tier 1: HTTP-only fetch failed for ${url}: ${e instanceof Error ? e.message : String(e)}`, { url });
@@ -1190,8 +1375,10 @@ async function renderOnce(opts: FetchWebOptions, preflight?: SniffResult | null)

   // plain without selector and without enhanced params → Browsh terminal text (fast path)
   if (type === "plain" && !selector && !opts.toc && !opts.section && !opts.focus && !opts.must_contain) {
-    // Terminal text path: no DOM is captured, so domChars stays 0 and the
-    // guard reports the renderer branch honestly.
+    // Terminal text path: Browsh PLAIN mode captures no DOM, so there is no
+    // richer source than the produced content itself. The content scan in
+    // `fetchWeb` remains the detector for this path (strong markers and
+    // challenge copy both survive terminal rendering).
     return { content: await browshManager.fetchPlain(url), domChars: 0, source: "browsh-plain" };
   }

@@ -1202,7 +1389,7 @@ async function renderOnce(opts: FetchWebOptions, preflight?: SniffResult | null)
   // For simple html/plains without enhanced params, keep legacy fast logic but reuse processor for consistency.
   const hasEnhanced = opts.toc || opts.section || opts.focus || opts.must_contain || opts.links === false || opts.media === false;
   if (hasEnhanced) {
-    return { content: await processDomForType(dom, url, opts), domChars: dom.length, source: "browsh-dom" };
+    return { content: await processDomForType(dom, url, opts), domChars: dom.length, source: "browsh-dom", guardScan: dom };
   }

   if (type === "html") {
@@ -1211,9 +1398,9 @@ async function renderOnce(opts: FetchWebOptions, preflight?: SniffResult | null)
       if (html === null) {
         throw new FetchError(`CSS selector '${selector}' matched nothing`, { url });
       }
-      return { content: html, domChars: dom.length, source: "browsh-html-selector" };
+      return { content: html, domChars: dom.length, source: "browsh-html-selector", guardScan: dom };
     }
-    return { content: dom, domChars: dom.length, source: "browsh-html" };
+    return { content: dom, domChars: dom.length, source: "browsh-html", guardScan: dom };
   }

   if (type === "markdown") {
@@ -1231,12 +1418,12 @@ async function renderOnce(opts: FetchWebOptions, preflight?: SniffResult | null)
       source = extractMainHtml(dom);
     }
     if (selector) {
-      return { content: await html2markdownConvert(source, { domain: url }), domChars: dom.length, source: sourceLabel };
+      return { content: await html2markdownConvert(source, { domain: url }), domChars: dom.length, source: sourceLabel, guardScan: dom };
     }
     // No selector: readability can narrow to an empty shell, so allow the
     // single full-DOM retry before the exit guard fails the page loudly.
     const converted = await convertMarkdownWithRetry(source, dom, url, sourceLabel);
-    return { content: converted.markdown, domChars: dom.length, source: converted.source };
+    return { content: converted.markdown, domChars: dom.length, source: converted.source, guardScan: dom };
   }

   // plain + selector → extract text from the rendered DOM (enhanced case already handled)
@@ -1244,7 +1431,7 @@ async function renderOnce(opts: FetchWebOptions, preflight?: SniffResult | null)
   if (text === null) {
     throw new FetchError(`CSS selector '${selector}' matched nothing`, { url });
   }
-  return { content: text, domChars: dom.length, source: "browsh-plain-selector" };
+  return { content: text, domChars: dom.length, source: "browsh-plain-selector", guardScan: dom };
 }

 function settleKey(o: FetchWebOptions): string {
diff --git a/tests/guard-detector-tests.ts b/tests/guard-detector-tests.ts
index aed7378..b47cc56 100644
--- a/tests/guard-detector-tests.ts
+++ b/tests/guard-detector-tests.ts
@@ -7,7 +7,8 @@
  * must stay clean. Quarantine allowlist and cache-eviction primitives covered.
  */

-import { detectGuard, guardTrailer, cacheGuardVerdict, guardVerdictCache } from "../src/guard.js";
+import { detectGuard, guardTrailer, applyGuardNotice, inlineGuardNotice, cacheGuardVerdict, guardVerdictCache } from "../src/guard.js";
+import { guardScanSource, attachGuardNotice, cachePageGuardVerdict, pageGuardVerdicts } from "../src/tools/fetchWeb.js";
 import { quarantineProfileDir } from "../src/browshManager.js";
 import { TtlCache } from "../src/cache.js";
 import * as fs from "node:fs";
@@ -108,6 +109,185 @@ check(
     "\n\n<!-- guard: cloudflare host=example.com -->"
 );

+// ── Reported wall (HTTP 200 challenge page) ──────────────────────────────
+// The llm-stats.com report: the wall converted to markdown keeps its prose and
+// loses every structural HTML marker, so the weak path cannot reach its
+// threshold. Challenge copy must flag on its own.
+const REPORTED_WALL_MARKDOWN = `Confirm you're human
+
+Quick verification is required before you continue.
+
+[Home](https://llm-stats.com/) · [Models](https://llm-stats.com/models) · [About](https://llm-stats.com/about)`;
+
+// Cloudflare interstitials carry a Unicode ellipsis in the title, not "...".
+const CLOUDFLARE_ELLIPSIS =
+  "<html><head><title>Just a moment\u2026</title></head><body></body></html>";
+
+// Typographic apostrophe variant of the same challenge copy.
+const CURLY_APOSTROPHE_WALL =
+  "<html><body><p>Confirm you\u2019re human to continue.</p></body></html>";
+
+// Precision guard: a clean article on a site with a page-wide search form and
+// a script bundle that mentions captcha words in its body. The bundle body must
+// be dropped by normalization, so the form alone is not enough to flag.
+const CLEAN_ARTICLE_WITH_FORM_AND_SCRIPT = `<html><head><script>var tpl = "captcha blocked challenge-platform";</script></head><body>
+<form action="/search"><input type="text" name="q"></form>
+<article><h1>Surface code</h1><p>The surface code is a topological quantum error correcting code with a threshold around 11%.</p></article></body></html>`;
+
+check(
+  "reported wall markdown flags",
+  detectGuard(REPORTED_WALL_MARKDOWN).guarded === true,
+  JSON.stringify(detectGuard(REPORTED_WALL_MARKDOWN))
+);
+check(
+  "reported wall markdown kind",
+  detectGuard(REPORTED_WALL_MARKDOWN).kind === "bot-wall"
+);
+check(
+  "cloudflare unicode ellipsis title flags",
+  detectGuard(CLOUDFLARE_ELLIPSIS).guarded === true,
+  JSON.stringify(detectGuard(CLOUDFLARE_ELLIPSIS))
+);
+check("cloudflare unicode ellipsis kind", detectGuard(CLOUDFLARE_ELLIPSIS).kind === "cloudflare");
+check(
+  "curly apostrophe challenge copy flags",
+  detectGuard(CURLY_APOSTROPHE_WALL).guarded === true,
+  JSON.stringify(detectGuard(CURLY_APOSTROPHE_WALL))
+);
+check(
+  "script-body noise plus site form stays clean",
+  detectGuard(CLEAN_ARTICLE_WITH_FORM_AND_SCRIPT).guarded === false,
+  JSON.stringify(detectGuard(CLEAN_ARTICLE_WITH_FORM_AND_SCRIPT))
+);
+check(
+  "markdown notice is a prepended blockquote banner",
+  applyGuardNotice("# Wall\n\nbody", "example.com", "cloudflare", "markdown").startsWith(
+    "> [guard: cloudflare host=example.com"
+  )
+);
+check(
+  "plain notice is a prepended bracket line",
+  applyGuardNotice("body", "example.com", "bot-wall", "plain").startsWith(
+    "[guard: bot-wall host=example.com"
+  )
+);
+check(
+  "html notice keeps the existing comment trailer shape",
+  applyGuardNotice("<html></html>", "example.com", "cloudflare", "html") ===
+    "<html></html>\n\n<!-- guard: cloudflare host=example.com -->"
+);
+
+// ── QA hotfix: scan source, probe contract, precision pin ─────────────────
+
+// The whole fix rests on this divergence: the same prose flags as DOM (the
+// form survives) and stays clean once conversion has stripped the form. If
+// this pair ever inverts, the DOM scan has stopped earning its cost.
+const WALL_PROSE_AS_DOM = `<html><body><article><h1>Bot defenses</h1>
+<p>Many sites show a captcha to keep spam down. Getting blocked is annoying
+for legitimate users.</p><form action="/login"><input type="text"></form>
+</article></body></html>`;
+const WALL_PROSE_AS_MARKDOWN = `Many sites show a captcha to keep spam down. Getting blocked is annoying for legitimate users.`;
+
+check(
+  "dom form flags where the converted markdown does not",
+  detectGuard(WALL_PROSE_AS_DOM).guarded === true &&
+    detectGuard(WALL_PROSE_AS_MARKDOWN).guarded === false,
+  JSON.stringify({ dom: detectGuard(WALL_PROSE_AS_DOM), md: detectGuard(WALL_PROSE_AS_MARKDOWN) })
+);
+check(
+  "guard scan source prefers the captured dom",
+  guardScanSource("<form></form>", "plain payload") === "<form></form>"
+);
+check(
+  "guard scan source falls back to the served payload",
+  guardScanSource(undefined, "plain payload") === "plain payload"
+);
+check(
+  "inline notice keeps the probe token on line one",
+  inlineGuardNotice(`MATCH for "x" (https://example.com)\n\n1. excerpt`, "example.com", "cloudflare") ===
+    `MATCH for "x" (https://example.com) [guard: cloudflare host=example.com]\n\n1. excerpt`
+);
+check(
+  "article quoting challenge copy flags (documented precision cost)",
+  detectGuard(`<article><p>To confirm you're human, solve the prompt.</p></article>`).guarded === true
+);
+
+// ── QA hotfix 2: page-scoped verdict, contract-honest notice ──────────────
+
+// The rejection: a host-scoped verdict banked on a cache hit banners clean
+// pages on the same host. The page cache carries its own verdict key, so a
+// verdict recorded for /wall must not resolve for /article.
+pageGuardVerdicts.clear();
+cachePageGuardVerdict("https://example.com/wall|s|markdown", {
+  guarded: true,
+  kind: "cloudflare",
+  signals: ["challenge-platform"],
+});
+check(
+  "page guard verdict is scoped to the page key",
+  pageGuardVerdicts.get("https://example.com/wall|s|markdown")?.guarded === true &&
+    pageGuardVerdicts.get("https://example.com/article|s|markdown") === undefined
+);
+for (let i = 0; i < 1001; i++) {
+  cachePageGuardVerdict(`p${i}`, { guarded: true, kind: "bot-wall", signals: ["t"] });
+}
+check("page guard verdict cache stays bounded", pageGuardVerdicts.size <= 1000);
+pageGuardVerdicts.clear();
+
+// max_chars stays a hard cap on the probe path too. Previously the probe
+// branch returned before the truncate, so the marker pushed the payload over
+// the caller's cap.
+const PROBE_OVER_CAP = `MATCH for "x" (https://example.com)\n\n${"x".repeat(200)}`;
+check(
+  "attachGuardNotice caps a probe response at max_chars",
+  attachGuardNotice(PROBE_OVER_CAP, "example.com", "cloudflare", {
+    type: "markdown",
+    must_contain: "x",
+    max_chars: 80,
+  }).length < PROBE_OVER_CAP.length
+);
+check(
+  "attachGuardNotice keeps the probe token on line one",
+  attachGuardNotice(`MATCH for "x" (https://example.com)\n\n1. excerpt`, "example.com", "cloudflare", {
+    type: "markdown",
+    must_contain: "x",
+  }).startsWith(`MATCH for "x" (https://example.com) [guard: cloudflare`)
+);
+// An html payload that never became a probe must take the html trailer, not
+// the inline shape. `must_contain` alone is not proof a probe was computed.
+check(
+  "attachGuardNotice uses the html trailer for a non-probe html payload",
+  attachGuardNotice(`<!DOCTYPE html><html></html>`, "example.com", "cloudflare", {
+    type: "html",
+    must_contain: "x",
+  }) === `<!DOCTYPE html><html></html>\n\n<!-- guard: cloudflare host=example.com -->`
+);
+
+// ── Code review postfix: pdf cap exemption, linear script strip ───────────
+
+// `pdf` never applies max_chars (fetchWebInner returns the extractor text
+// untruncated), so a guard notice must not shorten it either.
+const PDF_BODY = "x".repeat(200);
+const pdfNoticed = attachGuardNotice(PDF_BODY, "example.com", "bot-wall", {
+  type: "pdf",
+  max_chars: 40,
+});
+check(
+  "attachGuardNotice never truncates a pdf payload",
+  pdfNoticed.startsWith("[guard: bot-wall host=example.com") && pdfNoticed.includes(PDF_BODY)
+);
+
+// An unclosed `<script>` swallows the rest of the document when HTML-parsed, so
+// its body must not contribute weak words. The old per-tag lazy pattern kept
+// the body in the scan AND rescanned to end-of-string from every unclosed
+// opening tag, which is quadratic inside the 400k window.
+const UNCLOSED_SCRIPT_BODY = `<html><body><p>Surface code notes.</p><script>var a = "captcha blocked forbidden";`;
+check(
+  "unclosed script body is dropped from the scan",
+  detectGuard(UNCLOSED_SCRIPT_BODY).guarded === false,
+  JSON.stringify(detectGuard(UNCLOSED_SCRIPT_BODY))
+);
+
 // ── Quarantine allowlist ─────────────────────────────────────────────────

 check("quarantine refuses /", quarantineProfileDir("/") === null);
```
<!-- END_GIT_DIFF -->
