/**
 * Browser-tier HTTP status regression tests (issue #2, defect #3).
 * Run with: npx tsx tests/browser-tier-status-tests.ts
 *
 * A local HTTP origin stands in for a real site; no Browsh and no Firefox.
 * Network: every check except ONE is fully local. The `archive=auto` rescue
 * case deliberately consults the Wayback Machine (that is the behavior under
 * test), so it may reach archive.org; when the network is blocked the rescue
 * returns no snapshot and the original 404 is still rethrown, so the case
 * passes either way.
 *
 * The fix resolves the real status before rendering (sniff for the auto tier,
 * a tri-state HEAD probe for tier 2) and the fetch fails with `statusCode`
 * before anything can be cached.
 *
 * `ALLOW_PRIVATE_URLS` must be set before the fetch module loads, because
 * `ssrf.ts` reads it at import time — hence the dynamic import.
 */

process.env.ALLOW_PRIVATE_URLS = "true";

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import fs from "node:fs";
import path from "node:path";
import { FetchError } from "../src/errors.js";

const { fetchWeb, sniffContentType, probeStatus, preflightStatus, isRenderableErrorStatus } = await import("../src/tools/fetchWeb.js");
const { pageCache } = await import("../src/cache.js");
const { USER_AGENT } = await import("../src/version.js");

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

async function expectFetchError(fn: () => Promise<unknown>): Promise<FetchError | null> {
  try {
    await fn();
    return null;
  } catch (e) {
    return e instanceof FetchError ? e : null;
  }
}

function startOrigin(): Promise<{ server: Server; origin: string; seenUserAgents: string[] }> {
  const seenUserAgents: string[] = [];
  const server = createServer((req, res) => {
    seenUserAgents.push(String(req.headers["user-agent"] ?? ""));
    const path = req.url ?? "/";
    if (path === "/head405") {
      if (req.method === "HEAD") {
        res.statusCode = 405;
        res.end();
        return;
      }
      res.statusCode = 200;
      res.setHeader("content-type", "text/html; charset=utf-8");
      res.end("<html><body><h1>ok</h1></body></html>");
      return;
    }
    if (path === "/json403") {
      res.statusCode = 403;
      res.setHeader("content-type", "application/json; charset=utf-8");
      if (req.method === "HEAD") {
        res.end();
        return;
      }
      res.end('{"error":"forbidden"}');
      return;
    }
    if (path === "/bot403") {
      // A WAF-style answer: 403 HTML on every method. The browser can still
      // render it, so the preflight must NOT hard-fail this.
      res.statusCode = 403;
      res.setHeader("content-type", "text/html; charset=utf-8");
      if (req.method === "HEAD") {
        res.end();
        return;
      }
      res.end("<html><body><h1>Just a moment...</h1></body></html>");
      return;
    }
    if (path === "/head403") {
      if (req.method === "HEAD") {
        res.statusCode = 403;
        res.end();
        return;
      }
      res.statusCode = 200;
      res.setHeader("content-type", "text/html; charset=utf-8");
      res.end("<html><body><h1>ok</h1></body></html>");
      return;
    }
    const status = path === "/404" ? 404 : path === "/503" ? 503 : 200;
    res.statusCode = status;
    res.setHeader("content-type", "text/html; charset=utf-8");
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    res.end(`<html><body><h1>Status ${status}</h1><p>body for ${path}</p></body></html>`);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      resolve({ server, origin: `http://127.0.0.1:${port}`, seenUserAgents });
    });
  });
}

async function main(): Promise<void> {
  const { server, origin, seenUserAgents } = await startOrigin();
  try {
    console.log("\n[sniff / probe — the real status is data, not an exception]");

    const sniff404 = await sniffContentType(`${origin}/404`);
    check("sniff reports a 404 status", sniff404?.status === 404, JSON.stringify(sniff404));
    check("sniff still reports the content type", String(sniff404?.contentType).includes("text/html"));

    const sniff200 = await sniffContentType(`${origin}/200`);
    check("sniff reports 200 and HTML", sniff200?.status === 200 && sniff200.isHtml === true, JSON.stringify(sniff200));

    check("HEAD probe reports 404", (await probeStatus(`${origin}/404`)) === 404);
    check("HEAD probe reports 503", (await probeStatus(`${origin}/503`)) === 503);
    check("HEAD 405 falls back to GET and reports 200", (await probeStatus(`${origin}/head405`)) === 200);
    check("a closed port is unknown, not a failure", (await probeStatus("http://127.0.0.1:1/")) === null);

    // A WAF/CDN commonly answers 403 to HEAD while serving GET normally, so an
    // error HEAD answer must not fail a page whose GET succeeds.
    const sniff403 = await sniffContentType(`${origin}/head403`);
    check(
      "sniff falls back to GET on a HEAD 403 and reports the real status",
      sniff403?.status === 200,
      JSON.stringify(sniff403)
    );
    const probe403 = await probeStatus(`${origin}/head403`);
    check("probe falls back to GET on a HEAD 403", probe403 === 200, String(probe403));

    console.log("\n[bot-guard statuses — renderable, not failed]");

    check("401 on HTML is renderable", isRenderableErrorStatus(401, true) === true);
    check("403 on HTML is renderable", isRenderableErrorStatus(403, true) === true);
    check("429 on HTML is renderable", isRenderableErrorStatus(429, true) === true);
    check("401 on non-HTML is a failure", isRenderableErrorStatus(401, false) === false);
    check("404 always fails", isRenderableErrorStatus(404, true) === false);
    check("503 always fails", isRenderableErrorStatus(503, true) === false);
    check("400 always fails", isRenderableErrorStatus(400, true) === false);
    check("2xx is not an error status", isRenderableErrorStatus(200, true) === false);

    console.log("\n[preflight wiring — the line that regressed twice]");

    const botPre = await preflightStatus({ url: `${origin}/bot403`, type: "markdown" });
    check(
      "a 403 HTML page passes the auto-tier preflight",
      botPre?.status === 403,
      JSON.stringify(botPre)
    );
    const pre404 = await expectFetchError(() => preflightStatus({ url: `${origin}/404`, type: "markdown" }));
    check("a 404 fails the auto-tier preflight", pre404?.statusCode === 404, String(pre404?.statusCode));
    const preJson403 = await expectFetchError(() =>
      preflightStatus({ url: `${origin}/json403`, type: "markdown" })
    );
    check("a JSON 403 fails the auto-tier preflight", preJson403?.statusCode === 403, String(preJson403?.statusCode));
    const preTier2 = await expectFetchError(() =>
      preflightStatus({ url: `${origin}/404`, type: "markdown", tier: "2" })
    );
    check("a 404 fails the tier-2 preflight", preTier2?.statusCode === 404, String(preTier2?.statusCode));

    console.log("\n[fetch_web — the browser tier fails on an error status]");

    const browser404 = await expectFetchError(() =>
      fetchWeb({ url: `${origin}/404`, type: "markdown" })
    );
    check("auto tier 404 throws a FetchError", browser404 !== null, String(browser404));
    check("auto tier 404 carries statusCode 404", browser404?.statusCode === 404, String(browser404?.statusCode));
    check(
      "auto tier 404 message names the status",
      String(browser404?.message).includes("404"),
      String(browser404?.message)
    );

    const tier2 = await expectFetchError(() =>
      fetchWeb({ url: `${origin}/404`, type: "markdown", tier: "2" })
    );
    check("tier 2 404 throws a FetchError", tier2 !== null, String(tier2));
    check("tier 2 404 carries statusCode 404", tier2?.statusCode === 404, String(tier2?.statusCode));

    const plain503 = await expectFetchError(() =>
      fetchWeb({ url: `${origin}/503`, type: "plain" })
    );
    check("plain 503 throws a FetchError", plain503 !== null, String(plain503));
    check("plain 503 carries statusCode 503", plain503?.statusCode === 503, String(plain503?.statusCode));

    console.log("\n[cache — a failed status is never cached as success]");
    check("page cache holds no entry after a 404 failure", pageCache.size === 0, `size=${pageCache.size}`);

    console.log("\n[archive=auto — a preflight 404 still reaches the rescue]");

    // With no snapshot available for a loopback URL, the rescue is consulted
    // and the ORIGINAL 404 is rethrown unchanged (not swallowed, not replaced
    // by a rescue error). This is the defect F1 regression.
    const rescued = await expectFetchError(() =>
      fetchWeb({ url: `${origin}/404`, type: "markdown", archive: "auto" })
    );
    check("archive=auto still throws the original 404 status", rescued?.statusCode === 404, String(rescued?.statusCode));

    const fetchSource = fs.readFileSync(path.resolve(process.cwd(), "src/tools/fetchWeb.ts"), "utf8");
    check(
      "the preflight, stitch and render failures share archiveRescue",
      (fetchSource.match(/archiveRescue\(key, opts, sink\)/g) ?? []).length >= 3,
      "expected preflight, stitch and render paths to share archiveRescue"
    );

    console.log("\n[probes — the packaged User-Agent is sent]");
    check(
      "every probe carried the packaged User-Agent",
      seenUserAgents.length > 0 && seenUserAgents.every((ua) => ua === USER_AGENT),
      JSON.stringify([...new Set(seenUserAgents)])
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log("");
  if (failures > 0) {
    console.log(`${failures} of ${checks} check(s) FAILED`);
    process.exitCode = 1;
    return;
  }
  console.log(`all ${checks} checks passed`);
}

await main();
