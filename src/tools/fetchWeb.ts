// Sibling Docs: src/tools/README.md | Decisions: src/tools/DECISIONS.md
import { browshManager } from "../browshManager.js";
import { html2markdownConvert } from "../html2markdownManager.js";
import { extractPdf } from "./extractPdf.js";
import { assertSafeUrl } from "../ssrf.js";
import { pageCache, cacheKey } from "../cache.js";
import {
  extractMainHtml,
  selectText,
  selectHtml,
  truncate,
  focusFilter,
  extractToc,
  extractSectionHtml,
  probeMustContain,
  findNextUrl,
  stripLinks,
  stripMedia,
  applyOffset,
  hasReadableText,
  isRenderAbortNotice,
  isChromeOnlyMarkdown,
} from "../extract.js";
import { FetchError, createDeadlineError } from "../errors.js";
import { USER_AGENT } from "../version.js";
import {
  detectGuard,
  applyGuardNotice,
  inlineGuardNotice,
  cacheGuardVerdict,
  logGuardFetch,
} from "../guard.js";
import type { GuardKind, GuardVerdict } from "../guard.js";
import axios from "axios";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as crypto from "node:crypto";

export interface FetchWebOptions {
  url: string;
  type: "plain" | "html" | "markdown" | "pdf";
  selector?: string;
  max_chars?: number;
  wait_ms?: number;
  // DonSeTch parity additions (all optional, backwards compatible)
  focus?: string;
  toc?: boolean;
  section?: string;
  must_contain?: string;
  archive?: "auto" | "only" | "off";
  stitch?: boolean;
  // v2.3.1 additional parity
  deadline_ms?: number;
  tier?: "auto" | "1" | "2";
  links?: boolean;
  media?: boolean;
  since_last?: boolean;
  offset?: number;
}

const TYPES = ["plain", "html", "markdown", "pdf"] as const;
const SETTLE_INTERVAL_MS = 700;
const SNIFF_TIMEOUT_MS = 5_000;
/** Budget for the last-resort HEAD status probe on browser-tier renders. */
const STATUS_PROBE_TIMEOUT_MS = 4_000;

/** Safety cap for non-HTML fast-path responses (10 MB). Prevents OOM on
 *  oversized JSON/text payloads. Responses exceeding this are truncated. */
const NON_HTML_MAX_BYTES = 10 * 1024 * 1024;

/**
 * HTML-like Content-Types that warrant full browser rendering.
 * Everything else (JSON, plain text, XML, etc.) is returned raw.
 */
const HTML_CONTENT_TYPES = [
  "text/html",
  "application/xhtml+xml",
  "application/xml",
  "text/xml",
];

/**
 * Result of one render pass: the produced content plus the facts needed to
 * describe an empty extraction honestly (DOM size and the renderer branch).
 */
export interface RenderResult {
  /** Content produced for the requested `type`. */
  content: string;
  /** Char length of the rendered DOM the content came from (0 when the path never fetched one). */
  domChars: number;
  /** Renderer branch label used in the empty-extraction diagnostic. */
  source: string;
  /**
   * Pre-conversion source for bot-guard scanning: the rendered DOM on browser
   * paths, the raw HTTP body on HTTP paths. Omitted only when the produced
   * content is already the richest source available (Browsh terminal text).
   */
  guardScan?: string;
}

/**
 * Per-page guard verdicts, keyed by the exact settleKey'd page cache key.
 *
 * Exists because the host-scoped verdict cache cannot answer the only
 * question a cache hit asks: "was THIS page a wall?" A host verdict answers
 * "has this host ever served a wall?", and applying that to every page on the
 * host is a false positive on clean articles. This map records the verdict
 * under the same key as the page it describes, so the notice a cache hit
 * attaches is exactly the verdict that render produced.
 *
 * Bounded at MAX_PAGE_GUARD_VERDICTS, oldest evicted first; the same cap
 * philosophy as `cacheGuardVerdict`. In-memory only, matching `pageCache`
 * lifetime — a restart drops both together, so there is no stale-verdict
 * window across processes.
 */
export const pageGuardVerdicts = new Map<string, GuardVerdict>();
const MAX_PAGE_GUARD_VERDICTS = 1000;

/**
 * Record a guard verdict under a page cache key.
 *
 * Exported so the scoping contract — page not host — is assertable without a
 * live fetch. The whole point of this cache is the invariant that a verdict
 * keyed for `/wall` does not leak to `/article` on the same host.
 */
export function cachePageGuardVerdict(pageKey: string, verdict: GuardVerdict): void {
  while (pageGuardVerdicts.size >= MAX_PAGE_GUARD_VERDICTS) {
    const oldest = pageGuardVerdicts.keys().next().value;
    if (oldest === undefined) break;
    pageGuardVerdicts.delete(oldest);
  }
  pageGuardVerdicts.set(pageKey, verdict);
}

/**
 * Attach the guard verdict to a payload, honoring BOTH contracts of the fetch:
 * a probe response keeps `MATCH`/`NO-MATCH` on line one, and `max_chars` stays
 * a hard cap for `markdown`/`plain` and probe responses (`html` and `pdf` are exempt).
 *
 * Exported so those two rules are testable without a live fetch.
 *
 * @param out   Served payload; may or may not be a probe response.
 * @param host  Hostname used in the marker text.
 * @param kind  Detected guard kind, used in the marker text.
 * @param opts  The shape/cap contract from the fetch options.
 */
export function attachGuardNotice(
  out: string,
  host: string,
  kind: GuardKind,
  opts: Pick<FetchWebOptions, "type" | "must_contain" | "max_chars">
): string {
  // Probe shape requires BOTH a must_contain request AND a payload that
  // actually begins with the machine token. Checking `must_contain` alone is
  // wrong: `processDomForType` does not compute a probe for `type: "html"`, so
  // an html payload with `must_contain` set still begins with `<!DOCTYPE html>`
  // and an inline note would land inside the DOCTYPE line.
  const isProbe = Boolean(opts.must_contain) && /^(NO-)?MATCH /.test(out);
  const noticed = isProbe
    ? inlineGuardNotice(out, host, kind)
    : applyGuardNotice(out, host, kind, opts.type);
  // Re-truncate after a prepended/inline marker so the cap stays honest —
  // including the probe path, which previously bypassed it. Two types are
  // exempt. `html`: the trailer is appended after the body, and cutting the
  // tail would drop the marker that IS the payload contract. `pdf`: that path
  // never applies `max_chars` at all (`fetchWebInner` returns the extractor
  // text untruncated), so cutting here would silently shorten a payload the
  // caller was promised in full.
  const truncatable = opts.type !== "html" && opts.type !== "pdf";
  return truncatable && opts.max_chars ? truncate(noticed, opts.max_chars) : noticed;
}

/**
 * Out-parameter for the bot-guard scan source.
 *
 * The pipeline knows the DOM (or the raw archive body) at the moment it
 * renders, but the guard pass runs in `fetchWeb` after truncation, transforms
 * and cache writes. One mutable holder threads that source out without
 * rewriting the eight string-returning branches of `fetchWebInner`.
 */
interface GuardScanSink {
  /** Best available pre-conversion source; unset when none is richer. */
  scan?: string;
  /**
   * True when the served payload came straight from the page cache, so no
   * fresh scan source exists for this call. This is the only case where the
   * per-PAGE verdict recorded when the cache was populated is consulted. The
   * per-host verdict is observability only: it never drives a notice.
   */
  fromCache?: boolean;
  /**
   * Page-cache key for the clean, un-transformed payload this fetch is serving.
   *
   * Set on all seven paths that touch the page cache: the PDF cache hit, the
   * fresh PDF extract, `archiveRescue`, `archive=only`, the normal cache hit,
   * the fresh render, and the stitch branch. Absent only when the fetch failed
   * before reaching the cache.
   *
   * The guard pass uses it to read and write a verdict scoped to THIS page,
   * never to the host: a verdict written for `/wall` must not resolve for
   * `/article` on the same host.
   */
  pageKey?: string;
}

/** Stable machine-readable code for a render that produced no usable text. */
export const EMPTY_EXTRACTION_CODE = "empty.extraction";

/**
 * Ceiling for an explicit `deadline_ms` (ms). Mirrors the zod schema cap in
 * `server.ts`, so a value the schema accepts is never silently clamped lower
 * here — that drift is what made a 700 s fetch budget collapse to 600 s.
 */
export const MAX_DEADLINE_MS = 1_800_000;

/** Context carried into the empty-extraction guard. */
export interface EmptyExtractionContext {
  url: string;
  /** Requested output type: plain | html | markdown | pdf. */
  type: string;
  /** Char length of the rendered DOM (0 when the path never fetched one). */
  domChars: number;
  /** Renderer branch label (e.g. browsh-markdown, archive-snapshot, stitch). */
  source: string;
  /**
   * True only for an unscoped, full-page markdown render. Scoped and collapsed
   * modes (selector, toc, section, focus, must_contain) deliberately return a
   * short slice or verdict, so the chrome-only rule must not apply to them.
   */
  chromeOnlyEligible?: boolean;
}

/**
 * Per-type usability rule for extracted content.
 *
 * - `html`: the payload is markup, so a DOM shell with no visible text is still
 *   content worth serving (callers inspect the shell). Only a blank DOM fails.
 * - every text type (plain/markdown/pdf): whitespace-only output fails, and so
 *   does output with no readable text after markup stripping.
 * - every type: Browsh's own render-abort notice fails. Browsh answers HTTP 200
 *   with that apology as the whole body when it cannot render a page, and the
 *   string is readable prose, so without this check a failed render is served
 *   as the page. See `isRenderAbortNotice`.
 *
 * Pure, so the contract is testable without Browsh or html2markdown.
 */
export function hasUsableExtraction(content: string, type: string): boolean {
  if (content.trim().length === 0) return false;
  // Applies to every type: an abort notice is a failed render regardless of
  // the shape the caller asked for, and serving it as `html` is just as wrong.
  if (isRenderAbortNotice(content)) return false;
  if (type === "html") return true;
  return hasReadableText(content);
}

/**
 * Single empty-extraction guard. Throws a `FetchError` (code
 * `empty.extraction`) when a render produced no usable text, naming the URL,
 * the renderer branch, the rendered DOM size, and the extracted text size.
 *
 * Never returns an error string: a failed extraction is an error, not a
 * success body (AGENTS.md guardrail, DESIGN.md error style).
 */
export function guardEmptyExtraction(content: string, ctx: EmptyExtractionContext): void {
  if (!hasUsableExtraction(content, ctx.type)) {
    throw new FetchError(
      `empty extraction for ${ctx.url} via ${ctx.source} [dom ${ctx.domChars} chars, text ${content.trim().length} chars]`,
      { url: ctx.url, code: EMPTY_EXTRACTION_CODE }
    );
  }
  // Chrome-only markdown: a large application shell that yielded a short
  // banner and little prose. The readability pass "succeeded" in the sense that
  // it produced text, but the text is navigation, so serving it as the page is
  // the same silent failure the guard exists to prevent. Only markdown is
  // measured: `html` is exempt (its payload is markup) and `plain` has no DOM.
  if (ctx.type === "markdown" && ctx.chromeOnlyEligible === true) {
    const contentChars = content.trim().length;
    if (isChromeOnlyMarkdown(content, ctx.domChars)) {
      throw new FetchError(
        `empty extraction for ${ctx.url} via ${ctx.source} [dom ${ctx.domChars} chars, text ${contentChars} chars, chrome-only]`,
        { url: ctx.url, code: EMPTY_EXTRACTION_CODE }
      );
    }
  }
}

/**
 * True only for an unscoped, full-page markdown render — the one case where a
 * short, prose-free body means the readability pass lost the page.
 *
 * `toc` returns an outline, `section` a slice, `focus` a relevance-filtered
 * subset, `must_contain` a MATCH/NO-MATCH verdict, `selector` an explicitly
 * requested element and `stitch` a multi-part article. All of them are short
 * by design, so applying the chrome-only rule to them would reject correct
 * answers.
 */
export function chromeOnlyEligible(opts: {
  type: string;
  selector?: string;
  toc?: boolean;
  section?: string;
  focus?: string;
  must_contain?: string;
  stitch?: boolean;
}): boolean {
  return (
    opts.type === "markdown" &&
    !opts.selector &&
    !opts.toc &&
    !opts.section &&
    !opts.focus &&
    !opts.must_contain &&
    !opts.stitch
  );
}

interface SniffResult {
  contentType: string;
  isHtml: boolean;
  status: number;
}

/**
 * Probe the origin for the content type AND the status code.
 *
 * The previous version let axios throw on 4xx, so it returned null and the
 * render never learned that the page was a 404 — a rendered error page became
 * success content. `validateStatus: () => true` turns a 4xx into data instead
 * of an exception.
 *
 * Returns null ONLY on a transport failure, which is "unknown", not "failed".
 */
export async function sniffContentType(url: string): Promise<SniffResult | null> {
  try {
    // HEAD first: status and headers without downloading the body.
    let res = await axios.head(url, {
      timeout: SNIFF_TIMEOUT_MS,
      maxRedirects: 5,
      validateStatus: () => true,
      // A bare axios UA is what makes a WAF answer 403 in the first place.
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,*/*" },
    });
    // Fall back to GET on ANY HEAD error status: a WAF or CDN commonly answers
    // 403/429 to HEAD while serving GET normally, and trusting that HEAD answer
    // would fail a page that fetches fine. Keep the HEAD answer only when the
    // GET is unreachable at transport level.
    if (res.status >= 400) {
      try {
        res = await axios.get(url, {
          timeout: SNIFF_TIMEOUT_MS,
          maxRedirects: 5,
          responseType: "text",
          validateStatus: () => true,
          signal: AbortSignal.timeout(SNIFF_TIMEOUT_MS),
          headers: { "User-Agent": USER_AGENT, Accept: "text/html,*/*" },
        });
      } catch {
        /* keep the HEAD answer */
      }
    }
    const ct = (res.headers["content-type"] as string ?? "").toLowerCase().split(";")[0].trim();
    return {
      contentType: ct,
      isHtml: HTML_CONTENT_TYPES.some((t) => ct.includes(t)) || ct === "",
      status: res.status,
    };
  } catch {
    return null; // network/SSL/DNS failure — let Browsh handle the error
  }
}

/**
 * Last-resort status probe for renders that skipped the content-type sniff
 * (`tier: "2"` or an enhanced-parameter path).
 *
 * Tri-state on purpose: a HEAD error status falls back to a GET (a WAF often
 * answers 403/429 to HEAD while serving GET normally), and only a transport
 * failure, or a 405/501 that the GET also returns, is "unknown". An unknown
 * must never fail a legitimate page. Only a real error status fails.
 */
export async function probeStatus(url: string): Promise<number | null> {
  try {
    await assertSafeUrl(url);
    const res = await axios.head(url, {
      timeout: STATUS_PROBE_TIMEOUT_MS,
      maxRedirects: 5,
      validateStatus: () => true,
      signal: AbortSignal.timeout(STATUS_PROBE_TIMEOUT_MS),
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,*/*" },
    });
    let status = res.status;
    // Same HEAD-vs-GET mismatch as the sniff: a HEAD-only 403 must not fail a
    // page whose GET succeeds.
    if (status >= 400) {
      try {
        const get = await axios.get(url, {
          timeout: STATUS_PROBE_TIMEOUT_MS,
          maxRedirects: 5,
          responseType: "text",
          validateStatus: () => true,
          signal: AbortSignal.timeout(STATUS_PROBE_TIMEOUT_MS),
          headers: { "User-Agent": USER_AGENT, Accept: "text/html,*/*" },
        });
        status = get.status;
      } catch {
        /* keep the HEAD answer */
      }
    }
    if (status === 405 || status === 501) return null;
    return status;
  } catch {
    return null;
  }
}

const BOT_GUARD_STATUSES = new Set([401, 403, 429]);

/**
 * Error statuses that usually mean "bot check", not "gone". A WAF or CDN
 * answers 401/403/429 to a plain HTTP client while serving the real browser
 * Browsh runs, so hard-failing those would break a page the browser tier
 * exists to render.
 *
 * Pure and exported: the exemption is a contract, so it is asserted directly.
 * Only a status the browser can actually render HTML for is exempt — a JSON
 * 403 still fails, as do 404 and every 5xx.
 */
export function isRenderableErrorStatus(status: number, willRenderHtml: boolean): boolean {
  if (status < 400) return false;
  return willRenderHtml && BOT_GUARD_STATUSES.has(status);
}

/**
 * Resolve the real HTTP status before any browser work.
 *
 * Browsh renders the BODY of a 404 with HTTP 200, so before its render starts
 * the status must be known and validated: a 404/5xx page is a failed fetch,
 * never `ok: true`. The auto tier reuses the content-type sniff; tier 2 (which
 * skips the sniff by contract) uses a tri-state HEAD probe. Bot-guard statuses
 * on an HTML response proceed to the browser so `detectGuard` can report them.
 */
export async function preflightStatus(opts: FetchWebOptions): Promise<SniffResult | null> {
  const { url, tier } = opts;
  const tierMode = tier ?? "auto";
  if (tierMode === "2") {
    const status = await probeStatus(url);
    if (status !== null && status >= 400 && !isRenderableErrorStatus(status, true)) {
      throw new FetchError(`Request failed with status ${status}`, { statusCode: status, url });
    }
    return null;
  }
  const sniff = await sniffContentType(url);
  if (sniff && sniff.status >= 400) {
    const willRenderHtml = tierMode !== "1" && sniff.isHtml;
    if (!isRenderableErrorStatus(sniff.status, willRenderHtml)) {
      throw new FetchError(
        `HTTP ${sniff.status} from ${url} (Content-Type: ${sniff.contentType})`,
        { statusCode: sniff.status, url }
      );
    }
  }
  return sniff;
}

function validateUrl(url: string): void {
  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    throw new FetchError("URL must start with http:// or https://", { url });
  }
}

// ---------------------------------------------------------------------------
// Archive (Wayback Machine) helpers
// ---------------------------------------------------------------------------

interface WaybackSnapshot {
  html: string;
  timestamp: string;
  url: string;
}

export type WaybackOutcomeKind = "hit" | "no-snapshot" | "snapshot-fetch-failed" | "api-error";

export interface WaybackOutcome {
  kind: WaybackOutcomeKind;
  snapshot?: WaybackSnapshot;
}

/**
 * Pure classifier for the archive.org availability payload. Exported for tests.
 * Returns "hit" only when the API reports an available snapshot URL; the
 * snapshot download itself still happens in fetchWaybackSnapshot.
 */
export function classifyWaybackAvailability(data: unknown): WaybackOutcomeKind {
  const payload = (data as { archived_snapshots?: { closest?: { available: boolean; url: string } }; error?: unknown }) ?? {};
  if (payload.error !== undefined && payload.error !== null) {
    if (typeof payload.error === "object" || typeof payload.error === "string") return "api-error";
  }
  const closest = payload.archived_snapshots?.closest;
  if (!closest?.available || typeof closest.url !== "string" || !closest.url.includes("web.archive.org")) return "no-snapshot";
  return "hit";
}

/**
 * Pure snapshot-body gate. Exported for tests. A downloaded snapshot counts
 * as a hit only when the body is usable (>=200 chars); anything else is
 * "snapshot-fetch-failed" — never "api-error" (transport/HTTP rejections
 * land here via the nested catch in fetchWaybackOutcome).
 */
export function classifySnapshotBody(htmlLength: number): WaybackOutcomeKind {
  return htmlLength >= 200 ? "hit" : "snapshot-fetch-failed";
}

/**
 * Classify a Wayback CDX JSON payload without performing network I/O.
 *
 * A normal response contains a header row followed by at most one data row.
 * An empty response is a genuine miss, while a malformed payload is an API
 * failure that may be retried or surfaced as `api-error`.
 */
export function classifyCdxPayload(data: unknown): WaybackOutcomeKind {
  if (!Array.isArray(data)) return "api-error";
  if (data.length < 2) return "no-snapshot";
  const row: unknown = (data as unknown[])[1];
  if (!Array.isArray(row) || row.length < 2) return "api-error";
  const timestamp = (row as unknown[])[0];
  const original = (row as unknown[])[1];
  if (typeof timestamp !== "string" || typeof original !== "string") return "api-error";
  if (!/^\d{14}$/.test(timestamp)) return "api-error";
  if (!original.startsWith("http://") && !original.startsWith("https://")) return "api-error";
  return "hit";
}

/** Extract the timestamp and original URL from a valid CDX payload. */
export function extractCdxSnapshot(data: unknown): { timestamp: string; original: string } | null {
  if (classifyCdxPayload(data) !== "hit") return null;
  const row = (data as unknown[][])[1] as [string, string];
  return { timestamp: row[0], original: row[1] };
}

/** Download one archive snapshot and preserve the existing body-size gate. */
async function fetchSnapshotByUrl(snapshotUrl: string, timestamp: string): Promise<WaybackSnapshot | null> {
  try {
    await assertSafeUrl(snapshotUrl);
    const snapRes = await axios.get(snapshotUrl, {
      timeout: 15000,
      maxRedirects: 5,
      responseType: "text",
      maxContentLength: 5 * 1024 * 1024,
      headers: { "User-Agent": USER_AGENT },
    });
    const html = String(snapRes.data);
    if (classifySnapshotBody(html.length) !== "hit") {
      console.error(`[fetchWeb] Wayback: snapshot body too small for ${snapshotUrl}`);
      return null;
    }
    return { html, timestamp, url: snapshotUrl };
  } catch (e) {
    console.error(`[fetchWeb] Wayback: snapshot fetch failed for ${snapshotUrl}: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

/** Query CDX for one successful snapshot and download its raw archived body. */
async function fetchCdxSnapshot(originalUrl: string): Promise<{ kind: WaybackOutcomeKind; snapshot?: WaybackSnapshot }> {
  const cdx = `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(originalUrl)}&output=json&limit=1&filter=statuscode:200&fl=timestamp,original`;
  await assertSafeUrl(cdx);
  const res = await axios.get(cdx, { timeout: 8000, maxRedirects: 3, responseType: "json" });
  const kind = classifyCdxPayload(res.data);
  if (kind !== "hit") return { kind };
  const parsed = extractCdxSnapshot(res.data);
  if (!parsed) return { kind: "api-error" };
  const snapshotUrl = `https://web.archive.org/web/${parsed.timestamp}id_/${parsed.original}`;
  const snapshot = await fetchSnapshotByUrl(snapshotUrl, parsed.timestamp);
  if (!snapshot) return { kind: "snapshot-fetch-failed" };
  return { kind: "hit", snapshot };
}

async function fetchWaybackSnapshot(originalUrl: string): Promise<WaybackSnapshot | null> {
  const outcome = await fetchWaybackOutcome(originalUrl);
  return outcome.snapshot ?? null;
}

async function fetchWaybackOutcome(originalUrl: string): Promise<WaybackOutcome> {
  const api = `https://archive.org/wayback/available?url=${encodeURIComponent(originalUrl)}`;
  const fetchAvailability = async (): Promise<{ kind: WaybackOutcomeKind; url?: string; timestamp?: string }> => {
    await assertSafeUrl(api);
    const res = await axios.get(api, { timeout: 7000, maxRedirects: 3 });
    const kind = classifyWaybackAvailability(res.data);
    if (kind !== "hit") return { kind };
    const closest = (res.data as { archived_snapshots: { closest: { url: string; timestamp: string } } }).archived_snapshots.closest;
    return { kind, url: closest.url, timestamp: closest.timestamp };
  };

  let first: { kind: WaybackOutcomeKind; url?: string; timestamp?: string };
  try {
    first = await fetchAvailability();
  } catch (e) {
    console.error(`[fetchWeb] Wayback: availability api-error for ${originalUrl}: ${e instanceof Error ? e.message : String(e)}`);
    first = { kind: "api-error" };
  }

  if (first.kind === "hit" && first.url) {
    const snap = await fetchSnapshotByUrl(first.url, first.timestamp ?? "");
    if (snap) return { kind: "hit", snapshot: snap };
    return { kind: "snapshot-fetch-failed" };
  }
  if (first.kind === "no-snapshot") {
    console.error(`[fetchWeb] Wayback: no snapshot available for ${originalUrl}`);
    return { kind: "no-snapshot" };
  }

  console.error(`[fetchWeb] Wayback: availability api-error for ${originalUrl}, retrying once`);
  let second: { kind: WaybackOutcomeKind; url?: string; timestamp?: string };
  try {
    second = await fetchAvailability();
  } catch (e) {
    console.error(`[fetchWeb] Wayback: api-error retry transport failed for ${originalUrl}: ${e instanceof Error ? e.message : String(e)}`);
    second = { kind: "api-error" };
  }

  if (second.kind === "hit" && second.url) {
    const snap = await fetchSnapshotByUrl(second.url, second.timestamp ?? "");
    if (snap) return { kind: "hit", snapshot: snap };
    return { kind: "snapshot-fetch-failed" };
  }

  try {
    const cdx = await fetchCdxSnapshot(originalUrl);
    if (cdx.kind === "hit" && cdx.snapshot) return { kind: "hit", snapshot: cdx.snapshot };
    if (cdx.kind === "no-snapshot") {
      console.error(`[fetchWeb] Wayback: no snapshot available for ${originalUrl} via CDX`);
      return { kind: "no-snapshot" };
    }
    if (cdx.kind === "snapshot-fetch-failed") return { kind: "snapshot-fetch-failed" };
    console.error(`[fetchWeb] Wayback: CDX api-error for ${originalUrl}`);
    return { kind: "api-error" };
  } catch (e) {
    console.error(`[fetchWeb] Wayback: CDX api-error for ${originalUrl}: ${e instanceof Error ? e.message : String(e)}`);
    return { kind: "api-error" };
  }
}

export function isHardFailure(e: unknown): boolean {
  if (e instanceof FetchError) {
    const msg = e.message.toLowerCase();
    // 4xx/5xx or explicit status code
    if (e.statusCode !== undefined && e.statusCode >= 400) return true;
    if (msg.includes("404") || msg.includes("403") || msg.includes("paywall") || msg.includes("blocked") || msg.includes("failed with status")) return true;
    // network-ish failures are also hard: let archive try
    if (msg.includes("could not resolve") || msg.includes("timeout") || msg.includes("request failed")) return true;
    // Empty extraction is a failed live render, so archive auto may rescue it.
    if (e.code === EMPTY_EXTRACTION_CODE || msg.includes("empty extraction")) return true;
  }
  if (axios.isAxiosError(e) && e.response?.status !== undefined && e.response.status >= 400) return true;
  return false;
}

// ---------------------------------------------------------------------------
// since_last fingerprint store (fetch)
// ---------------------------------------------------------------------------

const FETCH_FP_FILE = path.join(os.tmpdir(), "blowsh-fetch-fingerprints.json");

function loadFetchFingerprints(): Record<string, { hash: string; at: number }> {
  try {
    return JSON.parse(fs.readFileSync(FETCH_FP_FILE, "utf-8")) as Record<string, { hash: string; at: number }>;
  } catch {
    return {};
  }
}
function saveFetchFingerprints(fp: Record<string, { hash: string; at: number }>): void {
  try {
    fs.mkdirSync(path.dirname(FETCH_FP_FILE), { recursive: true });
    fs.writeFileSync(FETCH_FP_FILE, JSON.stringify(fp));
  } catch { /* ignore */ }
}
function hashContent(s: string): string {
  return crypto.createHash("sha256").update(s).digest("hex").slice(0, 16);
}

function handleSinceLast(url: string, content: string, enabled?: boolean): { content: string; changed: boolean } {
  if (!enabled) return { content, changed: true };
  const fps = loadFetchFingerprints();
  const curHash = hashContent(content);
  const prev = fps[url];
  if (prev && prev.hash === curHash) {
    const ageMs = Date.now() - prev.at;
    const ageH = (ageMs / 3600000).toFixed(1);
    return { content: `unchanged since last fetch (${url}, fingerprint ${curHash}, age ${ageH}h)`, changed: false };
  }
  fps[url] = { hash: curHash, at: Date.now() };
  // prune old entries >100
  const keys = Object.keys(fps);
  if (keys.length > 200) {
    const sorted = Object.entries(fps).sort((a, b) => a[1].at - b[1].at);
    for (let i = 0; i < sorted.length - 150; i++) delete fps[sorted[i][0]];
  }
  saveFetchFingerprints(fps);
  if (prev) {
    const header = `> [changed since last fetch — previous fingerprint ${prev.hash}, now ${curHash}]\n\n`;
    return { content: header + content, changed: true };
  }
  saveFetchFingerprints(fps);
  return { content, changed: true };
}

// ---------------------------------------------------------------------------
// DOM → final content processing (toc/section/markdown conversion/focus/probe)
// ---------------------------------------------------------------------------

/**
 * Converts HTML to markdown, retrying once from the full DOM when the
 * readability pass narrowed to an empty shell OR to chrome only, while the DOM
 * still holds readable text. The retry is the fallback the task file asks for
 * before the exit guard fails a page loudly.
 */
async function convertMarkdownWithRetry(
  sourceHtml: string,
  fullDom: string,
  url: string,
  baseLabel: string
): Promise<{ markdown: string; source: string }> {
  let markdown = await html2markdownConvert(sourceHtml, { domain: url });
  const lostContent = (md: string): boolean =>
    !hasUsableExtraction(md, "markdown") || isChromeOnlyMarkdown(md, fullDom.length);
  if (!lostContent(markdown)) return { markdown, source: baseLabel };
  // Readability found no usable text in the narrowed fragment; only a full-DOM
  // retry is justified when the untouched DOM still carries readable text.
  if (!hasReadableText(fullDom)) return { markdown, source: baseLabel };
  markdown = await html2markdownConvert(fullDom, { domain: url });
  return { markdown, source: `${baseLabel}+full-dom-retry` };
}

async function processDomForType(dom: string, url: string, opts: FetchWebOptions): Promise<string> {
  const { type, selector, focus, toc, section, must_contain, links, media } = opts;

  // Selector narrowing: if selector is set, narrow the DOM first
  let sourceHtml: string | null = dom;
  if (selector) {
    const html = selectHtml(dom, selector);
    if (html === null) throw new FetchError(`CSS selector '${selector}' matched nothing`, { url });
    sourceHtml = html;
  }

  // TOC mode — outline only, no body
  if (toc && !section) {
    // use selector-narrowed html if present, else full dom
    const htmlForToc = sourceHtml ?? dom;
    return extractToc(htmlForToc);
  }

  // Section mode — extract single section's markdown/html
  if (section) {
    const htmlForSection = sourceHtml ?? dom;
    const sectionHtml = extractSectionHtml(htmlForSection, section);
    if (sectionHtml === null) {
      throw new FetchError(`Section '${section}' not found (no heading matched)`, { url });
    }
    if (type === "html") return sectionHtml;
    if (type === "plain") {
      // strip tags crudely via cheerio text? reuse selectText logic but we have html
      // For plain section, extract text content
      const { load } = await import("cheerio");
      const $ = load(sectionHtml);
      return $.text().trim();
    }
    // markdown: convert sectionHtml via html2markdown
    let md = await html2markdownConvert(sectionHtml, { domain: url });
    // post-process: focus + probe still apply after section slicing
    if (focus) md = focusFilter(md, focus);
    // links/media handling
    if (links === false) md = stripLinks(md);
    if (media === false) md = stripMedia(md);
    if (must_contain) {
      const probe = probeMustContain(md, must_contain);
      const excerpts = probe.excerpts.length > 0 ? probe.excerpts.map((e, i) => `${i + 1}. ${e}`).join("\n") : "_(no context)_";
      return `${probe.verdict} for "${must_contain}" in section "${section}" (${url})\n\n${excerpts}`;
    }
    return md;
  }

  // Normal per-type handling (no toc/section)
  if (type === "html") {
    // HTML already handled selector above; if no selector return full dom
    if (selector) return sourceHtml as string;
    return dom;
  }

  if (type === "markdown") {
    let htmlForMd: string;
    if (selector) {
      htmlForMd = sourceHtml as string;
    } else {
      htmlForMd = extractMainHtml(sourceHtml ?? dom);
    }
    // No selector: the readability pass may have narrowed to an empty shell,
    // so allow the single full-DOM retry before the exit guard can fail.
    let md: string;
    if (selector) {
      md = await html2markdownConvert(htmlForMd, { domain: url });
    } else {
      md = (await convertMarkdownWithRetry(htmlForMd, dom, url, "browsh-markdown")).markdown;
    }
    if (focus) md = focusFilter(md, focus);
    if (links === false) md = stripLinks(md);
    if (media === false) md = stripMedia(md);
    if (must_contain) {
      const probe = probeMustContain(md, must_contain);
      const excerpts = probe.excerpts.length > 0 ? probe.excerpts.map((e, i) => `${i + 1}. ${e}`).join("\n") : "_(no context)_";
      return `${probe.verdict} for "${must_contain}" (${url})\n\n${excerpts}\n\n[probe collapsed full content (${md.length} chars) to ~${probe.verdict.length + excerpts.length} chars]`;
    }
    return md;
  }

  // plain without selector is handled earlier as Browsh terminal text fast-path,
  // but that path is bypassed when toc/section/focus/must_contain are set.
  // For plain + selector or plain with focus/probe, we extract text via cheerio.
  if (type === "plain") {
    if (selector) {
      const text = selectText(dom, selector);
      if (text === null) throw new FetchError(`CSS selector '${selector}' matched nothing`, { url });
      let out = text;
      if (focus) {
        // for plain, reuse focusFilter on text (split by paragraphs)
        out = focusFilter(out, focus);
      }
      if (links === false) out = stripLinks(out);
      if (media === false) out = stripMedia(out);
      if (must_contain) {
        const probe = probeMustContain(out, must_contain);
        const excerpts = probe.excerpts.length > 0 ? probe.excerpts.map((e, i) => `${i + 1}. ${e}`).join("\n") : "_(no context)_";
        return `${probe.verdict} for "${must_contain}" (${url})\n\n${excerpts}`;
      }
      return out;
    }
    // plain without selector but with focus/probe: we have dom, extract plain text via cheerio
    const { load } = await import("cheerio");
    const $ = load(dom);
    let text = $("body").text().trim();
    if (focus) text = focusFilter(text, focus);
    if (links === false) text = stripLinks(text);
    if (media === false) text = stripMedia(text);
    if (must_contain) {
      const probe = probeMustContain(text, must_contain);
      const excerpts = probe.excerpts.length > 0 ? probe.excerpts.map((e, i) => `${i + 1}. ${e}`).join("\n") : "_(no context)_";
      return `${probe.verdict} for "${must_contain}" (${url})\n\n${excerpts}`;
    }
    return text;
  }

  // Should never reach
  return dom;
}

// ---------------------------------------------------------------------------
// Stitch helper — follow rel=next up to 6 parts
// ---------------------------------------------------------------------------

async function fetchStitchedMarkdown(seedUrl: string, opts: FetchWebOptions, seedDom?: string): Promise<string> {
  const MAX_PARTS = 6;
  const MAX_CHARS = 48_000;
  const parts: string[] = [];
  let currentUrl = seedUrl;
  let currentDom: string | null = seedDom ?? null;
  let totalChars = 0;

  for (let i = 0; i < MAX_PARTS; i++) {
    let dom: string;
    if (currentDom !== null) {
      dom = currentDom;
      currentDom = null;
    } else {
      // fetch next page's dom via Browsh
      dom = await browshManager.fetchDom(currentUrl);
    }

    let htmlForMd: string;
    if (opts.selector) {
      const html = selectHtml(dom, opts.selector);
      if (!html) throw new FetchError(`CSS selector '${opts.selector}' matched nothing`, { url: currentUrl });
      htmlForMd = html;
    } else {
      htmlForMd = extractMainHtml(dom);
    }
    let md = await html2markdownConvert(htmlForMd, { domain: currentUrl });
    // apply focus per-part if requested (saves stitching irrelevant parts)
    if (opts.focus) md = focusFilter(md, opts.focus);
    if (opts.links === false) md = stripLinks(md);
    if (opts.media === false) md = stripMedia(md);

    const withMarker = i === 0 ? md : `\n\n---\n\n*(part ${i + 1})* from ${currentUrl}\n\n${md}`;
    if (totalChars + withMarker.length > MAX_CHARS) {
      const remaining = MAX_CHARS - totalChars;
      if (remaining > 500) parts.push(withMarker.slice(0, remaining) + `\n…[stitched truncated at ${MAX_CHARS} chars]`);
      break;
    }
    parts.push(withMarker);
    totalChars += withMarker.length;

    const next = findNextUrl(dom, currentUrl);
    if (!next) break;
    currentUrl = next;
    // small dwell to respect pacing
    await new Promise((r) => setTimeout(r, 300));
  }

  let stitched = parts.join("\n\n");
  if (opts.must_contain) {
    const probe = probeMustContain(stitched, opts.must_contain);
    const excerpts = probe.excerpts.length > 0 ? probe.excerpts.map((e, idx) => `${idx + 1}. ${e}`).join("\n") : "_(no context)_";
    return `${probe.verdict} for "${opts.must_contain}" (stitched ${parts.length} parts)\n\n${excerpts}`;
  }
  return stitched;
}

// ---------------------------------------------------------------------------
// Public entry - internal logic (deadline wrapper outside)
// ---------------------------------------------------------------------------

/**
 * The shared `archive="auto"` rescue: fetch the nearest Wayback snapshot,
 * render it through the same post-processing as a live page, cache the clean
 * content under the live key, and apply the same read-side transforms.
 *
 * Returns null on a genuine miss (the caller rethrows the original error).
 * Extracted so the preflight-failure path and the render-failure path cannot
 * drift apart: gating the preflight outside this rescue silently retired
 * dead-link resurrection for 404s.
 */
async function archiveRescue(key: string, opts: FetchWebOptions, sink: GuardScanSink): Promise<string | null> {
  const snap = await fetchWaybackSnapshot(opts.url);
  if (!snap) return null;
  // An archived snapshot is raw HTML: it carries the same structural markers a
  // live render would, so it is a valid guard scan source.
  sink.scan = snap.html;
  const rawProcessed = await processArchiveSnapshot(snap, opts);
  pageCache.set(key, rawProcessed);
  sink.pageKey = key;
  let processed = rawProcessed;
  if (opts.offset) processed = applyOffset(processed, opts.offset);
  if (opts.links === false) processed = stripLinks(processed);
  if (opts.media === false) processed = stripMedia(processed);
  if (opts.since_last) {
    const handled = handleSinceLast(opts.url, processed, true);
    processed = handled.content;
  }
  return truncate(processed, opts.max_chars);
}

async function fetchWebInner(opts: FetchWebOptions, sink: GuardScanSink): Promise<string> {
  const { url, type, selector, max_chars, wait_ms, archive, offset, since_last, links, media } = opts;
  validateUrl(url);
  await assertSafeUrl(url);
  if (!TYPES.includes(type)) {
    throw new FetchError("Unknown type; use one of: plain, html, markdown, pdf.", { url });
  }

  // PDF path: no browser, no settle polling, no truncation. Cache the
  // extracted text only (never the raw bytes). Archive ignored for PDFs.
  if (type === "pdf") {
    const pdfKey = cacheKey(url, "pdf");
    const cached = pageCache.get(pdfKey);
    if (cached) {
      // Served from cache: no fresh scan source for the guard pass.
      sink.fromCache = true;
      sink.pageKey = pdfKey;
      let out = cached;
      // offset for PDF text as well?
      if (offset) out = applyOffset(out, offset);
      // since_last for PDFs?
      if (since_last) {
        const handled = handleSinceLast(url, out, true);
        out = handled.content;
      }
      return out;
    }
    const text = await extractPdf(url);
    // PDF text leaves the extractor here; an empty extraction must not be
    // cached or returned as a success.
    guardEmptyExtraction(text, { url, type: "pdf", domChars: 0, source: "pdf-pdftotext" });
    pageCache.set(pdfKey, text);
    sink.pageKey = pdfKey;
    let out = text;
    if (offset) out = applyOffset(out, offset);
    if (since_last) {
      const handled = handleSinceLast(url, out, true);
      out = handled.content;
    }
    return out;
  }

  // archive=only fast path — skip live fetch entirely
  if (archive === "only") {
    const snap = await fetchWaybackSnapshot(url);
    if (!snap) throw new FetchError(`archive.stale: no Wayback snapshot for ${url} [archive=only]`, { url });
    sink.scan = snap.html;
    const rawArchived = await processArchiveSnapshot(snap, opts);
    // Cache clean rendered content BEFORE slicing transforms (offset/since_last/links/media/truncate)
    const archKey = cacheKey(url, `archive-only|${settleKey(opts)}`);
    pageCache.set(archKey, rawArchived);
    sink.pageKey = archKey;
    // Slicing/transforms happen on read path after cache retrieval
    let processed = rawArchived;
    if (offset) processed = applyOffset(processed, offset);
    if (links === false) processed = stripLinks(processed);
    if (media === false) processed = stripMedia(processed);
    if (since_last) {
      const handled = handleSinceLast(url, processed, true);
      processed = handled.content;
    }
    return truncate(processed, max_chars);
  }

  const key = cacheKey(url, settleKey(opts));
  const cached = pageCache.get(key);
  if (cached) {
    // Served from cache: no fresh scan source for the guard pass.
    sink.fromCache = true;
    sink.pageKey = key;
    let out = cached;
    if (offset) out = applyOffset(out, offset);
    if (since_last) {
      const handled = handleSinceLast(url, out, true);
      if (!handled.changed) return handled.content; // collapsed to one-liner, respect max_chars still
      out = handled.content;
    }
    if (links === false) out = stripLinks(out);
    if (media === false) out = stripMedia(out);
    return truncate(out, max_chars);
  }

  // Status must be known before the browser boots: a 404/5xx page is a failed
  // fetch, and rendering it would only cost a browser slot before failing.
  // The failure sits inside the same archive="auto" rescue as the render path:
  // dead-link resurrection is the most common use of archive=auto, so a
  // preflight 404 must still reach Wayback.
  let preflight: SniffResult | null = null;
  try {
    preflight = await preflightStatus(opts);
  } catch (e) {
    if (archive === "auto" && isHardFailure(e)) {
      const rescued = await archiveRescue(key, opts, sink);
      if (rescued !== null) return rescued;
    }
    throw e;
  }

  await browshManager.ensureStarted();

  // stitch is a multi-page flow — bypass normal render polling
  if (opts.stitch && type === "markdown") {
    try {
      const rawStitched = await fetchStitchedMarkdown(url, opts);
      // Stitch bypasses render(): guard it here so a multi-page flow cannot
      // return an empty body as a success either.
      guardEmptyExtraction(rawStitched, { url, type, domChars: 0, source: "stitch" });
      // Cache clean rendered content BEFORE slicing transforms
      pageCache.set(key, rawStitched);
      sink.pageKey = key;
      // Slicing/transforms happen on read path after cache retrieval
      let stitched = rawStitched;
      if (offset) stitched = applyOffset(stitched, offset);
      if (links === false) stitched = stripLinks(stitched);
      if (media === false) stitched = stripMedia(stitched);
      if (since_last) {
        const handled = handleSinceLast(url, stitched, true);
        stitched = handled.content;
      }
      return truncate(stitched, max_chars);
    } catch (e) {
      // Same rescue as every other failure path: one helper, one behaviour, so
      // links/media/offset handling cannot drift between the stitch flow and
      // the render flow.
      if (archive === "auto" && isHardFailure(e)) {
        const rescued = await archiveRescue(key, opts, sink);
        if (rescued !== null) return rescued;
      }
      throw e;
    }
  }

  try {
    const rendered = await render(opts, preflight);
    // The DOM the markdown/plain payload was converted from is the only place a
    // challenge page's structural markers survive. Record it for the guard pass
    // in `fetchWeb`, which runs after truncation and after the cache write.
    if (rendered.guardScan) sink.scan = rendered.guardScan;
    const rawRendered = rendered.content;
    // Cache clean rendered content BEFORE slicing transforms (offset/since_last/links/media/truncate)
    pageCache.set(key, rawRendered);
    sink.pageKey = key;
    // Slicing/transforms happen on read path after cache retrieval
    let result = rawRendered;
    if (offset) result = applyOffset(result, offset);
    if (links === false) result = stripLinks(result);
    if (media === false) result = stripMedia(result);
    if (since_last) {
      const handled = handleSinceLast(url, result, true);
      result = handled.content;
    }
    return truncate(result, max_chars);
  } catch (e) {
    if (archive === "auto" && isHardFailure(e)) {
      const rescued = await archiveRescue(key, opts, sink);
      if (rescued !== null) return rescued;
    }
    throw e;
  }
}

export async function fetchWeb(opts: FetchWebOptions): Promise<string> {
  const startedAt = Date.now();
  const host = hostOf(opts.url);
  try {
    // First-fetch discipline (A2): when the browser path may run, wait for
    // an in-flight boot prewarm instead of racing it. No-op when prewarm
    // never ran. Skipped for tier "1" (HTTP-only) and pdf (never browser).
    // Bypass is airtight: tier "1" throws FetchError on HTTP failure (never
    // falls back to Browsh) and pdf uses extractPdf only — verified by
    // reading the tierMode === "1" branch and the type === "pdf" branch.
    if (opts.tier !== "1" && opts.type !== "pdf") {
      await browshManager.awaitWarmup();
    }
    // Written by the pipeline when it captured a richer source than the final
    // payload (the rendered DOM, or the raw archive snapshot).
    const sink: GuardScanSink = {};
    const out = await fetchWebNoGuard(opts, sink);
    const elapsedMs = Date.now() - startedAt;
    // Advisory-only guard detection on the served slice (never throws,
    // never changes routing). GUARD_DETECT=0 kills detection + trailer.
    if (process.env.GUARD_DETECT === "0") {
      logGuardFetch(host, { guarded: false, kind: null, signals: [] }, elapsedMs);
      return out;
    }
    // Scan the pre-conversion source when one was captured. A markdown or plain
    // payload has dropped the forms, iframes and sitekeys a challenge page is
    // built from, so scanning the converted text alone can never see them.
    const live = detectGuard(guardScanSource(sink.scan, out));
    const withNotice = (kind: GuardKind): string => attachGuardNotice(out, host, kind, opts);
    // A fresh render supersedes any verdict recorded for this page earlier in
    // the process. `pageCache` expires its entries; `pageGuardVerdicts` does
    // not. Without this line a page that flagged once keeps its verdict after
    // the wall is lifted: the clean render writes nothing, and the next cache
    // hit reads the stale verdict and banners clean content — the exact false
    // positive the page-scoped design exists to prevent. A cache hit must NOT
    // clear: that verdict is the only evidence the hit has.
    if (!sink.fromCache && sink.pageKey) pageGuardVerdicts.delete(sink.pageKey);
    if (live.guarded) {
      // Two different audiences, two different keys. The host verdict is
      // observability only: it says "this host has served walls", and is never
      // used to decide whether to banner. The page verdict is the decision,
      // keyed to the exact page this payload came from.
      cacheGuardVerdict(host, live);
      if (sink.pageKey) cachePageGuardVerdict(sink.pageKey, live);
      logGuardFetch(host, live, elapsedMs);
      // Every type carries a visible verdict: the HTML-comment trailer for
      // markup, a prepended banner for markdown/plain, an inline note for a
      // probe. The notice is attached AFTER the cache read, so cached content
      // stays clean and a repeat fetch never accumulates duplicate markers.
      return withNotice(live.kind!);
    }
    // A cache hit has no fresh scan source. The only fallback is the verdict
    // recorded for THIS page when the cache was populated — never the host
    // verdict. A host that flagged any page must not banner clean articles or
    // PDFs on the same host: that is a visible state change between two
    // consecutive fetches of identical clean content.
    if (sink.fromCache && sink.pageKey) {
      const pageVerdict = pageGuardVerdicts.get(sink.pageKey);
      if (pageVerdict?.guarded) {
        logGuardFetch(host, { guarded: true, kind: pageVerdict.kind, signals: ["page-cache"] }, elapsedMs);
        return withNotice(pageVerdict.kind!);
      }
    }
    logGuardFetch(host, live, elapsedMs);
    return out;
  } catch (e) {
    logGuardFetch(host, { guarded: false, kind: null, signals: ["error"] }, Date.now() - startedAt);
    throw e;
  }
}

/**
 * Pick the text the guard detector scans.
 *
 * The pre-conversion source wins whenever the pipeline captured one: a
 * markdown or plain payload has already lost the forms, iframes, password
 * fields and sitekeys a challenge page is built from, so scanning the served
 * text alone can never see them.
 *
 * Falls back to the served payload on the paths that never hold a richer
 * source: Browsh terminal text (`fetchPlain` returns no DOM) and a page-cache
 * hit (no render ran). In that second case `GuardScanSink.fromCache` is set and
 * the per-page verdict recorded when the cache was populated becomes the only
 * available evidence.
 *
 * Exported so the wiring is assertable without a live fetch — the central claim
 * of this fix previously had no test seam.
 */
export function guardScanSource(scan: string | undefined, served: string): string {
  return scan ?? served;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "unknown";
  }
}

async function fetchWebNoGuard(opts: FetchWebOptions, sink: GuardScanSink): Promise<string> {
  // deadline_ms wrapper — honest deadline.hit error, never silent hang.
  // NOTE: a deadline.hit message contains "timed out", not "timeout", so
  // isHardFailure() stays false and archive=auto never rescues it (documented).
  if (opts.deadline_ms && opts.deadline_ms > 0) {
    // Clamped to the same ceiling as the `deadline_ms` schema, so the cap here
    // can never silently reject a value the schema accepted.
    const ms = Math.max(500, Math.min(MAX_DEADLINE_MS, opts.deadline_ms));
    const deadlineError = createDeadlineError(`deadline.hit: fetch timed out after ${ms}ms for ${opts.url}`, opts.url);
    return Promise.race([
      fetchWebInner(opts, sink),
      new Promise<string>((_, reject) => setTimeout(() => reject(deadlineError), ms)),
    ]);
  }
  return fetchWebInner(opts, sink);
}

async function processArchiveSnapshot(snap: WaybackSnapshot, opts: FetchWebOptions): Promise<string> {
  const { url } = opts;
  // snapshot.html is raw HTML; run same post-processing as live dom
  let content: string;
  try {
    content = await processDomForType(snap.html, url, opts);
  } catch (e) {
    // if section/focus processing failed, fall back to basic markdown
    const fallbackHtml = extractMainHtml(snap.html);
    content = await html2markdownConvert(fallbackHtml, { domain: url });
    if (opts.focus) content = focusFilter(content, opts.focus);
    if (opts.links === false) content = stripLinks(content);
    if (opts.media === false) content = stripMedia(content);
  }
  // An archived snapshot that yields no usable text is the same failure as a
  // live one — guard it before the banner can mask the empty body.
  guardEmptyExtraction(content, {
    url,
    type: opts.type,
    domChars: snap.html.length,
    source: "archive-snapshot",
    chromeOnlyEligible: chromeOnlyEligible(opts),
  });
  const dateStr = snap.timestamp ? `${snap.timestamp.slice(0, 4)}-${snap.timestamp.slice(4, 6)}-${snap.timestamp.slice(6, 8)}` : snap.timestamp;
  return `> [archive snapshot from ${dateStr} via Wayback Machine — live fetch failed, serving archived copy: ${snap.url}]\n\n${content}`;
}

/** Renders, polling until stable when wait_ms > 0. */
async function render(opts: FetchWebOptions, preflight?: SniffResult | null): Promise<RenderResult> {
  const { wait_ms } = opts;
  const deadline = (wait_ms ?? 0) > 0 ? Date.now() + wait_ms! : 0;

  let previous = "";
  // Seeded so the loop result is always defined for the guard below.
  let current: RenderResult = { content: "", domChars: 0, source: "unrendered" };
  for (;;) {
    current = await renderOnce(opts, preflight);
    if (deadline === 0 || Date.now() >= deadline || current.content === previous) break;
    previous = current.content;
    await new Promise((r) => setTimeout(r, SETTLE_INTERVAL_MS));
  }
  // Single exit guard: every renderer branch funnels through here, so no type
  // can return an empty body as a success — and the caller caches only what
  // this guard already accepted.
  guardEmptyExtraction(current.content, {
    url: opts.url,
    type: opts.type,
    domChars: current.domChars,
    source: current.source,
    chromeOnlyEligible: chromeOnlyEligible(opts),
  });
  // Return the whole result: `guardScan` carries the DOM the payload was
  // converted from, which is the only place a challenge page's structural
  // markers survive once markdown/plain conversion has stripped them.
  return current;
}

async function renderOnce(opts: FetchWebOptions, preflight?: SniffResult | null): Promise<RenderResult> {
  const { url, type, selector, tier } = opts;

  // pdf is handled entirely in fetchWeb() before render() is ever called. If
  // we land here with type "pdf", a regression moved the early-path: fail loud.
  if (type === "pdf") {
    throw new FetchError("Internal error: pdf type must not reach renderOnce", {
      url,
    });
  }

  // Tier handling: "1" = HTTP only (no Browsh), "2" = browser directly (skip sniff)
  const tierMode = tier ?? "auto";
  const needsBrowser = tierMode === "2" || opts.toc || opts.section || opts.focus || opts.must_contain || opts.stitch;

  // Status correctness: Browsh renders the BODY of a 404 with HTTP 200, so the
  // browser path cannot see the real status. The preflight resolved and
  // validated it before any browser work (and therefore before any cache
  // write); a 404 page served as `ok: true` is a correctness trap.
  const sniff: SniffResult | null =
    preflight !== undefined ? preflight : await preflightStatus(opts);

  // Fast path: non-HTML endpoints return the body directly (no browser needed).
  // The sniff also covers the status, so this branch never serves an error page
  // as successful content.
  if (tierMode !== "2" && !needsBrowser && sniff && !sniff.isHtml) {
    try {
      const res = await axios.get(url, {
        timeout: SNIFF_TIMEOUT_MS,
        maxRedirects: 5,
        maxContentLength: NON_HTML_MAX_BYTES,
        responseType: "text",
      });
      let text = String(res.data);
      if (opts.focus) text = focusFilter(text, opts.focus);
      if (opts.must_contain) {
        const probe = probeMustContain(text, opts.must_contain);
        const excerpts = probe.excerpts.length > 0 ? probe.excerpts.map((e, i) => `${i + 1}. ${e}`).join("\n") : "_(no context)_";
        return {
          content: `${probe.verdict} for "${opts.must_contain}" (${url})\n\n${excerpts}`,
          domChars: text.length,
          source: "http-direct-probe",
          guardScan: text,
        };
      }
      // links/media not relevant for non-HTML (JSON/text)
      return { content: truncate(text, opts.max_chars), domChars: text.length, source: "http-direct", guardScan: text };
    } catch (e) {
      // Axios throws ERR_BAD_RESPONSE when maxContentLength is exceeded.
      if (axios.isAxiosError(e) && e.code === "ERR_BAD_RESPONSE") {
        throw new FetchError(
          `Non-HTML response from ${url} exceeds ${NON_HTML_MAX_BYTES} byte safety cap`,
          { url }
        );
      }
      throw new FetchError(
        `Failed to fetch non-HTML content from ${url}: ${e instanceof Error ? e.message : String(e)}`,
        { url }
      );
    }
  }

  // Tier 1: HTTP only — bypass Browsh entirely, fetch via axios
  if (tierMode === "1") {
    try {
      const res = await axios.get(url, {
        timeout: SNIFF_TIMEOUT_MS * 2,
        maxRedirects: 5,
        responseType: "text",
        maxContentLength: NON_HTML_MAX_BYTES,
        // Status is data, not an exception, so the failure carries statusCode.
        validateStatus: () => true,
      });
      if (res.status >= 400) throw new FetchError(`Request failed with status ${res.status}`, { statusCode: res.status, url });
      const ct = String(res.headers["content-type"] ?? "").toLowerCase();
      const isHtml = HTML_CONTENT_TYPES.some((t) => ct.includes(t)) || ct === "" || ct.includes("text/html");
      if (!isHtml) {
        let text = String(res.data);
        if (opts.focus) text = focusFilter(text, opts.focus);
        return { content: text, domChars: text.length, source: "http-only", guardScan: text };
      }
      // For HTML via HTTP-only, convert directly without Browsh (may miss JS content — honest limitation of tier 1)
      const dom = String(res.data);
      return { content: await processDomForType(dom, url, opts), domChars: dom.length, source: "http-only-dom", guardScan: dom };
    } catch (e) {
      if (e instanceof FetchError) throw e;
      throw new FetchError(`tier 1: HTTP-only fetch failed for ${url}: ${e instanceof Error ? e.message : String(e)}`, { url });
    }
  }

  // plain without selector and without enhanced params → Browsh terminal text (fast path)
  if (type === "plain" && !selector && !opts.toc && !opts.section && !opts.focus && !opts.must_contain) {
    // Terminal text path: Browsh PLAIN mode captures no DOM, so there is no
    // richer source than the produced content itself. The content scan in
    // `fetchWeb` remains the detector for this path (strong markers and
    // challenge copy both survive terminal rendering).
    return { content: await browshManager.fetchPlain(url), domChars: 0, source: "browsh-plain" };
  }

  const dom = await browshManager.fetchDom(url);

  // Delegated processing handles toc/section/focus/must_contain for all types
  // For html/markdown/plains with enhanced params, processDomForType covers it.
  // For simple html/plains without enhanced params, keep legacy fast logic but reuse processor for consistency.
  const hasEnhanced = opts.toc || opts.section || opts.focus || opts.must_contain || opts.links === false || opts.media === false;
  if (hasEnhanced) {
    return { content: await processDomForType(dom, url, opts), domChars: dom.length, source: "browsh-dom", guardScan: dom };
  }

  if (type === "html") {
    if (selector) {
      const html = selectHtml(dom, selector);
      if (html === null) {
        throw new FetchError(`CSS selector '${selector}' matched nothing`, { url });
      }
      return { content: html, domChars: dom.length, source: "browsh-html-selector", guardScan: dom };
    }
    return { content: dom, domChars: dom.length, source: "browsh-html", guardScan: dom };
  }

  if (type === "markdown") {
    let source = dom;
    let sourceLabel = "browsh-markdown";
    if (selector) {
      const html = selectHtml(dom, selector);
      if (html === null) {
        throw new FetchError(`CSS selector '${selector}' matched nothing`, { url });
      }
      source = html;
      sourceLabel = "browsh-markdown-selector";
    } else {
      // Boilerplate stripping when no explicit selector is given.
      source = extractMainHtml(dom);
    }
    if (selector) {
      return { content: await html2markdownConvert(source, { domain: url }), domChars: dom.length, source: sourceLabel, guardScan: dom };
    }
    // No selector: readability can narrow to an empty shell, so allow the
    // single full-DOM retry before the exit guard fails the page loudly.
    const converted = await convertMarkdownWithRetry(source, dom, url, sourceLabel);
    return { content: converted.markdown, domChars: dom.length, source: converted.source, guardScan: dom };
  }

  // plain + selector → extract text from the rendered DOM (enhanced case already handled)
  const text = selectText(dom, selector!);
  if (text === null) {
    throw new FetchError(`CSS selector '${selector}' matched nothing`, { url });
  }
  return { content: text, domChars: dom.length, source: "browsh-plain-selector", guardScan: dom };
}

function settleKey(o: FetchWebOptions): string {
  const parts = [
    `${(o.wait_ms ?? 0) > 0 ? "w" : "s"}`,
    o.type,
    o.selector ?? "",
    o.focus ?? "",
    o.toc ? "toc" : "",
    o.section ?? "",
    o.must_contain ?? "",
    o.archive ?? "",
    o.stitch ? "stitch" : "",
    o.tier ?? "",
    o.links !== undefined ? `links:${o.links}` : "",
    o.media !== undefined ? `media:${o.media}` : "",
    o.since_last ? "since_last" : "",
    o.deadline_ms !== undefined ? `dl:${o.deadline_ms}` : "",
  ];
  return parts.join("|");
}
