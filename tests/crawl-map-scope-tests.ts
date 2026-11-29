/**
 * crawl_web map scope regression tests (issue #2, defect #4).
 * Run with: npx tsx tests/crawl-map-scope-tests.ts
 *
 * The defect: `mode: "map"` returned the whole host inventory in sitemap
 * order, so a 120-entry cap filled up with an unrelated section (a changelog)
 * and the seed's own page never appeared. `max_depth` was ignored in map mode.
 *
 * No network: the pure helpers and the ordering function are exercised
 * directly against hand-built candidate lists.
 */

import {
  orderMapCandidates,
  pathAffinity,
  relativePathDepth,
} from "../src/tools/crawlWeb.js";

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

const SEED = "https://opencode.ai/console/go";

function testHelpers(): void {
  console.log("\n[pathAffinity / relativePathDepth]");

  check("the seed itself is affinity 3", pathAffinity(SEED, SEED) === 3);
  check("a path under the seed is affinity 2", pathAffinity(SEED, "https://opencode.ai/console/go/settings") === 2);
  check("a same-host unrelated path is affinity 1", pathAffinity(SEED, "https://opencode.ai/changelog") === 1);
  check("another host is affinity 0", pathAffinity(SEED, "https://example.com/console/go") === 0);
  check("the seed depth is 0", relativePathDepth(SEED, SEED) === 0);
  check("one level below is depth 1", relativePathDepth(SEED, "https://opencode.ai/console/go/step") === 1);
  check("two levels below is depth 2", relativePathDepth(SEED, "https://opencode.ai/console/go/a/b") === 2);
  check(
    "an unrelated path sorts last",
    relativePathDepth(SEED, "https://opencode.ai/changelog") === Number.MAX_SAFE_INTEGER
  );
  check(
    "a file-shaped seed scopes to its parent directory",
    relativePathDepth("https://example.com/guide/intro.html", "https://example.com/guide/next") === 1
  );
  check(
    "a root seed treats every path as inside the scope",
    relativePathDepth("https://example.com/", "https://example.com/a/b") === 2
  );
}

function testOrdering(): void {
  console.log("\n[orderMapCandidates]");

  const sitemapOrder = [
    "https://opencode.ai/changelog",
    "https://opencode.ai/changelog/v2.4.2",
    "https://opencode.ai/changelog/v2.4.1",
    "https://opencode.ai/console/go/settings",
    "https://opencode.ai/about",
  ];
  const ordered = orderMapCandidates(SEED, sitemapOrder);
  check("the seed is always first", ordered[0] === SEED, JSON.stringify(ordered.slice(0, 3)));
  check(
    "seed-path URLs outrank unrelated host paths",
    ordered.indexOf("https://opencode.ai/console/go/settings") <
      ordered.indexOf("https://opencode.ai/changelog"),
    JSON.stringify(ordered)
  );
  check("no candidate is duplicated by the seed insert", new Set(ordered).size === ordered.length);

  // 200 unrelated URLs must not crowd out the seed's own subtree.
  const crowded = Array.from({ length: 200 }, (_, i) => `https://opencode.ai/changelog/v2.4.${i}`);
  crowded.push("https://opencode.ai/console/go/logs");
  const crowdedOrdered = orderMapCandidates(SEED, crowded);
  check("the map is capped at 120", crowdedOrdered.length === 120, `len=${crowdedOrdered.length}`);
  check("the seed survives the cap", crowdedOrdered[0] === SEED);
  check(
    "the seed-path URL survives the cap",
    crowdedOrdered.includes("https://opencode.ai/console/go/logs")
  );

  check(
    "the seed is present even when the sitemap never listed it",
    orderMapCandidates(SEED, ["https://opencode.ai/about"])[0] === SEED
  );
  check(
    "a seed that appears in its own sitemap is not duplicated",
    orderMapCandidates(SEED, [SEED, "https://opencode.ai/about"]).filter((u) => u === SEED).length === 1
  );

  console.log("\n[max_depth in map mode]");

  const deep = [
    "https://opencode.ai/console/go/a",
    "https://opencode.ai/console/go/a/b",
    "https://opencode.ai/console/go/a/b/c",
  ];
  const depthOne = orderMapCandidates(SEED, deep, 1);
  check("explicit max_depth 1 keeps the seed", depthOne[0] === SEED);
  check("explicit max_depth 1 keeps one level below", depthOne.includes("https://opencode.ai/console/go/a"));
  check("explicit max_depth 1 drops two levels below", !depthOne.includes("https://opencode.ai/console/go/a/b"));
  check("explicit max_depth 0 keeps the seed only", orderMapCandidates(SEED, deep, 0).length === 1);
  check(
    "absent max_depth keeps deeper URLs",
    orderMapCandidates(SEED, deep).includes("https://opencode.ai/console/go/a/b/c")
  );
}

function main(): void {
  testHelpers();
  testOrdering();

  console.log("");
  if (failures > 0) {
    console.log(`${failures} of ${checks} check(s) FAILED`);
    process.exitCode = 1;
    return;
  }
  console.log(`all ${checks} checks passed`);
}

main();
