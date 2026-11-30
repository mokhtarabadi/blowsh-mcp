/**
 * Guard-detector tests (task 08, A4 + QA hotfix).
 * Run with: npx tsx tests/guard-detector-tests.ts
 *
 * Bot-wall fixtures must flag with the right kind; clean pages — including
 * security-blog prose that mentions two weak words without challenge DOM —
 * must stay clean. Quarantine allowlist and cache-eviction primitives covered.
 */

import { detectGuard, guardTrailer, applyGuardNotice, inlineGuardNotice, cacheGuardVerdict, guardVerdictCache } from "../src/guard.js";
import { guardScanSource, attachGuardNotice, cachePageGuardVerdict, pageGuardVerdicts } from "../src/tools/fetchWeb.js";
import { quarantineProfileDir } from "../src/browshManager.js";
import { TtlCache } from "../src/cache.js";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

let failures = 0;
function check(name: string, cond: boolean, detail = ""): void {
  if (cond) {
    console.log(`PASS ${name}`);
  } else {
    failures++;
    console.error(`FAIL ${name} ${detail}`);
  }
}

// ── Fixtures ─────────────────────────────────────────────────────────────

const CLOUDFLARE = `<html><head><title>Just a moment...</title></head><body>
<script src="/cdn-cgi/challenge-platform/h/b/scripts/jsd/8d7.js"></script>
<div>Checking your browser before you access example.com</div></body></html>`;

const TURNSTILE = `<html><body><form><div class="cf-turnstile"
data-sitekey="xxx" data-src="https://challenges.cloudflare.com/turnstile/v0/api.js"></div>
</form></body></html>`;

const RECAPTCHA = `<html><body><div class="g-recaptcha" data-sitekey="yyy"></div>
<script src="https://www.google.com/recaptcha/api.js"></script></body></html>`;

const HCAPTCHA = `<html><body><div class="h-captcha" data-sitekey="zzz"></div>
<script src="https://js.hcaptcha.com/1/api.js"></script></body></html>`;

const RATELIMIT = `<html><body><h1>429</h1><p>Rate limit exceeded. Too many requests
from your IP. Try again later.</p></body></html>`;

const CLEAN_ARTICLE = `<html><body><article><h1>Surface code</h1>
<p>The surface code is a topological quantum error correcting code defined
on a two-dimensional lattice. Decoding uses minimum weight perfect matching
with a threshold around 11%.</p></article></body></html>`;

const CAPTCHA_MENTION = `<html><body><article><h1>Web security notes</h1>
<p>Some sites show a captcha to block bots. This article explains how the
surface code paper was downloaded without any interference.</p></article>
</body></html>`;

// Security-blog prose: TWO weak words (captcha, blocked), zero challenge DOM.
const BLOG_TWO_WEAK = `<html><body><article><h1>Bot defenses</h1>
<p>Many sites show a captcha to keep spam down. Getting blocked is annoying
for legitimate users, so operators tune thresholds carefully.</p></article>
</body></html>`;

// Same prose plus a login form: structural signal present → must flag.
const BLOG_TWO_WEAK_WITH_FORM = `<html><body><article><h1>Bot defenses</h1>
<p>Many sites show a captcha to keep spam down. Getting blocked is annoying
for legitimate users.</p><form action="/login"><input type="text"></form>
</article></body></html>`;

// THREE weak words, no structure: documented recall-over-precision tradeoff.
const BLOG_THREE_WEAK = `<html><body><article><h1>Bot defenses</h1>
<p>Many sites show a captcha to keep spam down. Getting blocked is annoying,
and access stays forbidden after too many tries.</p></article></body></html>`;

// ── Cases ────────────────────────────────────────────────────────────────

check("cloudflare flags", detectGuard(CLOUDFLARE).guarded === true);
check(
  "cloudflare kind",
  detectGuard(CLOUDFLARE).kind === "cloudflare",
  JSON.stringify(detectGuard(CLOUDFLARE))
);
check("turnstile kind", detectGuard(TURNSTILE).kind === "turnstile");
check("recaptcha kind", detectGuard(RECAPTCHA).kind === "recaptcha");
check("hcaptcha kind", detectGuard(HCAPTCHA).kind === "hcaptcha");
check("rate-limit kind", detectGuard(RATELIMIT).kind === "rate-limit");
check("clean article stays clean", detectGuard(CLEAN_ARTICLE).guarded === false);
check(
  "single captcha mention stays clean",
  detectGuard(CAPTCHA_MENTION).guarded === false,
  JSON.stringify(detectGuard(CAPTCHA_MENTION))
);
check(
  "two weak words without challenge DOM stay clean",
  detectGuard(BLOG_TWO_WEAK).guarded === false,
  JSON.stringify(detectGuard(BLOG_TWO_WEAK))
);
check(
  "two weak words with form flag",
  detectGuard(BLOG_TWO_WEAK_WITH_FORM).guarded === true &&
    detectGuard(BLOG_TWO_WEAK_WITH_FORM).kind === "bot-wall"
);
check(
  "three weak words flag (documented tradeoff)",
  detectGuard(BLOG_THREE_WEAK).guarded === true
);
check(
  "trailer format",
  guardTrailer("example.com", "cloudflare") ===
    "\n\n<!-- guard: cloudflare host=example.com -->"
);

// ── Reported wall (HTTP 200 challenge page) ──────────────────────────────
// The llm-stats.com report: the wall converted to markdown keeps its prose and
// loses every structural HTML marker, so the weak path cannot reach its
// threshold. Challenge copy must flag on its own.
const REPORTED_WALL_MARKDOWN = `Confirm you're human

Quick verification is required before you continue.

[Home](https://llm-stats.com/) · [Models](https://llm-stats.com/models) · [About](https://llm-stats.com/about)`;

// Cloudflare interstitials carry a Unicode ellipsis in the title, not "...".
const CLOUDFLARE_ELLIPSIS =
  "<html><head><title>Just a moment\u2026</title></head><body></body></html>";

// Typographic apostrophe variant of the same challenge copy.
const CURLY_APOSTROPHE_WALL =
  "<html><body><p>Confirm you\u2019re human to continue.</p></body></html>";

// Precision guard: a clean article on a site with a page-wide search form and
// a script bundle that mentions captcha words in its body. The bundle body must
// be dropped by normalization, so the form alone is not enough to flag.
const CLEAN_ARTICLE_WITH_FORM_AND_SCRIPT = `<html><head><script>var tpl = "captcha blocked challenge-platform";</script></head><body>
<form action="/search"><input type="text" name="q"></form>
<article><h1>Surface code</h1><p>The surface code is a topological quantum error correcting code with a threshold around 11%.</p></article></body></html>`;

check(
  "reported wall markdown flags",
  detectGuard(REPORTED_WALL_MARKDOWN).guarded === true,
  JSON.stringify(detectGuard(REPORTED_WALL_MARKDOWN))
);
check(
  "reported wall markdown kind",
  detectGuard(REPORTED_WALL_MARKDOWN).kind === "bot-wall"
);
check(
  "cloudflare unicode ellipsis title flags",
  detectGuard(CLOUDFLARE_ELLIPSIS).guarded === true,
  JSON.stringify(detectGuard(CLOUDFLARE_ELLIPSIS))
);
check("cloudflare unicode ellipsis kind", detectGuard(CLOUDFLARE_ELLIPSIS).kind === "cloudflare");
check(
  "curly apostrophe challenge copy flags",
  detectGuard(CURLY_APOSTROPHE_WALL).guarded === true,
  JSON.stringify(detectGuard(CURLY_APOSTROPHE_WALL))
);
check(
  "script-body noise plus site form stays clean",
  detectGuard(CLEAN_ARTICLE_WITH_FORM_AND_SCRIPT).guarded === false,
  JSON.stringify(detectGuard(CLEAN_ARTICLE_WITH_FORM_AND_SCRIPT))
);
check(
  "markdown notice is a prepended blockquote banner",
  applyGuardNotice("# Wall\n\nbody", "example.com", "cloudflare", "markdown").startsWith(
    "> [guard: cloudflare host=example.com"
  )
);
check(
  "plain notice is a prepended bracket line",
  applyGuardNotice("body", "example.com", "bot-wall", "plain").startsWith(
    "[guard: bot-wall host=example.com"
  )
);
check(
  "html notice keeps the existing comment trailer shape",
  applyGuardNotice("<html></html>", "example.com", "cloudflare", "html") ===
    "<html></html>\n\n<!-- guard: cloudflare host=example.com -->"
);

// ── QA hotfix: scan source, probe contract, precision pin ─────────────────

// The whole fix rests on this divergence: the same prose flags as DOM (the
// form survives) and stays clean once conversion has stripped the form. If
// this pair ever inverts, the DOM scan has stopped earning its cost.
const WALL_PROSE_AS_DOM = `<html><body><article><h1>Bot defenses</h1>
<p>Many sites show a captcha to keep spam down. Getting blocked is annoying
for legitimate users.</p><form action="/login"><input type="text"></form>
</article></body></html>`;
const WALL_PROSE_AS_MARKDOWN = `Many sites show a captcha to keep spam down. Getting blocked is annoying for legitimate users.`;

check(
  "dom form flags where the converted markdown does not",
  detectGuard(WALL_PROSE_AS_DOM).guarded === true &&
    detectGuard(WALL_PROSE_AS_MARKDOWN).guarded === false,
  JSON.stringify({ dom: detectGuard(WALL_PROSE_AS_DOM), md: detectGuard(WALL_PROSE_AS_MARKDOWN) })
);
check(
  "guard scan source prefers the captured dom",
  guardScanSource("<form></form>", "plain payload") === "<form></form>"
);
check(
  "guard scan source falls back to the served payload",
  guardScanSource(undefined, "plain payload") === "plain payload"
);
check(
  "inline notice keeps the probe token on line one",
  inlineGuardNotice(`MATCH for "x" (https://example.com)\n\n1. excerpt`, "example.com", "cloudflare") ===
    `MATCH for "x" (https://example.com) [guard: cloudflare host=example.com]\n\n1. excerpt`
);
check(
  "article quoting challenge copy flags (documented precision cost)",
  detectGuard(`<article><p>To confirm you're human, solve the prompt.</p></article>`).guarded === true
);

// ── QA hotfix 2: page-scoped verdict, contract-honest notice ──────────────

// The rejection: a host-scoped verdict banked on a cache hit banners clean
// pages on the same host. The page cache carries its own verdict key, so a
// verdict recorded for /wall must not resolve for /article.
pageGuardVerdicts.clear();
cachePageGuardVerdict("https://example.com/wall|s|markdown", {
  guarded: true,
  kind: "cloudflare",
  signals: ["challenge-platform"],
});
check(
  "page guard verdict is scoped to the page key",
  pageGuardVerdicts.get("https://example.com/wall|s|markdown")?.guarded === true &&
    pageGuardVerdicts.get("https://example.com/article|s|markdown") === undefined
);
for (let i = 0; i < 1001; i++) {
  cachePageGuardVerdict(`p${i}`, { guarded: true, kind: "bot-wall", signals: ["t"] });
}
check("page guard verdict cache stays bounded", pageGuardVerdicts.size <= 1000);
pageGuardVerdicts.clear();

// max_chars stays a hard cap on the probe path too. Previously the probe
// branch returned before the truncate, so the marker pushed the payload over
// the caller's cap.
const PROBE_OVER_CAP = `MATCH for "x" (https://example.com)\n\n${"x".repeat(200)}`;
check(
  "attachGuardNotice caps a probe response at max_chars",
  attachGuardNotice(PROBE_OVER_CAP, "example.com", "cloudflare", {
    type: "markdown",
    must_contain: "x",
    max_chars: 80,
  }).length < PROBE_OVER_CAP.length
);
check(
  "attachGuardNotice keeps the probe token on line one",
  attachGuardNotice(`MATCH for "x" (https://example.com)\n\n1. excerpt`, "example.com", "cloudflare", {
    type: "markdown",
    must_contain: "x",
  }).startsWith(`MATCH for "x" (https://example.com) [guard: cloudflare`)
);
// An html payload that never became a probe must take the html trailer, not
// the inline shape. `must_contain` alone is not proof a probe was computed.
check(
  "attachGuardNotice uses the html trailer for a non-probe html payload",
  attachGuardNotice(`<!DOCTYPE html><html></html>`, "example.com", "cloudflare", {
    type: "html",
    must_contain: "x",
  }) === `<!DOCTYPE html><html></html>\n\n<!-- guard: cloudflare host=example.com -->`
);

// ── Code review postfix: pdf cap exemption, linear script strip ───────────

// `pdf` never applies max_chars (fetchWebInner returns the extractor text
// untruncated), so a guard notice must not shorten it either.
const PDF_BODY = "x".repeat(200);
const pdfNoticed = attachGuardNotice(PDF_BODY, "example.com", "bot-wall", {
  type: "pdf",
  max_chars: 40,
});
check(
  "attachGuardNotice never truncates a pdf payload",
  pdfNoticed.startsWith("[guard: bot-wall host=example.com") && pdfNoticed.includes(PDF_BODY)
);

// An unclosed `<script>` swallows the rest of the document when HTML-parsed, so
// its body must not contribute weak words. The old per-tag lazy pattern kept
// the body in the scan AND rescanned to end-of-string from every unclosed
// opening tag, which is quadratic inside the 400k window.
const UNCLOSED_SCRIPT_BODY = `<html><body><p>Surface code notes.</p><script>var a = "captcha blocked forbidden";`;
check(
  "unclosed script body is dropped from the scan",
  detectGuard(UNCLOSED_SCRIPT_BODY).guarded === false,
  JSON.stringify(detectGuard(UNCLOSED_SCRIPT_BODY))
);

// ── Quarantine allowlist ─────────────────────────────────────────────────

check("quarantine refuses /", quarantineProfileDir("/") === null);
check("quarantine refuses /etc", quarantineProfileDir("/etc") === null);
check("quarantine refuses /data itself", quarantineProfileDir("/data") === null);

const tmpVictim = path.join(os.tmpdir(), `quarantine-test-${Date.now()}`);
fs.mkdirSync(tmpVictim, { recursive: true });
fs.writeFileSync(path.join(tmpVictim, "x"), "x");
const backup = quarantineProfileDir(tmpVictim);
check(
  "quarantine moves tmp dir aside and recreates empty",
  backup !== null &&
    backup !== tmpVictim &&
    fs.existsSync(tmpVictim) &&
    fs.readdirSync(tmpVictim).length === 0 &&
    backup !== null &&
    fs.existsSync(backup),
  `backup=${backup}`
);
if (backup !== null) fs.rmSync(backup, { recursive: true, force: true });
fs.rmSync(tmpVictim, { recursive: true, force: true });

// ── Cache eviction primitives ────────────────────────────────────────────

const tiny = new TtlCache<string, number>(60_000);
tiny.set("a", 1);
tiny.set("b", 2);
tiny.set("c", 3);
check("cache size counts live entries", tiny.size === 3);
tiny.deleteOldest();
check(
  "deleteOldest evicts first-inserted",
  tiny.size === 2 && tiny.get("a") === undefined && tiny.get("c") === 3
);

guardVerdictCache.clear();
cacheGuardVerdict("example.com", { guarded: true, kind: "cloudflare", signals: ["t"] });
check(
  "cacheGuardVerdict stores retrievable verdict",
  guardVerdictCache.get("example.com")?.kind === "cloudflare"
);
guardVerdictCache.clear();

if (failures > 0) {
  console.error(`${failures} guard-detector test(s) FAILED`);
  process.exit(1);
}
console.log("All guard-detector tests passed.");
