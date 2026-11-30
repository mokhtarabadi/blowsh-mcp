/**
 * Per-engine cap, pool early exit, and cold-path fallback regression tests
 * (task 275). Run with: npx tsx tests/search-engine-cap-tests.ts
 *
 * No network, no Browsh, no Firefox. Every rule this task adds is pure or takes
 * an injected collaborator, so the whole contract is provable on a bare host:
 *  - the cap resolves to half the remaining budget, clamped, and telescopes so
 *    charged work can never exceed the original budget
 *  - the cap pauses while a render waits for the browser slot
 *  - a capped render reports `capped` and never marks the engine blocked
 *  - a genuine block page still marks the engine
 *  - the pool exits early on max_results or two-engine agreement, keeps
 *    rendering after a hung engine, and never fakes agreement from one engine
 *  - the cold-path fallback fires only for a capped, empty, unexpired merge
 *  - the browser boot is single-flight in flight, and not cached once settled
 */

import fs from "node:fs";
import {
  EARLY_EXIT_MIN_AGREEMENT,
  MAX_ENGINE_CAP_MS,
  MIN_USEFUL_RENDER_MS,
  composeCapHooks,
  ensureBrowserStartedOnce,
  isBlockedPage,
  isEngineSkipped,
  markEngineBlocked,
  renderEngine,
  resetBlockedEngines,
  resolveEngineCapMs,
  runEnginePool,
  shouldExitPool,
  shouldUseCheapFallback,
  type EngineSpec,
} from "../src/tools/searchWeb.js";
import { DeadlineBudget, DEFAULT_QUEUE_ALLOWANCE_MS } from "../src/deadline.js";
import { DEFAULT_RENDER_TIMEOUT_MS } from "../src/browshManager.js";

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

function eq(name: string, actual: unknown, expected: unknown): void {
  check(name, Object.is(actual, expected), `got ${String(actual)}, want ${String(expected)}`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Minimal engine stub: id matters, url is validated by assertSafeUrl. */
function engine(id: string, n = 1): { id: string; url: string; parse: () => never[] } {
  return {
    id,
    url: `https://example${n}.test/search?q=x`,
    parse: () => [],
  };
}

/** Builds one organic result with a given URL. */
function result(url: string): { title: string; url: string; snippet: string; fetched_at: number } {
  return { title: `t ${url}`, url, snippet: `s ${url}`, fetched_at: 0 };
}

function testCapResolution(): void {
  console.log("\n[resolveEngineCapMs — half the remaining budget, clamped]");

  eq("60s budget -> 8s ceiling", resolveEngineCapMs(60_000), 8_000);
  eq("25s budget -> 8s ceiling", resolveEngineCapMs(25_000), 8_000);
  eq("6s budget -> 3s half", resolveEngineCapMs(6_000), 3_000);
  eq("1.5s budget -> 750ms half", resolveEngineCapMs(1_500), 750);
  eq("500ms budget -> 250ms half", resolveEngineCapMs(500), 250);
  eq("0 budget -> 0", resolveEngineCapMs(0), 0);
  eq("negative budget -> 0", resolveEngineCapMs(-1), 0);
  eq("NaN budget -> 0", resolveEngineCapMs(Number.NaN), 0);
  eq("Infinity budget -> 0, never an unbounded cap", resolveEngineCapMs(Number.POSITIVE_INFINITY), 0);

  // The cap must never exceed the budget it is derived from, or a single engine
  // could charge more than the search has left.
  let bounded = true;
  let cappedByCeiling = true;
  for (let r = 0; r <= 100_000; r += 137) {
    const cap = resolveEngineCapMs(r);
    if (cap > r) bounded = false;
    if (cap > MAX_ENGINE_CAP_MS) cappedByCeiling = false;
  }
  check("cap never exceeds the remaining budget", bounded);
  check("cap never exceeds the hard ceiling", cappedByCeiling);

  check("ceiling is below the per-render timeout", MAX_ENGINE_CAP_MS < DEFAULT_RENDER_TIMEOUT_MS,
    `${MAX_ENGINE_CAP_MS} vs ${DEFAULT_RENDER_TIMEOUT_MS}`);
  check("the useful-render floor is below the ceiling", MIN_USEFUL_RENDER_MS < MAX_ENGINE_CAP_MS,
    `${MIN_USEFUL_RENDER_MS} vs ${MAX_ENGINE_CAP_MS}`);
}

function testTelescopingBound(): void {
  console.log("\n[cap telescoping — charged work fits the original budget]");

  // Each render is charged at most floor(remaining/2), so the budget shrinks by
  // at most half per engine. Sum of caps can never exceed the starting budget,
  // which is what bounds wall clock without counting engines anywhere.
  let remaining = 60_000;
  let charged = 0;
  let engines = 0;
  for (let i = 0; i < 20; i++) {
    const cap = resolveEngineCapMs(remaining);
    if (cap < MIN_USEFUL_RENDER_MS) break;
    charged += cap;
    remaining -= cap;
    engines++;
  }
  check(`charged cap total (${charged}) fits the 60000ms budget`, charged <= 60_000, `${charged} > 60000`);
  check(`at least seven engines fit inside a 60000ms budget (got ${engines})`, engines >= 7, `got ${engines}`);
}

async function testCapPausesOnQueueWait(): Promise<void> {
  console.log("\n[composeCapHooks — the cap pauses in the queue]");

  let outerStarts = 0;
  let outerEnds = 0;
  const cap = new DeadlineBudget(80, { queueAllowanceMs: DEFAULT_QUEUE_ALLOWANCE_MS });
  const hooks = composeCapHooks(
    { onQueueWaitStart: () => { outerStarts++; }, onQueueWaitEnd: () => { outerEnds++; } },
    cap
  );

  hooks.onQueueWaitStart?.();
  await sleep(150);
  check("cap does not expire during a longer queue wait", cap.expired === false, String(cap.expired));
  hooks.onQueueWaitEnd?.();
  await sleep(120);
  check("cap expires once the wait ends and the work budget is spent", cap.expired === true, String(cap.expired));
  check("outer hooks are still called exactly once each", outerStarts === 1 && outerEnds === 1,
    `starts=${outerStarts} ends=${outerEnds}`);
  cap.dispose();
}

async function testCappedRender(): Promise<void> {
  console.log("\n[renderEngine — cap bounds startup and render, never marks blocked]");

  resetBlockedEngines();
  const spec = { id: "mojeek", url: "https://www.mojeek.com/search?q=x", parse: () => [] };

  // A hung render: the fetch never resolves, so only the cap can end this.
  const outcome = await renderEngine(
    spec,
    undefined,
    undefined,
    60,
    {
      ensureStarted: async () => undefined,
      fetchDom: () => new Promise<string>(() => { /* never resolves */ }),
    }
  );
  check("hung render reports capped, not an error", outcome.capped === true, JSON.stringify(outcome));
  check("hung render returns no results", outcome.results.length === 0);
  check("hung render is not reported as blocked", outcome.blocked === false);
  check("a capped engine is never remembered as blocked", isEngineSkipped("mojeek", true) === false);

  // A hung BOOT must also be capped: this is the cold-start term.
  resetBlockedEngines();
  const bootOutcome = await renderEngine(
    spec,
    undefined,
    undefined,
    60,
    {
      ensureStarted: () => new Promise<void>(() => { /* never resolves */ }),
      fetchDom: async () => "<html></html>",
    }
  );
  check("hung browser boot reports capped", bootOutcome.capped === true, JSON.stringify(bootOutcome));
  check("hung boot never marks the engine blocked", isEngineSkipped("mojeek", true) === false);
  resetBlockedEngines();
}

async function testBlockedStillMarks(): Promise<void> {
  console.log("\n[renderEngine — a real block page still marks the engine]");

  resetBlockedEngines();
  // Structural challenge signal: `form#captcha-form` is matched by the detector.
  const blockedHtml = '<html><body><form id="captcha-form"></form></body></html>';
  check("fixture is detected as a block page", isBlockedPage(blockedHtml) === true);

  const outcome = await renderEngine(
    { id: "bing", url: "https://www.bing.com/search?q=x", parse: () => [] },
    undefined,
    undefined,
    5_000,
    { ensureStarted: async () => undefined, fetchDom: async () => blockedHtml }
  );
  check("block page reports blocked", outcome.blocked === true, JSON.stringify(outcome));
  check("block page is not reported as capped", outcome.capped === false);
  check("block page marks the engine in the breaker", isEngineSkipped("bing", true) === true);
  resetBlockedEngines();
  check("reset clears the breaker again", isEngineSkipped("bing", true) === false);
}

async function testPoolEarlyExit(): Promise<void> {
  console.log("\n[runEnginePool — sequential, capped, early exit]");

  // A. max_results reached by the first engine -> exactly one render.
  {
    let renders = 0;
    const specs: EngineSpec[] = [engine("a", 1), engine("b", 2), engine("c", 3), engine("d", 4)];
    const out = await runEnginePool(specs, async (e) => {
      renders++;
      return e.id === "a"
        ? { results: [result("https://x.test/1"), result("https://x.test/2"), result("https://x.test/3")], blocked: false, capped: false }
        : { results: [], blocked: false, capped: false };
    }, { budgetClock: () => 60_000, maxResults: 3 });
    eq("max_results on the first engine renders exactly once", renders, 1);
    eq("one result set collected", out.sets.length, 1);
    eq("no cap was reported", out.anyCapped, false);
  }

  // B. Two engines agreeing on one URL -> exit after two renders.
  {
    let renders = 0;
    const specs: EngineSpec[] = [engine("a", 1), engine("b", 2), engine("c", 3), engine("d", 4)];
    const out = await runEnginePool(specs, async () => {
      renders++;
      return { results: [result("https://agree.test/x")], blocked: false, capped: false };
    }, { budgetClock: () => 60_000, maxResults: 10 });
    eq("two-engine agreement exits after two renders", renders, 2);
    check("agreement exit still returns both sets", out.sets.length === 2, String(out.sets.length));
  }

  // C. A URL repeated INSIDE one engine must not fake agreement.
  {
    let renders = 0;
    const specs: EngineSpec[] = [engine("a", 1), engine("b", 2), engine("c", 3), engine("d", 4)];
    await runEnginePool(specs, async () => {
      renders++;
      return {
        results: [result("https://dup.test/x"), result("https://dup.test/x")],
        blocked: false,
        capped: false,
      };
    }, { budgetClock: () => 60_000, maxResults: 10 });
    // One engine's duplicate is one vote, so the pool keeps going: 2 engines give
    // the second vote and stop it.
    eq("intra-engine duplicates do not count as agreement", renders, EARLY_EXIT_MIN_AGREEMENT);
  }

  // D. A hung engine cannot starve the pool.
  {
    let renders = 0;
    const specs: EngineSpec[] = [engine("a", 1), engine("b", 2)];
    const out = await runEnginePool(specs, async (e) => {
      renders++;
      if (e.id === "a") {
        // Simulates the capped renderer: the pool sees a capped empty outcome.
        return { results: [], blocked: false, capped: true };
      }
      return { results: [result("https://live.test/1")], blocked: false, capped: false };
    }, { budgetClock: () => 60_000, maxResults: 10 });
    eq("the next engine still runs after a capped one", renders, 2);
    eq("the working engine's results survive", out.sets.length, 1);
    eq("the cap is reported upward", out.anyCapped, true);
  }

  // E. A growing renderer exception is swallowed and the pool continues.
  {
    let renders = 0;
    const specs: EngineSpec[] = [engine("a", 1), engine("b", 2)];
    const out = await runEnginePool(specs, async () => {
      renders++;
      throw new Error("engine exploded");
    }, { budgetClock: () => 60_000, maxResults: 10 });
    eq("an engine error does not stop the pool", renders, 2);
    eq("an engine error yields no sets", out.sets.length, 0);
  }

  // F. Too small a budget stops the pool before the first render.
  {
    let renders = 0;
    await runEnginePool([engine("a", 1)], async () => {
      renders++;
      return { results: [], blocked: false, capped: false };
    }, { budgetClock: () => 500, maxResults: 10 });
    eq("a 500ms budget starts no render", renders, 0);
  }
}

function testShouldExitPool(): void {
  console.log("\n[shouldExitPool — the two exit rules]");

  const none = new Map<string, number>();
  check("empty pool state does not exit", shouldExitPool(new Set(), 10, none) === false);
  check("one engine with one result does not exit",
    shouldExitPool(new Set(["https://a.test/1"]), 10, new Map([["https://a.test/1", 1]])) === false);
  check("reaching max_results exits",
    shouldExitPool(new Set(["https://a.test/1", "https://a.test/2"]), 2, none) === true);
  check("two-engine agreement exits",
    shouldExitPool(new Set(["https://b.test/1"]), 10, new Map([["https://b.test/1", 2]])) === true);
  check("agreement below the threshold does not exit",
    shouldExitPool(new Set(["https://c.test/1"]), 10, new Map([["https://c.test/1", EARLY_EXIT_MIN_AGREEMENT - 1]])) === false);
}

function testColdFallbackGate(): void {
  console.log("\n[shouldUseCheapFallback — capped, empty, unexpired only]");

  check("capped + empty + live budget -> fallback", shouldUseCheapFallback(true, 0, false) === true);
  check("not capped + empty -> no fallback (genuine empty stays [])", shouldUseCheapFallback(false, 0, false) === false);
  check("capped + results -> no fallback needed", shouldUseCheapFallback(true, 3, false) === false);
  check("capped + empty + expired budget -> no fallback (deadline path owns it)",
    shouldUseCheapFallback(true, 0, true) === false);
}

async function testSingleFlight(): Promise<void> {
  console.log("\n[ensureBrowserStartedOnce — in-flight only, never cached]");

  let starts = 0;
  const start = async (): Promise<void> => {
    starts++;
    await sleep(30);
  };

  await Promise.all([ensureBrowserStartedOnce(start), ensureBrowserStartedOnce(start)]);
  eq("two concurrent calls share one boot", starts, 1);

  await ensureBrowserStartedOnce(start);
  eq("a later call boots again (in-flight memo, not a cached state)", starts, 2);
}

function testStaticBreakerGuard(): void {
  console.log("\n[static guard — one breaker call site]");

  const src = fs.readFileSync("src/tools/searchWeb.ts", "utf8");
  const occurrences = src.split("markEngineBlocked(").length - 1;
  // One `export function markEngineBlocked(` definition plus one call inside
  // renderEngine. A cap path must never add a third.
  eq("markEngineBlocked appears definition + single call site", occurrences, 2);
}

async function main(): Promise<void> {
  testCapResolution();
  testTelescopingBound();
  await testCapPausesOnQueueWait();
  await testCappedRender();
  await testBlockedStillMarks();
  await testPoolEarlyExit();
  testShouldExitPool();
  testColdFallbackGate();
  await testSingleFlight();
  testStaticBreakerGuard();

  console.log("");
  if (failures > 0) {
    console.log(`${failures} of ${checks} check(s) FAILED`);
    process.exitCode = 1;
    return;
  }
  console.log(`all ${checks} checks passed`);
}

await main();
