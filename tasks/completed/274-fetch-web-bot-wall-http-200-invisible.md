# Task 274: Fetch web bot wall inside HTTP 200 invisible to markdown/plain callers

**File:** `tasks/completed/274-fetch-web-bot-wall-http-200-invisible.md`
**Source:** manager
**Type:** bug
**Status:** closed
**Finished:** 2026-11-30T07:10:46Z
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
**Factual Git Diff:** Stored in Commit Hash: `c1eec8142d8eb8470d8b650621af1553cca26bc8`
<!-- END_GIT_DIFF -->
