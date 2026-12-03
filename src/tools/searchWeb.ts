// Sibling Docs: src/tools/README.md | Decisions: src/tools/DECISIONS.md
import { load } from "cheerio";
import axios from "axios";
import { browshManager, BROWSH_QUEUE_TIMEOUT_MS, type QueueWaitHooks } from "../browshManager.js";
import { assertSafeUrl } from "../ssrf.js";
import { FetchError, createDeadlineError, isDeadlineHitError } from "../errors.js";
import { TtlCache } from "../cache.js";
import {
  DeadlineBudget,
  CHEAP_FALLBACK_MIN_MS,
  CHEAP_FALLBACK_MAX_MS,
  cheapFallbackSliceMs,
} from "../deadline.js";
import { USER_AGENT } from "../version.js";
import { fetchWeb } from "./fetchWeb.js";

/**
 * True when another caller already holds or waits for the single render slot.
 * Best-effort phases (currently enrichment) shed themselves when the queue is
 * loaded, so a search cannot inflate the very backlog that times it out. This
 * is a load-shedding signal, never a correctness gate: the organic result set
 * is returned intact without enrichment.
 */
export function isQueueLoaded(pressure: { busy: boolean; pending: number }): boolean {
  return pressure.busy || pressure.pending > 0;
}

export function browserQueueLoaded(): boolean {
  return isQueueLoaded(browshManager.queuePressure);
}

/**
 * Pure precedence rule for an empty merged result under a deadline.
 * Exported for tests. Returns true only when the global deadline fired
 * (signal aborted) AND nothing usable was collected — this is a
 * deadline.hit, never an ordinary empty result.
 */
export function isEmptyResultDeadline(
  aborted: boolean,
  mergedCount: number,
  hasInstantAnswer: boolean,
  deadlineMs?: number
): boolean {
  return !!deadlineMs && aborted && mergedCount === 0 && !hasInstantAnswer;
}

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
  /** UTC epoch milliseconds when this result set was fetched (staleness signal). */
  fetched_at: number;
}

/** Total wall-clock budget for the enrichment phase (ms). Overridable via ENRICH_BUDGET_MS. */
export const ENRICH_BUDGET_MS = intEnvOrDefault(process.env.ENRICH_BUDGET_MS, 180_000);

/**
 * Parse an integer env var with a fallback. Unlike `Number(...)` this rejects
 * NaN, so a typo like `SEARCH_DEADLINE_MS=9e5s` cannot produce a NaN budget —
 * which would make `setTimeout(fn, NaN)` fire in ~1 ms and abort every search
 * instantly.
 */
function intEnvOrDefault(raw: string | undefined, fallback: number): number {
  const n = Number.parseInt(raw ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * Default wall-clock budget for one search when the caller sets no deadline.
 * A search always ends in results or an honest `deadline.hit` — never an
 * unbounded hang. Overridable via SEARCH_DEADLINE_MS.
 *
 * MUST exceed `BROWSH_QUEUE_TIMEOUT_MS` + `BROWSH_REQUEST_TIMEOUT_MS` (the
 * worst wait a single render can face before it even starts): a budget below
 * that can only ever abort renders that were still legitimately queued, which
 * is the failure this whole ladder exists to prevent.
 */
const DEFAULT_SEARCH_DEADLINE_MS = intEnvOrDefault(process.env.SEARCH_DEADLINE_MS, 900_000);

/** Hard ceiling for the search budget — matches the `deadline_ms` schema cap. */
export const MAX_SEARCH_DEADLINE_MS = 1_800_000;

/**
 * Engine ids in tier order. The blocked-engine breaker keys on these ids.
 */
const ENGINE_IDS = ["google", "startpage", "brave", "mojeek", "bing", "ddg"] as const;

/**
 * Engines that answered with a bot-block page are remembered for a short TTL
 * so a known-dead engine stops costing a render on every search. The render
 * mutex serializes all engines, so a blocked tier is pure latency: two dead
 * tiers per query doubled the wall clock of every search.
 */
const blockedEngines = new TtlCache<string, true>(
  Number(process.env.SEARCH_BLOCKED_ENGINE_TTL_MS) || 600_000
);
const blockedAt = new Map<string, number>();

/**
 * Resolves the wall-clock budget for one search. An explicit `deadline_ms`
 * wins; otherwise the default applies, so the tool never runs unbounded.
 */
export function resolveSearchDeadline(deadlineMs?: number): number {
  const requested =
    deadlineMs !== undefined && deadlineMs > 0 ? deadlineMs : DEFAULT_SEARCH_DEADLINE_MS;
  return Math.max(500, Math.min(MAX_SEARCH_DEADLINE_MS, requested));
}

/**
 * True when the engine is remembered as blocked AND the breaker is allowed to
 * act. The breaker may only skip an engine while another candidate is not
 * known-blocked, so it can never turn a working search into an empty one.
 */
export function isEngineSkipped(id: string, breakerArmed: boolean): boolean {
  if (!breakerArmed) return false;
  if (blockedEngines.get(id) !== true) return false;
  return !shouldReprobeEngine(id);
}

/** Records that an engine answered with a bot-block page. */
export function markEngineBlocked(id: string): void {
  blockedEngines.set(id, true);
  blockedAt.set(id, Date.now());
}

/**
 * Resolve blocked-engine TTL from env or default 600000.
 */
export function getBlockedEngineTtlMs(): number {
  const n = Number(process.env.SEARCH_BLOCKED_ENGINE_TTL_MS);
  return Number.isFinite(n) && n > 0 ? n : 600_000;
}

/**
 * True when a blocked engine aged past half TTL and deserves a lightweight reprobe.
 */
export function shouldReprobeEngine(id: string, now: number = Date.now()): boolean {
  if (blockedEngines.get(id) !== true) return false;
  const at = blockedAt.get(id);
  if (at === undefined) return true;
  const ttl = getBlockedEngineTtlMs();
  return now - at >= Math.floor(ttl / 2);
}

/**
 * Forget a blocked engine and its timestamp.
 */
export function unblockEngine(id: string): void {
  blockedEngines.delete(id);
  blockedAt.delete(id);
}

/**
 * True when the breaker may act: at least one candidate engine is not
 * remembered as blocked. When this is false no engine is skipped at all, so
 * the breaker can never turn a working search into an empty one.
 */
export function isBreakerArmed(ids: readonly string[] = ENGINE_IDS): boolean {
  return ids.some((id) => !blockedEngines.get(id));
}

/** Clears the remembered blocked engines (test seam). */
export function resetBlockedEngines(): void {
  blockedEngines.clear();
  blockedAt.clear();
}

// Per-engine outcome tracking for flaky-skip.
const engineStats = new Map<string, { success: number; failure: number; consecutiveFailures: number; lastFailureAt: number }>();

export type EngineOutcomeReason = "capped" | "blocked" | "empty" | "throw" | "success";

/**
 * Record one engine attempt for flaky detection.
 *
 * Only `capped` renders count toward flaky: a slow engine that ran out of its
 * cap is the only case worth excluding. `blocked` goes to the blocked-engine
 * breaker, `empty` is a genuine zero-result answer, and `throw` is a transport
 * error — none of them imply the engine is flaky.
 */
export function recordEngineOutcome(id: string, reason: EngineOutcomeReason): void {
  let s = engineStats.get(id);
  if (!s) {
    s = { success: 0, failure: 0, consecutiveFailures: 0, lastFailureAt: 0 };
    engineStats.set(id, s);
  }
  if (reason === "capped") {
    s.failure++;
    s.consecutiveFailures++;
    s.lastFailureAt = Date.now();
  } else {
    if (reason === "success" || reason === "empty") {
      s.success++;
    }
    s.consecutiveFailures = 0;
  }
}

/**
 * Resolve flaky-skip TTL from env or default 600000.
 */
export function getFlakySkipTtlMs(): number {
  const n = Number(process.env.SEARCH_FLAKY_SKIP_TTL_MS);
  return Number.isFinite(n) && n > 0 ? n : 120_000;
}

/**
 * True when an engine capped 5 times in a row and TTL has not expired.
 */
export function isFlakySkipped(id: string, now: number = Date.now()): boolean {
  const s = engineStats.get(id);
  if (!s) return false;
  if (s.consecutiveFailures < 5) return false;
  // TTL expiry: a flaky skip only lasts SEARCH_FLAKY_SKIP_TTL_MS (default 10 min).
  // After that, the engine gets another chance (consecutiveFailures reset).
  const ttl = getFlakySkipTtlMs();
  if (now - s.lastFailureAt >= ttl) {
    s.consecutiveFailures = 0;
    return false;
  }
  return true;
}

/**
 * Clear per-engine stats. Test seam.
 */
export function resetEngineStats(): void {
  engineStats.clear();
}

/**
 * Hard ceiling for one engine render, in milliseconds.
 *
 * A single engine must never consume the whole search budget: a blocked Google
 * that renders for 180 s is the difference between a 15 s search and a hang.
 * 8 s sits well above every measured organic render on this host, so a cap at
 * this value only ever bites on a genuinely slow or walled engine.
 */
export const MAX_ENGINE_CAP_MS = 8_000;

/**
 * Per-engine cap overrides (ms). Mojeek consistently caps at 8000ms; lowering
 * its cap to 5000ms reduces wasted wait time on a consistently slow engine.
 */
export const ENGINE_MAX_CAP_OVERRIDES: Record<string, number> = {
  mojeek: 5_000,
};

/**
 * Resolve per-engine cap with Mojeek override. Falls back to base cap.
 */
export function resolveEngineCapMsForEngine(remainingMs: number, engineId?: string): number {
  const base = resolveEngineCapMs(remainingMs);
  if (!engineId) return base;
  const override = ENGINE_MAX_CAP_OVERRIDES[engineId];
  if (override === undefined) return base;
  return Math.min(base, override);
}

/**
 * Below this remaining-budget value no render is worth starting.
 *
 * A render that is given less than this cannot realistically return a DOM
 * before the cap fires, so paying for it only delays the cheap HTTP fallback
 * that could still answer. The 1.5 s floor matches the smallest budget the
 * schema accepts in practice (`deadline_ms: 1500`), where the fallback is
 * already the path that wins.
 */
export const MIN_USEFUL_RENDER_MS = 1_500;

/**
 * How many distinct engines must return the same URL before the pool may stop.
 *
 * Two engines agreeing is the consensus signal this pool exists to produce.
 * One engine alone is not agreement, so the pool keeps looking for a second.
 */
export const EARLY_EXIT_MIN_AGREEMENT = 2;

/**
 * Per-engine render cap: half the remaining budget, clamped to the hard ceiling.
 *
 * The halving is load-bearing arithmetic, not tuning. Each render is charged at
 * most `floor(remaining / 2)`, so the budget left after it is at least
 * `remaining - remaining / 2`. Charged work therefore telescopes inside the
 * original budget no matter how many tiers run, which is what bounds total wall
 * clock without counting engines anywhere.
 *
 * Returns 0 for a non-finite or non-positive input, which the callers read as
 * "no render is affordable" rather than "cap is infinite".
 */
export function resolveEngineCapMs(remainingMs: number): number {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return 0;
  return Math.max(0, Math.min(Math.floor(remainingMs / 2), MAX_ENGINE_CAP_MS));
}

/**
 * True when the consensus pool has enough to stop early.
 *
 * Exported and pure so the two exit rules are provable without a browser.
 * Exhaustion is not an input: the caller's loop ends naturally when the engine
 * list runs out, so this function answers only "is more rendering pointless?".
 */
export function shouldExitPool(
  uniqueUrls: ReadonlySet<string>,
  maxResults: number,
  agreementCounts: ReadonlyMap<string, number>
): boolean {
  // Enough distinct results to satisfy the caller.
  if (uniqueUrls.size >= Math.max(1, maxResults)) return true;
  // Cross-engine agreement: the consensus signal, satisfied early.
  for (const count of agreementCounts.values()) {
    if (count >= EARLY_EXIT_MIN_AGREEMENT) return true;
  }
  return false;
}

/**
 * True when the cold path should spend its remaining budget on the cheap
 * browser-free fallback instead of returning an empty success.
 *
 * `anyCapped` is the guard that keeps the documented "genuine empty is terminal
 * success []" contract intact: only an engine that ran out of cap time can
 * trigger this, so a real no-results answer still returns [] unchanged.
 */
export function shouldUseCheapFallback(
  anyCapped: boolean,
  mergedCount: number,
  budgetAborted: boolean
): boolean {
  return anyCapped && mergedCount === 0 && !budgetAborted;
}

/**
 * Wraps the browser boot in an in-flight-only single-flight.
 *
 * Cold start is ~31 s and `ensureStarted()` takes no signal, so capped renders
 * arriving together on a cold browser would otherwise each request a boot. This
 * memo collapses concurrent boots into one and clears as soon as it settles, so
 * a later call after a crash still respawns the browser: it dedups work in
 * flight, it never caches the started state.
 *
 * `start` is injectable so the contract is provable without a browser.
 */
let browserStartInFlight: Promise<void> | null = null;

export function ensureBrowserStartedOnce(
  start: () => Promise<void> = () => browshManager.ensureStarted()
): Promise<void> {
  if (!browserStartInFlight) {
    browserStartInFlight = start().finally(() => {
      browserStartInFlight = null;
    });
  }
  return browserStartInFlight;
}

/**
 * Merges the caller's queue-wait hooks with a cap budget's pause/resume.
 *
 * The cap must not tick while the render waits for the single browser slot.
 * Charging that wait to the cap would abort a render that was legitimately
 * queued, which is the starvation defect this task exists to remove. Both the
 * outer hooks and the cap pause are applied, so neither contract is lost.
 */
export function composeCapHooks(
  outer?: QueueWaitHooks,
  cap?: DeadlineBudget | null
): QueueWaitHooks {
  return {
    onQueueWaitStart: () => {
      outer?.onQueueWaitStart?.();
      cap?.pause();
    },
    onQueueWaitEnd: () => {
      cap?.resume();
      outer?.onQueueWaitEnd?.();
    },
  };
}

// Simple in-memory query cache (intent-aware)
const queryCache = new Map<string, { at: number; results: SearchResult[] }>();

function cacheKeyForQuery(q: string, intent: string): string {
  return `${intent}|${q.toLowerCase().replace(/\s+/g, " ").trim()}`;
}

function intentCacheTtl(intent: string, query: string): number {
  const recency = ["latest", "today", "breaking", "recent", "price", "stock", "weather", "2026", "2025"];
  const lc = query.toLowerCase();
  if (recency.some((s) => lc.includes(s))) return 300_000;
  if (intent === "news") return 300_000;
  if (intent === "code") return 900_000;
  return 1_800_000;
}

/**
 * Decodes search-engine redirect wrappers to extract the real destination URL.
 * Handles: DuckDuckGo (`uddg` param), Bing (`u` base64 param), Google (`/url?q=`).
 * Returns the original href if no known pattern matches or decoding fails.
 */
function decodeRedirect(href?: string): string | undefined {
  if (!href) return href;

  // DuckDuckGo: https://duckduckgo.com/l/?uddg=<encoded-url>
  if (href.includes("duckduckgo.com/l/")) {
    try {
      const u = new URL(href.startsWith("//") ? `https:${href}` : href);
      const target = u.searchParams.get("uddg");
      if (target && /^https?:\/\//i.test(target)) return target;
    } catch { /* fall through */ }
    return href;
  }

  // Bing: https://www.bing.com/ck/a?...&u=<base64url>...
  if (href.includes("bing.com/ck/a")) {
    try {
      const u = new URL(href);
      const encoded = u.searchParams.get("u");
      if (encoded) {
        // Bing prefixes the base64 payload with a 2-byte version tag (e.g. "a1").
        // Strip it before decoding so the result is a clean URL.
        const raw = encoded.length > 2 && !encoded.startsWith("http") ? encoded.slice(2) : encoded;
        // Bing uses URL-safe base64 (no padding, - instead of +, _ instead of /)
        const std = raw.replace(/-/g, "+").replace(/_/g, "/");
        const padded = std + "=".repeat((4 - (std.length % 4)) % 4);
        const decoded = Buffer.from(padded, "base64").toString("utf-8");
        if (/^https?:\/\//i.test(decoded)) return decoded;
      }
    } catch { /* fall through */ }
    return href;
  }

  // Google: https://www.google.com/url?q=<encoded-url>&... or root-relative /url?q=<encoded-url>...
  if (href.includes("google.com/url") || href.startsWith("/url?")) {
    try {
      const u = new URL(href, "https://www.google.com");
      const target = u.searchParams.get("q") || u.searchParams.get("url");
      if (target && /^https?:\/\//i.test(target)) return target;
    } catch { /* fall through */ }
    return href;
  }

  return href;
}

function absolute(href: string | undefined, base: string): string | null {
  if (!href) return null;
  try {
    return new URL(href, base).toString();
  } catch {
    return null;
  }
}

/**
 * Deny-list for non-organic URLs (learned from google-sr modular parsers and
 * serp-parser organic-only rule). Rendered Browsh DOM mixes nav, ads, footer,
 * consent and related-search anchors with results — accept an anchor only when
 * its URL survives this filter.
 */
function isDeniedResultUrl(abs: string): boolean {
  let u: URL;
  try {
    u = new URL(abs);
  } catch {
    return true;
  }
  const host = u.hostname.toLowerCase();
  const path = u.pathname.toLowerCase();
  // Share-intent and ad hosts (full-URL signals, host-aware).
  if (host.includes("facebook.com") && abs.toLowerCase().includes("/sharer")) return true;
  if (host.includes("twitter.com") && abs.toLowerCase().includes("/intent")) return true;
  if (host.includes("linkedin.com") && abs.toLowerCase().includes("/share")) return true;
  if (host.startsWith("ads.") || path.includes("/ads/") || path.includes("/aclk")) return true;
  // Engine-internal search/consent/account paths only — docs on the same
  // domain (e.g. brave.com/download, support.google.com) must survive.
  if (host.includes("search.brave.com")) return true;
  if (host.includes("mojeek.com") && (path.startsWith("/search") || path.includes("/preferences"))) return true;
  if (
    host.includes("google.") &&
    (path.startsWith("/search") ||
      path.startsWith("/preferences") ||
      path.startsWith("/advanced_search") ||
      path.startsWith("/sorry") ||
      path.startsWith("/accounts") ||
      path === "/")
  )
    return true;
  if (host.includes("startpage.com") && path.startsWith("/sp/search")) return true;
  // Generic account/consent/login paths on any host — segment-aware so
  // content paths like /login-guide survive while /login still drops.
  const firstSeg = path.split("?")[0].split("#")[0].split("/").filter(Boolean)[0] ?? "";
  if (
    firstSeg === "login" ||
    firstSeg === "signup" ||
    firstSeg === "account" ||
    firstSeg === "consent" ||
    firstSeg === "settings" ||
    firstSeg === "preferences"
  )
    return true;
  return false;
}

/**
 * Lightweight query-relevance guard. Requires token overlap between the query
 * and title + snippet + URL text. Prevents nav/ad/footer garbage from passing
 * through merge when selectors drift. Synthetic Instant Answer (empty URL) is
 * always exempt. Tokenization is Unicode-aware (Letter + Number, `u` flag) so
 * Persian/Arabic/Cyrillic/CJK queries yield tokens instead of slipping through
 * the genuinely-empty exemption. CJK queries yielding zero tokens stay exempt
 * (locked by test).
 */
export function passesRelevanceGuard(
  title: string,
  snippet: string,
  url: string,
  query: string
): boolean {
  if (!url) return true;
  const toks = (query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 2);
  if (toks.length === 0) return true;
  const hay = `${title} ${snippet} ${url}`.toLowerCase();
  const hits = toks.filter((t) => hay.includes(t)).length;
  if (toks.length <= 3) return hits >= 1;
  return hits / toks.length >= 0.3;
}

/** Google search URL (10 results per page, start param). Attempted first; often robot-blocked. */
function googleSearchUrl(query: string, page: number): string {
  const start = (page - 1) * 10;
  return `https://www.google.com/search?q=${encodeURIComponent(query)}&num=10&start=${start}`;
}

/** Startpage search URL (Google-quality proxy, 10 results per page). */
function startpageSearchUrl(query: string, page: number): string {
  return `https://www.startpage.com/sp/search?query=${encodeURIComponent(query)}&page=${page}`;
}

/** DuckDuckGo HTML URL for a given result page (20 results per page). */
function ddgSearchUrl(query: string, page: number): string {
  const s = (page - 1) * 20;
  return `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}&s=${s}`;
}

/** Bing search URL for a given result page (10 results per page). */
function bingSearchUrl(query: string, page: number): string {
  const first = (page - 1) * 10 + 1;
  return `https://www.bing.com/search?q=${encodeURIComponent(query)}&first=${first}&count=10`;
}

/** Brave search URL (10 results per page, offset param). */
function braveSearchUrl(query: string, page: number): string {
  const offset = (page - 1) * 10;
  return `https://search.brave.com/search?q=${encodeURIComponent(query)}&offset=${offset}`;
}

/** Mojeek search URL */
function mojeekSearchUrl(query: string, page: number): string {
  const s = (page - 1) * 10 + 1;
  return `https://www.mojeek.com/search?q=${encodeURIComponent(query)}&s=${s}`;
}

/** Parses DuckDuckGo HTML (html.duckduckgo.com) results. */
function parseDuckDuckGo(html: string, baseUrl: string): SearchResult[] {
  const $ = load(html);
  const results: SearchResult[] = [];
  $(".result").each((_, el) => {
    const link = $(el).find(".result__a").first();
    const snippet = $(el).find(".result__snippet").first().text().trim();
    const href = decodeRedirect(link.attr("href"));
    const abs = absolute(href, baseUrl);
    if (!abs) return;
    results.push({ title: link.text().trim() || abs, url: abs, snippet, fetched_at: 0 });
  });
  return results;
}

/** Parses Bing organic results. */
function parseBing(html: string, baseUrl: string): SearchResult[] {
  const $ = load(html);
  const results: SearchResult[] = [];
  $("li.b_algo").each((_, el) => {
    const a = $(el).find("h2 a").first();
    const snippet = $(el).find(".b_caption p, p").first().text().trim();
    const raw = a.attr("href");
    const decoded = decodeRedirect(raw);
    const abs = absolute(decoded, baseUrl);
    if (!abs) return;
    results.push({ title: a.text().trim() || abs, url: abs, snippet, fetched_at: 0 });
  });
  return results;
}

/** Parses Brave search results (best-effort, multiple selectors). */
function parseBrave(html: string, baseUrl: string): SearchResult[] {
  const $ = load(html);
  const results: SearchResult[] = [];
  // Brave uses varied selectors across layouts — try several
  const containers = $(".snippet, .result, [data-type='web'], .card, #results .result");
  if (containers.length > 0) {
    containers.each((_, el) => {
      const a = $(el).find("a").first();
      // Brave may have title in .snippet-title or .result-header
      const title = $(el).find(".snippet-title, .result-header, a").first().text().trim() || a.text().trim();
      const snippet = $(el).find(".snippet-content, .snippet-description, p").first().text().trim();
      const href = a.attr("href");
      const abs = absolute(href, baseUrl);
      if (!abs || !title) return;
      // filter out brave internal + nav/ads/footer (deny-list)
      if (isDeniedResultUrl(abs)) return;
      // require snippet sibling so nav-only anchors never pass (serp-parser rule)
      if (!snippet) return;
      results.push({ title, url: abs, snippet, fetched_at: 0 });
    });
  }
  return results.slice(0, 10);
}

/** Parses Mojeek results. */
function parseMojeek(html: string, baseUrl: string): SearchResult[] {
  const $ = load(html);
  const results: SearchResult[] = [];
  $("ul.results-standard li, .ob, li.obs").each((_, el) => {
    const a = $(el).find("a.obTitle, a.title, h2 a, a").first();
    const title = a.text().trim();
    const snippet = $(el).find("p.s, p.description, .s").first().text().trim();
    const href = a.attr("href");
    const abs = absolute(href, baseUrl);
    if (!abs || !title) return;
    if (isDeniedResultUrl(abs)) return;
    if (!snippet) return;
    results.push({ title, url: abs, snippet, fetched_at: 0 });
  });
  return results.slice(0, 10);
}

/**
 * Detects bot-guard block pages (Google unusual-traffic, Startpage verify,
 * Marginalia bot-activity). Checks page title, headings, and structural
 * CAPTCHA elements, avoiding false positives on organic search snippets.
 */
export function isBlockedPage(html: string): boolean {
  const $ = load(html);
  // Structural challenge signals first: captcha forms and challenge widgets
  // mean block even when stale organic containers linger in the DOM.
  const forms = $('form[action*="Captcha"], form#captcha-form, form[action*="sorry"]');
  if (forms.length > 0) return true;

  const recaptcha = $('[data-sitekey], .g-recaptcha, .cf-turnstile, #captcha-form');
  if (recaptcha.length > 0) return true;

  const hasOrganicResults = $("div.g, div.tF2Cxc, .result, .w-gl__result, li.b_algo, .b_algo").length > 0;

  const title = $("title").text().toLowerCase().trim();
  const h1 = $("h1").text().toLowerCase().trim();

  // Strong title/h1 signals win even over stale organic containers — except
  // genuine SERP titles ("Search: <query>") which legitimately echo block
  // words from the query; those rely on structural signals above.
  const genuineSerpTitle = title.startsWith("search") || title.includes("search results");
  if (!genuineSerpTitle) {
    if (
      title.includes("unusual traffic") ||
      title.includes("verifying your request") ||
      title.includes("aggressive bot activity") ||
      title.includes("robot check") ||
      title.includes("captcha") ||
      title.includes("consent") ||
      title.includes("sorry...") ||
      title.includes("attention required") ||
      h1.includes("unusual traffic") ||
      h1.includes("verifying your request") ||
      h1.includes("aggressive bot activity") ||
      h1.includes("robot check")
    ) {
      return true;
    }
  }

  // Organic results present: genuine results page — snippet text may mention
  // block phrases (false-positive guard for weak text checks; strong title
  // already won above).
  if (hasOrganicResults) return false;

  // Weak whole-HTML substring checks last: snippet/body text may legitimately
  // mention block phrases, so these only decide pages with no organics.
  const l = html.toLowerCase();
  if (
    l.includes("/sorry/index") ||
    l.includes("our systems have detected unusual traffic") ||
    l.includes("please solve this challenge to continue")
  ) {
    return true;
  }

  return false;
}

/** Parses Google organic results (best-effort across layouts). */
export function parseGoogle(html: string, baseUrl: string): SearchResult[] {
  if (isBlockedPage(html)) return [];
  const $ = load(html);
  const results: SearchResult[] = [];
  $("div.g, div.tF2Cxc").each((_, el) => {
    const a = $(el).find("a").first();
    const title = $(el).find("h3").first().text().trim() || a.text().trim();
    const snippet = $(el).find("div.VwiC3b, div.IsZvec, span.st").first().text().trim();
    const href = decodeRedirect(a.attr("href"));
    const abs = absolute(href, baseUrl);
    if (!abs || !title) return;
    if (isDeniedResultUrl(abs)) return;
    results.push({ title, url: abs, snippet, fetched_at: 0 });
  });
  if (results.length === 0) {
    // Narrow rescue: /url?q= links are Google-organic-specific (not generic
    // a[href] sweep), still deny-listed and length-bounded.
    const NAV_TITLES = new Set(["advanced search", "preferences", "settings", "sign in"]);
    $("a[href*='/url?q=']").each((_, el) => {
      const href = decodeRedirect($(el).attr("href"));
      const abs = absolute(href, baseUrl);
      if (!abs || isDeniedResultUrl(abs)) return;
      const title = $(el).text().trim();
      if (NAV_TITLES.has(title.toLowerCase())) return;
      if (title.length < 8 || title.length > 200) return;
      if (results.length < 10) results.push({ title, url: abs, snippet: "", fetched_at: 0 });
    });
  }
  return results.slice(0, 10);
}

/** Parses Startpage results (Google-quality proxy, best-effort). */
export function parseStartpage(html: string, baseUrl: string): SearchResult[] {
  if (isBlockedPage(html)) return [];
  const $ = load(html);
  const results: SearchResult[] = [];
  $(".result, .w-gl__result, div.result-item").each((_, el) => {
    const a = $(el).find("a.result-title, a.w-gl__result-title, a").first();
    const title = a.text().trim();
    const snippet = $(el).find("p.result-snippet, p.w-gl__description, p").first().text().trim();
    const abs = absolute(a.attr("href"), baseUrl);
    if (!abs || !title) return;
    if (abs.includes("startpage.com")) return;
    results.push({ title, url: abs, snippet, fetched_at: 0 });
  });
  return results.slice(0, 10);
}

// ---------------------------------------------------------------------------
// Verticals (intent-specific, keyless)
// ---------------------------------------------------------------------------

async function fetchWikipediaResults(query: string): Promise<SearchResult[]> {
  try {
    await assertSafeUrl("https://en.wikipedia.org/");
    const res = await axios.get("https://en.wikipedia.org/w/api.php", {
      params: { action: "opensearch", search: query, limit: 5, namespace: 0, format: "json" },
      timeout: 5000,
    });
    const data = res.data as [string, string[], string[], string[]];
    const titles: string[] = data[1] ?? [];
    const snippets: string[] = data[2] ?? [];
    const urls: string[] = data[3] ?? [];
    const out: SearchResult[] = [];
    for (let i = 0; i < titles.length; i++) {
      if (urls[i]) out.push({ title: titles[i] || urls[i], url: urls[i], snippet: snippets[i] ?? "", fetched_at: 0 });
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchGithubResults(query: string): Promise<SearchResult[]> {
  try {
    await assertSafeUrl("https://github.com/");
    // Use HTML search (no API key) — parse repository links
    const url = `https://github.com/search?q=${encodeURIComponent(query)}&type=repositories`;
    await assertSafeUrl(url);
    const res = await axios.get(url, {
      timeout: 6000,
      headers: { "User-Agent": USER_AGENT, Accept: "text/html" },
      maxRedirects: 3,
    });
    const $ = load(String(res.data));
    const out: SearchResult[] = [];
    $("a[href*='/'][data-hydro-click]").each((_, el) => {
      const href = $(el).attr("href");
      if (!href || !/^\/[^/]+\/[^/]+$/.test(href)) return;
      const abs = `https://github.com${href}`;
      const title = $(el).text().trim() || href.slice(1);
      if (out.length < 5) out.push({ title, url: abs, snippet: "GitHub repository", fetched_at: 0 });
    });
    // fallback generic links to github repos
    if (out.length === 0) {
      $("a[href^='https://github.com/']").each((_, el) => {
        const href = $(el).attr("href") ?? "";
        if (out.length >= 3) return;
        if (/^https:\/\/github\.com\/[^/]+\/[^/]+\/?$/.test(href)) {
          const title = $(el).text().trim() || href;
          if (title) out.push({ title: title.slice(0, 80), url: href, snippet: "", fetched_at: 0 });
        }
      });
    }
    return out.slice(0, 5);
  } catch {
    return [];
  }
}

/** Withdrawn/retracted entries must never outrank real papers (word-boundary: keeps "Retractable"). */
const WITHDRAWN_RE = /\bwithdrawn\b|\bretract(?:ed|ion)?s?\b/i;

function scoreArxivResult(title: string, summary: string, query: string): number {
  const t = title.toLowerCase();
  const s = summary.toLowerCase();
  const phrase = query.toLowerCase().replace(/\s+/g, " ").trim();
  const toks = phrase.split(" ").filter((w) => w.length > 1);
  let score = 0;
  if (phrase.length > 2 && t.includes(phrase)) score += 5;
  score += toks.filter((w) => t.includes(w)).length * 2;
  if (phrase.length > 2 && s.includes(phrase)) score += 1;
  score += toks.filter((w) => s.includes(w)).length * 0.2;
  return score;
}

async function fetchArxivResults(query: string): Promise<SearchResult[]> {
  try {
    await assertSafeUrl("http://export.arxiv.org/");
    const res = await axios.get("http://export.arxiv.org/api/query", {
      params: { search_query: `all:${query}`, start: 0, max_results: 10 },
      timeout: 6000,
      responseType: "text",
    });
    const xml = String(res.data);
    const $ = load(xml, { xmlMode: true });
    const scored: Array<{ result: SearchResult; score: number }> = [];
    $("entry").each((_, el) => {
      const title = $(el).find("title").first().text().trim().replace(/\s+/g, " ");
      const url = $(el).find("id").first().text().trim();
      const summary = $(el).find("summary").first().text().trim().replace(/\s+/g, " ").slice(0, 300);
      if (!title || !url) return;
      if (WITHDRAWN_RE.test(`${title} ${summary}`)) return; // drop withdrawn/retracted
      scored.push({
        result: { title, url, snippet: summary, fetched_at: 0 },
        score: scoreArxivResult(title, summary, query),
      });
    });
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 5).map((s) => s.result);
  } catch {
    return [];
  }
}

async function fetchHnResults(query: string): Promise<SearchResult[]> {
  try {
    await assertSafeUrl("https://hn.algolia.com/");
    const res = await axios.get("https://hn.algolia.com/api/v1/search", {
      params: { query, hitsPerPage: 5, tags: "story" },
      timeout: 5000,
    });
    const data = res.data as { hits?: Array<{ title?: string; url?: string; objectID: string; points?: number }> };
    const out: SearchResult[] = [];
    for (const hit of data.hits ?? []) {
      const url = hit.url ?? `https://news.ycombinator.com/item?id=${hit.objectID}`;
      const title = hit.title ?? url;
      out.push({ title, url, snippet: `HN ${hit.points ?? 0} points`, fetched_at: 0 });
    }
    return out;
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Intent
// ---------------------------------------------------------------------------

export type SearchIntent = "auto" | "web" | "code" | "paper" | "news" | "entity";

/**
 * Simplifies an over-constrained query for fallback retries: strips quotes,
 * site: filters, boolean operators and +/- prefixes. Used ONLY when the
 * vertical already returned empty — the original query always runs first.
 */
function simplifyQuery(q: string): string {
  return q
    .replace(/"/g, "")
    .replace(/\bsite:\S+/gi, "")
    .replace(/\b(AND|OR|NOT)\b/gi, " ")
    .split(/\s+/)
    .map((t) => t.replace(/^[+-]/, ""))
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function detectIntent(query: string, forced?: string): SearchIntent {
  if (forced && forced !== "auto") return forced as SearchIntent;
  const q = query.toLowerCase();
  if (q.includes("arxiv") || q.includes("paper") || q.includes("research") || q.includes("citation")) return "paper";
  if (q.includes("github") || q.includes("npm") || q.includes("pypi") || q.includes("code") || q.includes("function") || q.includes("error") || q.includes("stack overflow")) return "code";
  if (q.includes("news") || q.includes("breaking") || q.includes("today") || q.includes("latest")) return "news";
  if (/^(who is|what is|where is|definition of)/i.test(q.trim())) return "entity";
  return "web";
}

// ---------------------------------------------------------------------------
// DuckDuckGo Instant Answer
// ---------------------------------------------------------------------------

/**
 * Fetches the DuckDuckGo Instant Answer ("zero-click") abstract for a query.
 *
 * Fast path: DDG's public JSON API (api.duckduckgo.com) returns a polished
 * abstract for many factual queries with a single cheap request — no browser
 * render needed. The result is a synthetic search result with an empty URL.
 *
 * Graceful degradation: ANY failure returns `null` — the caller simply falls
 * back to organic results. This path is best-effort and must never throw.
 */
async function fetchInstantAnswer(query: string): Promise<string | null> {
  try {
    await assertSafeUrl("https://api.duckduckgo.com/");
    const res = await axios.get<{ AbstractText?: string }>(
      "https://api.duckduckgo.com/",
      {
        params: { q: query, format: "json", no_html: 1, skip_disambig: 1 },
        timeout: 5000,
      }
    );
    const abstract = res.data?.AbstractText?.trim();
    return abstract ? abstract : null;
  } catch {
    return null;
  }
}

/** Outcome of one engine render. */
interface EngineRender {
  /** Organic results parsed from the rendered page. */
  results: SearchResult[];
  /** True when the engine answered with a bot-block page instead of results. */
  blocked: boolean;
  /**
   * True when this render's cap expired before a usable DOM arrived.
   *
   * It is deliberately distinct from `blocked`: a cap expiry is OUR decision to
   * stop waiting, never evidence that the engine walls us out, so it must not
   * touch the blocked-engine breaker. `false` on both a clean render and an
   * ordinary cancellation.
   */
  capped: boolean;
}

/** Injectable collaborators so the cap contract is testable without a browser. */
export interface RenderEngineDeps {
  /** Browser boot. Defaults to the in-flight single-flight memo. */
  ensureStarted?: () => Promise<void>;
  /** One rendered DOM fetch. Defaults to the shared browser manager. */
  fetchDom?: (url: string, signal?: AbortSignal, hooks?: QueueWaitHooks) => Promise<string>;
}

const CAP_FIRED = Symbol("cap-fired");

/**
 * Races `work` against a cap budget, resolving when either settles first.
 *
 * A rejection that lands after the cap already fired is swallowed: the cap
 * decided this render's outcome, so a late boot error is not the caller's
 * concern and must not surface as an unhandled rejection.
 */
function raceWithCap<T>(work: Promise<T>, cap: DeadlineBudget | null): Promise<T | typeof CAP_FIRED> {
  if (!cap) return work;
  return new Promise<T | typeof CAP_FIRED>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      cap.signal.removeEventListener("abort", onAbort);
      fn();
    };
    const onAbort = (): void => finish(() => resolve(CAP_FIRED));
    cap.signal.addEventListener("abort", onAbort, { once: true });
    work.then(
      (value) => finish(() => resolve(value)),
      (e: unknown) => {
        if (cap.signal.aborted) {
          finish(() => resolve(CAP_FIRED));
          return;
        }
        finish(() => reject(e));
      }
    );
  });
}

/**
 * Renders one search engine page and parses its organic results.
 *
 * Two bounds now apply to one engine. The caller's `signal` still cancels the
 * whole search. On top of it, `capMs` gives THIS engine its own deadline, which
 * covers both the browser boot and the render: the boot is raced rather than
 * aborted (ensureStarted takes no signal by contract), so past the cap this
 * render stops waiting while the boot keeps going for the next engine. That is
 * what stops one cold or walled engine from billing the whole search.
 *
 * The cap pauses while the render waits for the single browser slot, because
 * that wait is another caller's work. It never marks an engine blocked: cap
 * expiry is our own time bound, not evidence the engine walls us out. Only a
 * genuine block page reaches `markEngineBlocked`, which keeps the breaker safe.
 */
export async function renderEngine(
  engine: { id: string; url: string; parse: (html: string) => SearchResult[] },
  signal?: AbortSignal,
  hooks?: QueueWaitHooks,
  capMs?: number,
  deps: RenderEngineDeps = {}
): Promise<EngineRender> {
  await assertSafeUrl(engine.url);

  const ensureStarted = deps.ensureStarted ?? (() => ensureBrowserStartedOnce());
  const fetchDom =
    deps.fetchDom ??
    ((url: string, s?: AbortSignal, h?: QueueWaitHooks) => browshManager.fetchDom(url, s, h));

  const hasCap = capMs !== undefined && Number.isFinite(capMs) && capMs > 0;
  const local = new AbortController();
  const onParentAbort = (): void => local.abort();
  if (signal?.aborted) {
    local.abort();
  } else {
    signal?.addEventListener("abort", onParentAbort, { once: true });
  }

  let capped = false;
  // The cap reuses the same queue allowance the outer search budget uses, so
  // its never-paused backstop stays a termination guarantee for a lost resume
  // and can never fire first during a normal, paused queue wait.
  const cap = hasCap
    ? new DeadlineBudget(capMs, {
        queueAllowanceMs: BROWSH_QUEUE_TIMEOUT_MS,
        onExpire: () => {
          capped = true;
          local.abort();
        },
      })
    : null;
  const effectiveHooks = cap ? composeCapHooks(hooks, cap) : hooks;

  try {
    const boot = await raceWithCap(ensureStarted(), cap);
    // Cap fired during boot: report it as capped instead of paying the render.
    if (capped || boot === CAP_FIRED) {
      console.error(`[searchWeb] ${engine.id} capped during browser startup (cap ${capMs}ms)`);
      return { results: [], blocked: false, capped: true };
    }
    const domResult = await raceWithCap(fetchDom(engine.url, local.signal, effectiveHooks), cap);
    if (capped || domResult === CAP_FIRED) {
      console.error(`[searchWeb] ${engine.id} capped after ${capMs}ms`);
      return { results: [], blocked: false, capped: true };
    }
    const dom = domResult;
    if (isBlockedPage(dom)) {
      markEngineBlocked(engine.id);
      return { results: [], blocked: true, capped: false };
    }
    const parsed = engine.parse(dom);
    if (parsed.length > 0) {
      unblockEngine(engine.id);
    }
    return { results: parsed, blocked: false, capped: false };
  } catch (e) {
    // A cap expiry surfaces as a cancellation here; report the cap, not a
    // generic empty, so the caller knows why nothing came back.
    if (capped) {
      console.error(`[searchWeb] ${engine.id} capped after ${capMs}ms`);
      return { results: [], blocked: false, capped: true };
    }
    // An aborted render is not an error — the budget fired, or a sibling
    // engine already won. The signal check also covers a render cancelled
    // while it was queued behind the browser mutex: that path throws a
    // FetchError, not an axios cancellation.
    if (
      axios.isCancel(e) ||
      (axios.isAxiosError(e) && e.code === "ERR_CANCELED") ||
      local.signal.aborted
    ) {
      return { results: [], blocked: false, capped: false };
    }
    throw e;
  } finally {
    signal?.removeEventListener("abort", onParentAbort);
    cap?.dispose();
  }
}

/** One engine candidate in the tier-3 consensus pool. */
export interface EngineSpec {
  id: string;
  url: string;
  parse: (html: string) => SearchResult[];
}

/** Budget and cancellation inputs for one pool run. */
export interface EnginePoolOptions {
  /** The whole search's abort signal. Checked before every render. */
  signal?: AbortSignal;
  /** Queue-wait hooks merged with each engine's cap by `composeCapHooks`. */
  hooks?: QueueWaitHooks;
  /** Remaining search budget in milliseconds, read fresh before each engine. */
  budgetClock: () => number;
  /** Target result count; reaching it is one of the two early-exit rules. */
  maxResults: number;
}

/** What one pool run produced. */
export interface EnginePoolOutcome {
  /** One entry per engine that returned organic results, in render order. */
  sets: SearchResult[][];
  /** True when at least one engine's cap expired. Drives the cold fallback. */
  anyCapped: boolean;
}

/** Signature of the renderer the pool drives; `renderEngine` satisfies it. */
export type EngineRenderer = (
  engine: EngineSpec,
  signal?: AbortSignal,
  hooks?: QueueWaitHooks,
  capMs?: number
) => Promise<EngineRender>;

/**
 * Renders the consensus pool SEQUENTIALLY with a per-engine cap and an early exit.
 *
 * Sequential order is a recorded decision (2.9.3) and is preserved: every render
 * serializes on one browser slot, so a fan-out only stacks queue waiters.
 *
 * Three bounds keep one search bounded end to end:
 * 1. Each engine gets `resolveEngineCapMs(remaining)`, so a hung engine costs at
 *    most half the remaining budget and the rest stays available.
 * 2. The loop stops before the next engine when the cap falls below
 *    `MIN_USEFUL_RENDER_MS`: below that a render cannot finish, and the caller's
 *    cheap fallback is the better use of what is left.
 * 3. It exits early once `maxResults` unique URLs exist or two engines agree.
 *
 * Agreement counts ENGINES, not results: a URL repeated inside one engine's own
 * page must not fake consensus, so each engine's URLs are deduped before the
 * count is incremented.
 */
export async function runEnginePool(
  engines: readonly EngineSpec[],
  render: EngineRenderer,
  opts: EnginePoolOptions
): Promise<EnginePoolOutcome> {
  const sets: SearchResult[][] = [];
  const uniqueUrls = new Set<string>();
  const agreementCounts = new Map<string, number>();
  let anyCapped = false;

  for (const engine of engines) {
    // A fired global budget ends the pool immediately; the caller decides
    // between deadline.hit and the cheap fallback.
    if (opts.signal?.aborted) break;

    if (isFlakySkipped(engine.id)) {
      // Breaker guard: never skip if fewer than 2 pool engines would remain runnable.
      const nonSkipped = engines.filter((e) => !isFlakySkipped(e.id)).length;
      if (nonSkipped > 2) {
        console.error(`[searchWeb] skipping flaky ${engine.id}`);
        continue;
      }
    }

    const capMs = resolveEngineCapMsForEngine(opts.budgetClock(), engine.id);
    if (capMs < MIN_USEFUL_RENDER_MS) {
      console.error(
        `[searchWeb] pool stops before ${engine.id}: cap ${capMs}ms < ${MIN_USEFUL_RENDER_MS}ms floor`
      );
      break;
    }

    let outcome: EngineRender;
    try {
      outcome = await render(engine, opts.signal, opts.hooks, capMs);
    } catch (e) {
      if (!axios.isCancel(e) && !(axios.isAxiosError(e) && e.code === "ERR_CANCELED")) {
        console.error(
          `[searchWeb] ${engine.id} attempt failed: ${e instanceof Error ? e.message : String(e)}`
        );
      }
      continue;
    }

    if (outcome.capped) anyCapped = true;
    recordEngineOutcome(
      engine.id,
      outcome.capped ? "capped" : outcome.blocked ? "blocked" : outcome.results.length > 0 ? "success" : "empty"
    );

    if (outcome.results.length > 0) {
      sets.push(outcome.results);
      const seenThisEngine = new Set<string>();
      for (const r of outcome.results) {
        const key = r.url.replace(/\/$/, "");
        uniqueUrls.add(key);
        if (seenThisEngine.has(key)) continue;
        seenThisEngine.add(key);
        agreementCounts.set(key, (agreementCounts.get(key) ?? 0) + 1);
      }
    }

    if (shouldExitPool(uniqueUrls, opts.maxResults, agreementCounts)) {
      console.error(
        `[searchWeb] pool early exit after ${engine.id}: ${uniqueUrls.size} unique of ${opts.maxResults} requested`
      );
      break;
    }
  }

  return { sets, anyCapped };
}

// ---------------------------------------------------------------------------
// Merging — consensus + dedup
// ---------------------------------------------------------------------------

function mergeResults(sets: SearchResult[][]): SearchResult[] {
  const byUrl = new Map<string, { result: SearchResult; count: number; firstIdx: number }>();
  let idx = 0;
  for (const set of sets) {
    for (const r of set) {
      const key = r.url.replace(/\/$/, "");
      const existing = byUrl.get(key);
      if (existing) {
        existing.count++;
        // keep richest snippet
        if (r.snippet.length > existing.result.snippet.length) existing.result.snippet = r.snippet;
      } else {
        byUrl.set(key, { result: { ...r }, count: 1, firstIdx: idx++ });
      }
    }
  }
  const merged = Array.from(byUrl.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return a.firstIdx - b.firstIdx;
  }).map((v) => v.result);
  return merged;
}

// ---------------------------------------------------------------------------
// Cheap browser-free fallback (used ONLY after a deadline.hit with zero data)
// ---------------------------------------------------------------------------

/**
 * Fetches DDG-html + Mojeek pages over plain HTTP (no Browsh) and parses
 * them with the standard organic parsers.
 *
 * The whole call is bounded by ONE total cap, not one cap per request: the
 * first GET gets the cap, the second gets cap minus elapsed, and no request
 * starts when less than the floor remains. Without this, a "hard" deadline of
 * 1500 ms could return after 6.5 s because two 8 s timeouts ran back to back
 * after the budget had already fired.
 *
 * Best-effort: any failure yields whatever the earlier engines produced.
 */
async function fetchCheapFallback(
  query: string,
  max: number,
  totalCapMs: number
): Promise<SearchResult[]> {
  const startedAt = Date.now();
  const jobs: Array<{ url: string; parse: (html: string) => SearchResult[] }> = [
    { url: ddgSearchUrl(query, 1), parse: (html) => parseDuckDuckGo(html, "https://duckduckgo.com/") },
    { url: mojeekSearchUrl(query, 1), parse: (html) => parseMojeek(html, "https://www.mojeek.com/") },
  ];
  const sets: SearchResult[][] = [];
  for (const job of jobs) {
    const remaining = totalCapMs - (Date.now() - startedAt);
    if (remaining < CHEAP_FALLBACK_MIN_MS) break;
    try {
      const response = await axios.get(job.url, {
        timeout: remaining,
        // A fresh signal per request: the search budget signal is already
        // aborted by definition when this fallback runs.
        signal: AbortSignal.timeout(remaining),
        headers: { "User-Agent": USER_AGENT, Accept: "text/html" },
        maxRedirects: 3,
        validateStatus: () => true,
      });
      if (response.status >= 400) continue;
      const parsed = job.parse(String(response.data));
      if (parsed.length > 0) sets.push(parsed);
    } catch {
      // Best effort: a failed cheap probe is not a search failure.
    }
  }
  const now = Date.now();
  const merged = mergeResults(sets);
  return merged.slice(0, max).map((r) => ({ ...r, fetched_at: now }));
}

// ---------------------------------------------------------------------------
// Single-query search (engines + verticals + merge)
// ---------------------------------------------------------------------------

async function searchSingleQuery(
  query: string,
  maxResults: number,
  page: number,
  enrich: boolean,
  intent: SearchIntent,
  deadlineMs: number,
  externalSignal?: AbortSignal,
  hooks?: QueueWaitHooks,
  retried = false,
  budgetClock?: () => number
): Promise<SearchResult[]> {
  const startedAt = Date.now();
  const clock = budgetClock ?? (() => Math.max(0, deadlineMs - (Date.now() - startedAt)));
  const cacheKey = cacheKeyForQuery(query, intent);
  const cached = queryCache.get(cacheKey);
  const ttl = intentCacheTtl(intent, query);
  if (cached && Date.now() - cached.at < ttl) {
    return cached.results.slice(0, maxResults);
  }

  // Tiered engines are defined inline below (Tier 1: Google, Tier 2:
  // Startpage, Tier 3: 4-engine consensus pool) — no concurrent 6-engine fan-out.

  // Verticals per intent (direct axios, no Browsh — friendly APIs)
  const verticalPromises: Promise<SearchResult[]>[] = [];
  if (intent === "code") verticalPromises.push(fetchGithubResults(query));
  else if (intent === "paper") verticalPromises.push(fetchArxivResults(query));
  else if (intent === "news") verticalPromises.push(fetchHnResults(query));
  else if (intent === "entity") verticalPromises.push(fetchWikipediaResults(query));
  // auto may still add entity if query looks factual — but keep simple: only forced intent triggers verticals for now

  // Only the caller's budget gates this query. A per-query timer would start
  // before the render queue and charge queue wait to this search — the exact
  // starvation defect this wiring removes. The outer DeadlineBudget aborts
  // every in-flight render and excludes time spent waiting for the slot.
  const controller = new AbortController();
  const onExternalAbort = (): void => controller.abort();
  if (externalSignal?.aborted) {
    controller.abort();
  } else {
    externalSignal?.addEventListener("abort", onExternalAbort, { once: true });
  }

  // The blocked-engine breaker may only skip an engine while another
  // candidate is not known-blocked, so it can never turn a working search
  // into an empty one.
  const breakerArmed = isBreakerArmed();

  try {
    const engineResults: SearchResult[][] = [];

    // D8: below one useful render there is no budget for the render chain, so
    // the bounded cheap HTTP probe is the only honest option left. This sits
    // AFTER the cache lookup above on purpose: a cached query with a tiny budget
    // still answers from cache instead of paying a probe.
    const entryCapMs = resolveEngineCapMs(clock());
    if (entryCapMs < MIN_USEFUL_RENDER_MS) {
      const remaining = Math.max(0, clock());
      const sliceMs = Math.max(
        CHEAP_FALLBACK_MIN_MS,
        Math.min(Math.floor(remaining), CHEAP_FALLBACK_MAX_MS)
      );
      console.error(
        `[searchWeb] below one render (cap ${entryCapMs}ms < ${MIN_USEFUL_RENDER_MS}ms, remaining ${remaining}ms) — cheap fallback only, ${sliceMs}ms`
      );
      const cheap = await fetchCheapFallback(query, maxResults, sliceMs);
      if (cheap.length > 0) {
        queryCache.set(cacheKey, { at: Date.now(), results: cheap });
        if (queryCache.size > 100) {
          const firstKey = queryCache.keys().next().value;
          if (firstKey) queryCache.delete(firstKey);
        }
      }
      return cheap;
    }

    // 1. Start the direct-HTTP work, but do NOT block the tiers on it.
    //    D6: the Instant Answer probe carries its own 5 s axios timeout and used
    //    to be awaited before any engine, so every cold search paid 5 s of dead
    //    time before the first render. It is awaited after the tiers instead.
    //    The catch is attached here so an early return cannot leave an
    //    unhandled rejection.
    const instantAnswerPromise = fetchInstantAnswer(query).catch(() => null);
    const verticalPromise = Promise.all(verticalPromises)
      .then((arr) => arr.flat())
      .catch(() => [] as SearchResult[]);

    let anyCapped = false;
    const nextCapMs = (): number => resolveEngineCapMs(clock());

    // 2. Tier 1: Google (Primary attempt)
    // If Google succeeds and returns clean results, short-circuit immediately.
    const googleEngine = {
      id: "google",
      url: googleSearchUrl(query, page),
      parse: (html: string) => parseGoogle(html, "https://www.google.com/"),
    };

    try {
      // Half-TTL reprobe: if Google is remembered as blocked but the block has
      // aged past half its TTL, attempt one lightweight probe before skipping.
      if (isEngineSkipped("google", breakerArmed) && shouldReprobeEngine("google")) {
        try {
          const probe = await axios.get("https://www.google.com/", {
            timeout: 4000,
            headers: { "User-Agent": USER_AGENT },
            validateStatus: () => true,
          });
          if (probe.status < 400 && !isBlockedPage(String(probe.data ?? ""))) {
            unblockEngine("google");
            console.error("[searchWeb] reprobe google: clean, unblocked");
          }
        } catch {
          // reprobe failed; keep blocked
        }
      }
      if (isEngineSkipped("google", breakerArmed)) {
        console.error("[searchWeb] skipping tier-1 google: remembered as blocked");
      } else {
        const googleRender = await renderEngine(googleEngine, controller.signal, hooks, nextCapMs());
        if (googleRender.capped) anyCapped = true;
        recordEngineOutcome(
          "google",
          googleRender.capped ? "capped" : googleRender.blocked ? "blocked" : googleRender.results.length > 0 ? "success" : "empty"
        );
        if (googleRender.results.length > 0) {
          engineResults.push(googleRender.results);
        }
      }
    } catch (e) {
      if (!axios.isCancel(e) && !(axios.isAxiosError(e) && e.code === "ERR_CANCELED")) {
        console.error(`[searchWeb] Google attempt failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    // 3. Tier 2: Startpage (Google-quality proxy fallback)
    // If Google was robot-blocked or yielded 0 results, try Startpage.
    if (engineResults.length === 0 && !controller.signal.aborted) {
      const startpageEngine = {
        id: "startpage",
        url: startpageSearchUrl(query, page),
        parse: (html: string) => parseStartpage(html, "https://www.startpage.com/"),
      };
      try {
        if (isEngineSkipped("startpage", breakerArmed) && shouldReprobeEngine("startpage")) {
          try {
            const probe = await axios.get("https://www.startpage.com/", {
              timeout: 4000,
              headers: { "User-Agent": USER_AGENT },
              validateStatus: () => true,
            });
            if (probe.status < 400 && !isBlockedPage(String(probe.data ?? ""))) {
              unblockEngine("startpage");
              console.error("[searchWeb] reprobe startpage: clean, unblocked");
            }
          } catch {
            // reprobe failed; keep blocked
          }
        }
        if (isEngineSkipped("startpage", breakerArmed)) {
          console.error("[searchWeb] skipping tier-2 startpage: remembered as blocked");
        } else {
          const startpageRender = await renderEngine(startpageEngine, controller.signal, hooks, nextCapMs());
          if (startpageRender.capped) anyCapped = true;
          recordEngineOutcome(
            "startpage",
            startpageRender.capped ? "capped" : startpageRender.blocked ? "blocked" : startpageRender.results.length > 0 ? "success" : "empty"
          );
          if (startpageRender.results.length > 0) {
            engineResults.push(startpageRender.results);
          }
        }
      } catch (e) {
        if (!axios.isCancel(e) && !(axios.isAxiosError(e) && e.code === "ERR_CANCELED")) {
          console.error(`[searchWeb] Startpage attempt failed: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    }

    // 4. Tier 3: 4-Engine Consensus pool fallback (Brave, Mojeek, Bing, DDG)
    // Only triggered if both Google and Startpage failed or were blocked. The
    // pool runs SEQUENTIALLY with a per-engine cap and exits early on
    // max_results or two-engine agreement.
    if (engineResults.length === 0 && !controller.signal.aborted) {
      const fallbackEngines: EngineSpec[] = [
        { id: "brave", url: braveSearchUrl(query, page), parse: (html: string) => parseBrave(html, "https://search.brave.com/") },
        { id: "mojeek", url: mojeekSearchUrl(query, page), parse: (html: string) => parseMojeek(html, "https://www.mojeek.com/") },
        { id: "bing", url: bingSearchUrl(query, page), parse: (html: string) => parseBing(html, "https://www.bing.com/") },
        { id: "ddg", url: ddgSearchUrl(query, page), parse: (html: string) => parseDuckDuckGo(html, "https://duckduckgo.com/") },
      ];

      // Skip pool engines the breaker remembers as blocked, but never empty the
      // pool: if every engine is known-blocked, try them all anyway.
      const liveEngines = fallbackEngines.filter(
        (engine) => !isEngineSkipped(engine.id, breakerArmed)
      );
      const poolEngines = liveEngines.length > 0 ? liveEngines : fallbackEngines;

      const pool = await runEnginePool(poolEngines, renderEngine, {
        signal: controller.signal,
        hooks,
        budgetClock: clock,
        maxResults,
      });
      if (pool.anyCapped) anyCapped = true;
      engineResults.push(...pool.sets);
    }

    // The direct-HTTP work is joined here, after the tiers, so it overlapped
    // with rendering instead of delaying it.
    const instantAnswer = await instantAnswerPromise;
    const verticalResults = await verticalPromise;
    if (verticalResults.length > 0) engineResults.push(verticalResults);

    if (engineResults.length === 0 && !instantAnswer) {
      if (isEmptyResultDeadline(controller.signal.aborted, 0, false, deadlineMs)) {
        throw createDeadlineError(`deadline.hit: search timed out after ${deadlineMs}ms (query: ${query})`);
      }
    }

    let merged = mergeResults(engineResults);

    // Relevance guard: drop zero-overlap items before output and cache so a
    // drifted selector cannot pass nav/ads garbage through consensus. An
    // over-strict guard yields honest empty, never garbage.
    if (merged.length > 0) {
      const guarded = merged.filter((r) =>
        passesRelevanceGuard(r.title, r.snippet, r.url, query)
      );
      merged = guarded;
    }

    // D7: every engine we tried ran out of cap time and produced nothing. The
    // browser is not going to answer inside this budget, so spend what is left
    // on the bounded cheap HTTP probe rather than returning an empty success.
    // Gated on `anyCapped`, so a genuine empty result set still returns [].
    if (shouldUseCheapFallback(anyCapped, merged.length, controller.signal.aborted)) {
      const sliceMs = Math.max(
        CHEAP_FALLBACK_MIN_MS,
        Math.min(Math.floor(Math.max(0, clock())), CHEAP_FALLBACK_MAX_MS)
      );
      console.error(
        `[searchWeb] an engine capped and the merge is empty — cheap fallback with ${sliceMs}ms`
      );
      const cheap = await fetchCheapFallback(query, maxResults, sliceMs);
      if (cheap.length > 0) {
        merged = mergeResults([merged, cheap]);
      }
    }

    // D3: the inner deadline abort converts slow engines into fulfilled [].
    // An empty merge under a fired global deadline is deadline.hit — throw
    // the typed error so the outer race runs the cheap fallback instead of
    // resolving a bare [] that is indistinguishable from genuine no-results.
    // Must precede the news/entity simplify-retry (retrying would exceed budget).
    if (isEmptyResultDeadline(controller.signal.aborted, merged.length, !!instantAnswer, deadlineMs)) {
      throw createDeadlineError(`deadline.hit: search timed out after ${deadlineMs}ms (query: ${query})`);
    }

    // Empty-only fallback: brittle vertical queries (long news/entity strings)
    // retry once simplified, then once as plain web. Non-empty first passes
    // are untouched, so the simple-query baseline cannot regress.
    if (merged.length === 0 && !instantAnswer && !retried && (intent === "news" || intent === "entity")) {
      const simple = simplifyQuery(query);
      if (simple && simple.toLowerCase() !== query.toLowerCase().replace(/\s+/g, " ").trim()) {
        return searchSingleQuery(simple, maxResults, page, enrich, "web", deadlineMs, externalSignal, hooks, true, clock);
      }
    }

    // Enrichment: replace the top-3 organic snippets with fetched main-content
    // markdown. Best-effort, sequential, and hard-bounded by a wall-clock budget.
    // The phase is clamped to the remaining search budget and each fetch
    // inherits it, so enrichment can never outlive the search it belongs to.
    if (enrich && merged.length > 0 && !browserQueueLoaded()) {
      const budgetEnd = startedAt + deadlineMs;
      const enrichEnd = Math.min(budgetEnd, Date.now() + ENRICH_BUDGET_MS);
      for (const result of merged.slice(0, 3)) {
        const remaining = enrichEnd - Date.now();
        if (remaining < 1_000) break;
        if (controller.signal.aborted) break;
        try {
          const markdown = await fetchWeb({
            url: result.url,
            type: "markdown",
            max_chars: 1500,
            deadline_ms: remaining,
          });
          result.snippet = markdown.trim();
        } catch (e) {
          console.error(`[searchWeb] Enrichment failed for ${result.url}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    }

    const now = Date.now();
    const results: SearchResult[] = [];
    if (instantAnswer) {
      results.push({ title: "Instant Answer", url: "", snippet: instantAnswer, fetched_at: now });
    }
    for (const r of merged) results.push({ ...r, fetched_at: now });

    const sliced = results.slice(0, maxResults);
    // cache only organic merged (without instant answer timestamp drift)
    queryCache.set(cacheKey, { at: Date.now(), results: sliced });
    // cap cache size
    if (queryCache.size > 100) {
      const firstKey = queryCache.keys().next().value;
      if (firstKey) queryCache.delete(firstKey);
    }
    return sliced;
  } finally {
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}

// ---------------------------------------------------------------------------
// Public entry — now with query_variants, intent, deadline_ms
// ---------------------------------------------------------------------------

/**
 * Searches the web through rendered search engines and returns ranked results.
 * Engines (DDG, Bing, Brave, Mojeek) are rendered one at a time — every render
 * shares the single browser slot — and merged by consensus (cross-engine
 * agreement) + dedup, rather than winner-takes-all.
 * Intent verticals (github, wikipedia, arxiv, hn) are added when intent dictates.
 * Query variants run sequentially and are merged.
 *
 * Every search runs under a work budget: the caller's `deadline_ms`
 * when given, otherwise `SEARCH_DEADLINE_MS` (default 900000 ms). Time spent
 * waiting for the render slot is excluded, a backstop bounds total wall clock,
 * and when the budget expires the in-flight renders are aborted — so a
 * timed-out search stops holding the browser mutex — and the call ends in an
 * honest `deadline.hit`.
 */
export async function searchWeb(
  query: string,
  maxResults = 10,
  page = 1,
  enrich = false,
  queryVariants?: string[],
  intent?: string,
  deadlineMs?: number
): Promise<SearchResult[]> {
  if (!query.trim()) throw new FetchError("Query must be a non-empty string");
  const max = Math.max(1, Math.min(30, maxResults));
  const currentPage = Math.max(1, Math.min(10, page));
  const resolvedIntent = detectIntent(query, intent);

  // Wall-clock budget for the whole search. An explicit `deadline_ms` wins;
  // otherwise the default applies, so a search never runs unbounded.
  const budgetMs = resolveSearchDeadline(deadlineMs);
  const startedAt = Date.now();

  const deadlineError = createDeadlineError(
    `deadline.hit: search timed out after ${budgetMs}ms (query: ${query})`
  );

  // The budget is PAUSED while a render waits for the single browser slot.
  // That wait is another caller's work, so charging it here made six parallel
  // searches fail on each other while only two (cache hits) survived. The
  // backstop timer (budget + the queue's own ceiling) guarantees termination
  // even if a resume is ever lost, so a paused search still cannot hang.
  let rejectOnExpiry: ((reason?: unknown) => void) | null = null;
  const budgetPromise = new Promise<SearchResult[]>((_, reject) => {
    rejectOnExpiry = reject;
  });
  const budget = new DeadlineBudget(budgetMs, {
    queueAllowanceMs: BROWSH_QUEUE_TIMEOUT_MS,
    onExpire: (reason) => {
      console.error(`[searchWeb] ${reason} expiry after ${budgetMs}ms (query: ${query})`);
      rejectOnExpiry?.(deadlineError);
    },
  });
  const queueHooks: QueueWaitHooks = {
    onQueueWaitStart: () => budget.pause(),
    onQueueWaitEnd: () => budget.resume(),
  };

  // Deadline wrapper for the whole operation (honest deadline error, never hang)
  const run = async (): Promise<SearchResult[]> => {
    // Handle query variants: base + up to 2 variants in parallel, merged
    const variants = (queryVariants ?? []).slice(0, 2).map((v) => v.trim()).filter(Boolean);
    const queries = [query, ...variants];

    if (queries.length === 1) {
      return searchSingleQuery(
        query,
        max,
        currentPage,
        enrich,
        resolvedIntent,
        budgetMs,
        budget.signal,
        queueHooks,
        false,
        () => budget.remainingMs()
      );
    }

    // Variants run SEQUENTIALLY, not in parallel. Every render goes through one
    // serialized browser slot, so three parallel variants could queue up to 18
    // renders before any of them finished — the peak backlog that made a
    // multi-variant search miss its deadline. Running one query at a time still
    // merges all variants with dedup, but peak queue pressure scales with one
    // query instead of three. The engine tiers inside a single query remain
    // unchanged, so consensus ranking is preserved.
    //
    // D3: a per-query deadline.hit must propagate (outer race runs the cheap
    // fallback); swallowing it into [] would re-introduce the bare-[] bug.
    const perQueryResults: SearchResult[][] = [];
    for (const q of queries) {
      // A fired global budget must end in deadline.hit, never a bare empty (or
      // silently partial) success. `break` here would merge whatever finished
      // so far and return it as a complete answer, hiding the expiry and
      // skipping the cheap fallback the outer race exists to provide.
      if (budget.expired) {
        throw createDeadlineError(
          `deadline.hit: search timed out after ${budgetMs}ms (query: ${q})`
        );
      }
      try {
        perQueryResults.push(
          await searchSingleQuery(q, max, currentPage, false, resolvedIntent, budgetMs, budget.signal, queueHooks, false, () => budget.remainingMs())
        );
      } catch (e: unknown) {
        if (isDeadlineHitError(e)) throw e;
        perQueryResults.push([] as SearchResult[]);
      }
    }

    // Merge across variants: dedup by URL, keep highest consensus
    const flatMerged = mergeResults(perQueryResults);

    // Enrich after merge if requested (once), clamped to the search budget.
    if (enrich && flatMerged.length > 0 && !browserQueueLoaded()) {
      const budgetEnd = startedAt + budgetMs;
      const enrichEnd = Math.min(budgetEnd, Date.now() + ENRICH_BUDGET_MS);
      for (const result of flatMerged.slice(0, 3)) {
        const remaining = enrichEnd - Date.now();
        if (remaining < 1_000) break;
        try {
          const markdown = await fetchWeb({
            url: result.url,
            type: "markdown",
            max_chars: 1500,
            deadline_ms: remaining,
          });
          result.snippet = markdown.trim();
        } catch { /* ignore */ }
      }
    }

    const now = Date.now();
    for (const r of flatMerged) r.fetched_at = now;
    return flatMerged.slice(0, max);
  };

  try {
    return await Promise.race([run(), budgetPromise]);
  } catch (e) {
    // Deadline with zero data is the worst failure mode: try a cheap
    // browser-free fallback (plain HTTP engine pages) and return whatever
    // it yields as partial results. Only throw when fallback is empty too.
    // The fallback gets ONE bounded slice, so a 1.5 s budget can no longer
    // return after 6.5 s with two 8 s timeouts running past expiry.
    if (!isDeadlineHitError(e)) throw e;
    try {
      const partial = await fetchCheapFallback(query, max, cheapFallbackSliceMs(budgetMs));
      if (partial.length > 0) {
        console.error(`[searchWeb] deadline.hit — returning ${partial.length} cheap-fallback partial results`);
        return partial;
      }
    } catch { /* fall through to original error */ }
    throw e;
  } finally {
    budget.dispose();
  }
}
