/**
 * Chrome-only extraction regression tests (issue #2, defect #5).
 * Run with: npx tsx tests/chrome-only-extraction-tests.ts
 *
 * The observed failure: a large SPA DOM extracted to 215 characters of banner
 * and was returned as `ok: true`. The guard must treat "large DOM, short
 * content, almost no prose" as an empty extraction, while a genuinely short
 * page with a small DOM still passes (and `type: "html"` stays exempt, because
 * its payload is markup).
 *
 * No network and no html2markdown binary: the guard is the enforcement point
 * and it is exercised directly with the same shape a render produces.
 */

import {
  CHROME_ONLY_MAX_CONTENT_CHARS,
  CHROME_ONLY_MAX_PROSE_CHARS,
  CHROME_ONLY_MIN_DOM_CHARS,
  isChromeOnlyExtraction,
  isChromeOnlyMarkdown,
  markdownProseLength,
  proseTextLength,
} from "../src/extract.js";
import { guardEmptyExtraction, chromeOnlyEligible } from "../src/tools/fetchWeb.js";
import { FetchError } from "../src/errors.js";

let failures = 0;
let checks = 0;

function check(name: string, passed: boolean, detail = ""): void {
  checks++;
  if (passed) {
    console.log(`${name}: PASS`);
  } else {
    failures++;
    console.log(`${name}: FAIL${detail ? ` — ${detail}` : ""}`);
  }
}

function throwsEmpty(fn: () => void): boolean {
  try {
    fn();
    return false;
  } catch (e) {
    return e instanceof FetchError && e.code === "empty.extraction";
  }
}

/** The shape observed on llm-stats.com: banner image, badge links, no data. */
const CHROME_BANNER =
  "![LLM Stats](https://llm-stats.com/banner.png) [NEW](https://llm-stats.com/new) " +
  "[The AI arena is free today](https://llm-stats.com/arena) " +
  "[Open Superagent](https://llm-stats.com/superagent)";

const ARTICLE_BODY = "Real benchmark content. ".repeat(120);

function testHelpers(): void {
  console.log("\n[proseTextLength / markdownProseLength / isChromeOnlyExtraction]");

  check("empty string has no prose", proseTextLength("") === 0);
  check("empty markdown has no prose", markdownProseLength("") === 0);

  const chromeHtml = `<html><body><nav>${"<a href='/x'>Menu item</a>".repeat(200)}</nav><footer>${"<a href='/y'>Footer</a>".repeat(100)}</footer></body></html>`;
  check("a 6000+ char DOM of nav and anchors yields little prose", proseTextLength(chromeHtml) < 200, String(proseTextLength(chromeHtml)));

  const articleHtml = `<html><body><nav><a href='/x'>Menu</a></nav><article>${"<p>Real article prose.</p>".repeat(150)}</article></body></html>`;
  check("an article DOM yields real prose", proseTextLength(articleHtml) > 200, String(proseTextLength(articleHtml)));

  check(
    "observed shape: 6000 DOM / 215 content / 180 prose is chrome-only",
    isChromeOnlyExtraction({ domChars: 6000, contentChars: 215, proseChars: 180 }) === true
  );
  check(
    "a genuinely short page with a small DOM is not chrome-only",
    isChromeOnlyExtraction({ domChars: 900, contentChars: 300, proseChars: 250 }) === false
  );
  check(
    "content above the cap is not chrome-only even with little prose",
    isChromeOnlyExtraction({ domChars: 6000, contentChars: 1400, proseChars: 100 }) === false
  );
  check(
    "markdown banner prose is tiny",
    markdownProseLength(CHROME_BANNER) < CHROME_ONLY_MAX_PROSE_CHARS,
    String(markdownProseLength(CHROME_BANNER))
  );
  check(
    "thresholds are the documented values",
    CHROME_ONLY_MIN_DOM_CHARS === 5000 &&
      CHROME_ONLY_MAX_CONTENT_CHARS === 1200 &&
      CHROME_ONLY_MAX_PROSE_CHARS === 200
  );

  check(
    "raw-HTML convenience wrapper agrees for the observed shape",
    isChromeOnlyMarkdown(CHROME_BANNER, 6000) === true
  );
}

function testGuard(): void {
  console.log("\n[guardEmptyExtraction — markdown only, html exempt]");

  check(
    "chrome-only markdown throws empty.extraction",
    throwsEmpty(() =>
      guardEmptyExtraction(CHROME_BANNER, {
        url: "https://llm-stats.com/models/grok-4-7",
        type: "markdown",
        domChars: 8000,
        source: "browsh-markdown",
        chromeOnlyEligible: true,
      })
    )
  );

  check(
    "the error names the chrome-only shape",
    (() => {
      try {
        guardEmptyExtraction(CHROME_BANNER, {
          url: "https://llm-stats.com/models/grok-4-7",
          type: "markdown",
          domChars: 8000,
          source: "browsh-markdown",
          chromeOnlyEligible: true,
        });
        return false;
      } catch (e) {
        const message = e instanceof Error ? e.message : "";
        return message.includes("chrome-only") && message.includes("dom 8000 chars");
      }
    })()
  );

  check(
    "a real article passes",
    !throwsEmpty(() =>
      guardEmptyExtraction(ARTICLE_BODY, {
        url: "https://example.com/article",
        type: "markdown",
        domChars: 60_000,
        source: "browsh-markdown",
        chromeOnlyEligible: true,
      })
    )
  );

  check(
    "a short page with a small DOM passes",
    !throwsEmpty(() =>
      guardEmptyExtraction("# Example Domain\n\nThis domain is for use in illustrative examples.", {
        url: "https://example.com",
        type: "markdown",
        domChars: 900,
        source: "browsh-markdown",
        chromeOnlyEligible: true,
      })
    )
  );

  check(
    "html stays exempt from the chrome-only rule",
    !throwsEmpty(() =>
      guardEmptyExtraction(CHROME_BANNER, {
        url: "https://llm-stats.com/models/grok-4-7",
        type: "html",
        domChars: 8000,
        source: "browsh-html",
      })
    )
  );

  check(
    "plain is not measured against the DOM",
    !throwsEmpty(() =>
      guardEmptyExtraction("banner text that is short but real prose", {
        url: "https://example.com/plain",
        type: "plain",
        domChars: 0,
        source: "browsh-plain",
      })
    )
  );

  console.log("\n[chromeOnlyEligible — only unscoped full-page markdown]");

  check("full-page markdown is eligible", chromeOnlyEligible({ type: "markdown" }) === true);
  check("a selector slice is not eligible", chromeOnlyEligible({ type: "markdown", selector: "ul" }) === false);
  check("toc is not eligible", chromeOnlyEligible({ type: "markdown", toc: true }) === false);
  check("section is not eligible", chromeOnlyEligible({ type: "markdown", section: "Auth" }) === false);
  check("focus is not eligible", chromeOnlyEligible({ type: "markdown", focus: "pricing" }) === false);
  check("must_contain is not eligible", chromeOnlyEligible({ type: "markdown", must_contain: "x" }) === false);
  check("stitch is not eligible", chromeOnlyEligible({ type: "markdown", stitch: true }) === false);
  check("html is not eligible", chromeOnlyEligible({ type: "html" }) === false);

  check(
    "a short scoped verdict is not rejected as chrome-only",
    !throwsEmpty(() =>
      guardEmptyExtraction('NO-MATCH for "absent-term" (https://example.com/page)\n\n_(no context)_', {
        url: "https://example.com/page",
        type: "markdown",
        domChars: 60_000,
        source: "browsh-markdown",
        chromeOnlyEligible: chromeOnlyEligible({ type: "markdown", must_contain: "absent-term" }),
      })
    )
  );

  check(
    "a short toc outline is not rejected as chrome-only",
    !throwsEmpty(() =>
      guardEmptyExtraction("# Table of Contents\n\n- Intro (h1, ~20 chars)", {
        url: "https://example.com/page",
        type: "markdown",
        domChars: 60_000,
        source: "browsh-markdown",
        chromeOnlyEligible: chromeOnlyEligible({ type: "markdown", toc: true }),
      })
    )
  );
}

function main(): void {
  testHelpers();
  testGuard();

  console.log("");
  if (failures > 0) {
    console.log(`${failures} of ${checks} check(s) FAILED`);
    process.exitCode = 1;
    return;
  }
  console.log(`all ${checks} checks passed`);
}

main();
