// Sibling Docs: src/README.md | Decisions: src/DECISIONS.md
/**
 * Bot-wall / guard detection for rendered page content.
 *
 * Advisory-only: never changes routing or throws. `detectGuard` scans the
 * served content for bot-wall markers (Cloudflare challenge/Turnstile,
 * reCAPTCHA, hCaptcha, DataDome, PerimeterX, GeeTest, Kasada, rate-limit
 * and access-denied pages). Three tiers, checked in order: strong DOM markers
 * (challenge scripts, widget containers) flag immediately; challenge copy
 * ("confirm you're human", "checking your browser") flags on a single hit;
 * weak prose words need >= 2 distinct hits plus DOM structure (or >= 3 hits
 * alone) so articles merely *mentioning* captchas stay clean. Content is
 * normalized before matching — typographic punctuation folded to ASCII,
 * `<script>`/`<style>` bodies dropped, scan bounded to MAX_SCAN_CHARS — so a
 * converted markdown payload is scanned on the same footing as raw markup.
 *
 * A per-host verdict is still written for 1h (`GUARD_CACHE_TTL_MS`), but it
 * is observability only: nothing reads it back to decide whether to banner.
 * That decision is page-scoped in `pageGuardVerdicts` (`src/tools/fetchWeb.ts`)
 * because "has this host ever served a wall?" is a different question from
 * "was THIS page a wall?", and answering the first one bannered clean pages
 * that only shared a host. Every fetch emits one JSON log line via
 * `logGuardFetch` (host, guard_type, elapsed_ms).
 */
import { TtlCache } from "./cache.js";

export type GuardKind =
  | "cloudflare"
  | "turnstile"
  | "recaptcha"
  | "hcaptcha"
  | "datadome"
  | "perimeterx"
  | "geetest"
  | "kasada"
  | "rate-limit"
  | "access-denied"
  | "bot-wall";

export interface GuardVerdict {
  guarded: boolean;
  kind: GuardKind | null;
  signals: string[];
}

/** Strong markers: a single hit flags the page. [marker, kind]. */
const STRONG_MARKERS: Array<[string, GuardKind]> = [
  ["challenge-platform", "cloudflare"],
  ["__cf_chl", "cloudflare"],
  ["cf-challenge", "cloudflare"],
  ["challenges.cloudflare.com/turnstile", "turnstile"],
  ["cf-turnstile", "turnstile"],
  ["just a moment...", "cloudflare"],
  ["checking your browser before you access", "cloudflare"],
  ["attention required! | cloudflare", "cloudflare"],
  ["google.com/recaptcha", "recaptcha"],
  ["g-recaptcha", "recaptcha"],
  ["recaptcha/api.js", "recaptcha"],
  ["hcaptcha.com", "hcaptcha"],
  ["h-captcha", "hcaptcha"],
  ["datadome", "datadome"],
  ["captcha-delivery", "datadome"],
  ["perimeterx", "perimeterx"],
  ["px-captcha", "perimeterx"],
  ["geetest", "geetest"],
  ["kasada", "kasada"],
  ["x-kasada", "kasada"],
  ["rate limit exceeded", "rate-limit"],
  ["too many requests", "rate-limit"],
  ["unusual traffic", "access-denied"],
  ["pardon our interruption", "access-denied"],
  ["request blocked", "access-denied"],
  ["access denied", "access-denied"],
  ["ip has been blocked", "access-denied"],
];

/**
 * Weak prose words: only flag when EITHER >= 3 DISTINCT words match OR
 * >= 2 match alongside a structural challenge signal (form/iframe/
 * password-field/sitekey). A security blog post mentioning "captcha" and
 * "blocked" in prose stays clean; a real challenge page carries DOM
 * structure that prose does not. The 3-word path is a documented
 * recall-over-precision tradeoff for heavily-redacted block pages.
 */
const WEAK_WORDS = [
  "captcha",
  "are you a robot",
  "prove you're not a robot",
  "blocked",
  "forbidden",
  "enable javascript and cookies",
];

/**
 * Structural challenge signals: DOM artifacts real bot-walls render but
 * prose articles never contain. Lowercased substring match.
 */
const STRUCTURAL_SIGNALS = [
  "<form",
  "<iframe",
  'type="password"',
  "data-sitekey",
];

const WEAK_THRESHOLD = 2;
const WEAK_THRESHOLD_NO_STRUCTURE = 3;

/**
 * Challenge copy: phrases a bot-wall writes and ordinary article prose rarely
 * does. A SINGLE hit flags the page, unlike the weak-word path.
 *
 * Why this list exists: a wall converted to markdown or plain keeps this prose
 * while losing every structural HTML marker, so the weak path (two hits plus a
 * form/iframe/sitekey, or three hits alone) can never be reached on the exact
 * case reported against this server.
 *
 * DOCUMENTED PRECISION COST: a security article that quotes challenge copy
 * ("to confirm you're human, solve the prompt") flags on that one phrase, and
 * the weak-word threshold no longer moderates this path. Accepted because
 * detection is advisory-only: a false hit costs one visible marker line, never
 * a failed fetch. Pinned by the
 * "article quoting challenge copy flags (documented precision cost)" test.
 */
const CHALLENGE_COPY: Array<[string, GuardKind]> = [
  ["confirm you're human", "bot-wall"],
  ["confirm you are human", "bot-wall"],
  ["verify you're human", "bot-wall"],
  ["verify you are human", "bot-wall"],
  ["human verification", "bot-wall"],
  ["quick verification", "bot-wall"],
  ["checking your browser", "cloudflare"],
  ["checking if the site connection is secure", "cloudflare"],
  ["needs to review the security of your connection", "cloudflare"],
  ["not a robot", "recaptcha"],
];

/** Upper bound on the characters one detection pass scans, so a pathological
 *  DOM cannot stall a fetch. Challenge pages are small; the cap only ever cuts
 *  genuine article bodies. */
const MAX_SCAN_CHARS = 400_000;

/**
 * Fold content into the lowercase surface that marker matching runs against.
 *
 * Three normalization rules, each closing a real miss:
 * 1. Typographic punctuation folds to ASCII. Cloudflare serves
 *    "Just a moment\u2026" with a Unicode ellipsis and walls commonly write
 *    "Confirm you\u2019re human" with a curly apostrophe; the ASCII-only marker
 *    list matched neither.
 * 2. `<script>` and `<style>` bodies are dropped while their opening tags stay.
 *    The browser paths now scan the rendered DOM, which carries every bundle on
 *    the page; a framework chunk containing the word "captcha" would otherwise
 *    inject phantom weak words. Keeping the opening tag preserves the `src`
 *    attributes the vendor markers live in (`challenge-platform`,
 *    `google.com/recaptcha`). An unclosed `<script>`/`<style>` is treated the way the HTML parser treats it: the tag keeps its opening form and the remainder of the document is dropped from the scan.
 * 3. Input is bounded to MAX_SCAN_CHARS, then lowercased once.
 *
 * Pure and exported: normalization is part of the detection contract, so it is
 * assertable directly.
 */
export function normalizeGuardInput(content: string): string {
  const bounded = content.length > MAX_SCAN_CHARS ? content.slice(0, MAX_SCAN_CHARS) : content;
  // ONE pattern for both tag kinds, and the body alternation accepts
  // end-of-input. The previous per-tag pattern required a closing tag: a body
  // with many unclosed `<script>` openers made every start position scan to the
  // end of the string, which is quadratic inside the 400k window — and that
  // scan runs in `fetchWeb` AFTER `fetchWebNoGuard` returns, so `deadline_ms`
  // does not cover it. With `|$` an unclosed tag consumes the remainder in one
  // step, making the strip linear. Dropping that remainder matches HTML
  // parsing: an unclosed `<script>` swallows the rest of the document.
  const openingTagsOnly = bounded.replace(
    /<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,
    (m) => m.slice(0, m.indexOf(">") + 1)
  );
  return openingTagsOnly
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2026/g, "...")
    .toLowerCase();
}

/** Max cached host verdicts — oldest evicted first (unbounded hosts). */
const MAX_GUARD_CACHE_ENTRIES = 1000;

/** Per-host guard verdict cache — 1h TTL. */
export const guardVerdictCache = new TtlCache<string, GuardVerdict>(
  Number(process.env.GUARD_CACHE_TTL_MS) || 3_600_000
);

export function detectGuard(content: string): GuardVerdict {
  const lower = normalizeGuardInput(content);
  const signals: string[] = [];

  for (const [marker, kind] of STRONG_MARKERS) {
    if (lower.includes(marker)) {
      signals.push(marker);
      return { guarded: true, kind, signals };
    }
  }

  // Challenge copy flags on one hit: it is challenge UI text, not prose an
  // article writes, and markdown/plain output carries no structure for the
  // weak path to combine with. Checked after the vendor markers so a real
  // Cloudflare/Turnstile page keeps its specific kind.
  for (const [phrase, kind] of CHALLENGE_COPY) {
    if (lower.includes(phrase)) {
      signals.push(phrase);
      return { guarded: true, kind, signals };
    }
  }

  const weakHits = WEAK_WORDS.filter((w) => lower.includes(w));
  if (
    weakHits.length >= WEAK_THRESHOLD_NO_STRUCTURE ||
    (weakHits.length >= WEAK_THRESHOLD &&
      STRUCTURAL_SIGNALS.some((s) => lower.includes(s)))
  ) {
    return { guarded: true, kind: "bot-wall", signals: weakHits };
  }
  return { guarded: false, kind: null, signals: weakHits };
}

/**
 * Bounded cache insert: evict oldest first past MAX entries so a broad
 * crawl can never grow the verdict map without limit.
 */
export function cacheGuardVerdict(host: string, v: GuardVerdict): void {
  while (guardVerdictCache.size >= MAX_GUARD_CACHE_ENTRIES) {
    guardVerdictCache.deleteOldest();
  }
  guardVerdictCache.set(host, v);
}

/** One JSON log line per fetch — the A4 observability contract. */
export function logGuardFetch(
  host: string,
  verdict: GuardVerdict,
  elapsedMs: number
): void {
  console.error(
    JSON.stringify({
      event: "fetch",
      host,
      guard_type: verdict.guarded ? verdict.kind : null,
      elapsed_ms: Math.round(elapsedMs),
    })
  );
}

/**
 * Machine-readable trailer appended ONLY when a guard is detected.
 * HTML comment = invisible in rendered Markdown, backwards compatible.
 */
export function guardTrailer(host: string, kind: GuardKind): string {
  return `\n\n<!-- guard: ${kind} host=${host} -->`;
}

/**
 * Attach a visible guard verdict to a payload, in the shape that fits the
 * requested output type.
 *
 * - `html` keeps the HTML-comment trailer: the payload is already markup, a
 *   comment is idiomatic there, and that exact shape is asserted by tests.
 * - `markdown` PREPENDS a blockquote banner, matching the archive/focus banner
 *   style defined in `DESIGN.md`.
 * - `plain` and `pdf` prepend a bracketed line, because that payload carries no
 *   markup to hide a comment in.
 *
 * The text types prepend on purpose: the verdict must be the first thing the
 * caller reads, and `max_chars` truncation only ever cuts the tail of a
 * document, so a trailing line could vanish entirely.
 */
export function applyGuardNotice(content: string, host: string, kind: GuardKind, type: string): string {
  if (type === "html") return content + guardTrailer(host, kind);
  const detail = `${kind} host=${host} — this page served a bot-wall/challenge screen, not the requested content`;
  return type === "markdown" ? `> [guard: ${detail}]\n\n${content}` : `[guard: ${detail}]\n\n${content}`;
}

/**
 * Append the guard verdict to the FIRST LINE of a payload instead of
 * prepending a banner.
 *
 * Why this exists: a `must_contain` probe response begins with the machine
 * token `MATCH` or `NO-MATCH`, and callers anchor on it at line start. A
 * prepended banner moves that token to line three and breaks them silently.
 * The verdict therefore rides at the end of the first line: still visible to a
 * human reader, never displacing the contract token.
 *
 * Single-line payloads get the note appended with no newline created.
 */
export function inlineGuardNotice(content: string, host: string, kind: GuardKind): string {
  const firstBreak = content.indexOf("\n");
  const head = firstBreak === -1 ? content : content.slice(0, firstBreak);
  const tail = firstBreak === -1 ? "" : content.slice(firstBreak);
  return `${head} [guard: ${kind} host=${host}]${tail}`;
}
