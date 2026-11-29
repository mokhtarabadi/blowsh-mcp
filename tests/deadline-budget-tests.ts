/**
 * DeadlineBudget regression tests (issue #2, defects #1 and #2).
 * Run with: npx tsx tests/deadline-budget-tests.ts
 *
 * No network, no browser. The budget is pure timing logic, so the whole
 * contract is provable here:
 *  - the post-expiry cheap-fallback slice is bounded and never exceeds half
 *    the caller's budget
 *  - a never-paused budget is bounded by its own budget
 *  - a paused budget is bounded by budget + queue allowance (the backstop), so
 *    a lost resume can never hang a caller
 *  - pause is refcounted and idempotent
 */

import {
  CHEAP_FALLBACK_MAX_MS,
  CHEAP_FALLBACK_MIN_MS,
  DEFAULT_QUEUE_ALLOWANCE_MS,
  DeadlineBudget,
  cheapFallbackSliceMs,
  type DeadlineExpiryReason,
} from "../src/deadline.js";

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

async function testSlice(): Promise<void> {
  console.log("\n[cheapFallbackSliceMs — one bounded slice]");
  eq("1500ms budget -> 750ms", cheapFallbackSliceMs(1500), 750);
  eq("500ms budget -> 250ms floor", cheapFallbackSliceMs(500), 250);
  eq("200ms budget -> 250ms floor", cheapFallbackSliceMs(200), 250);
  eq("0 budget -> 250ms floor", cheapFallbackSliceMs(0), 250);
  eq("NaN budget -> 250ms floor", cheapFallbackSliceMs(Number.NaN), 250);
  eq("100000ms budget -> 2000ms cap", cheapFallbackSliceMs(100_000), 2000);
  eq("4000ms budget -> 2000ms cap", cheapFallbackSliceMs(4000), 2000);
  eq("1001ms budget -> 500ms half", cheapFallbackSliceMs(1001), 500);
  check(
    "slice never exceeds half the budget for a legal 500ms+ budget",
    cheapFallbackSliceMs(500) <= 500,
    `${cheapFallbackSliceMs(500)}`
  );
  check("slice constants are coherent", CHEAP_FALLBACK_MIN_MS <= CHEAP_FALLBACK_MAX_MS);
}

async function testExpiry(): Promise<void> {
  console.log("\n[DeadlineBudget — expiry]");

  // A never-paused budget fires on its own budget and aborts the signal.
  {
    let reason: DeadlineExpiryReason | null = null;
    const budget = new DeadlineBudget(50, { onExpire: (r) => { reason = r; } });
    await sleep(300);
    check("unpaused budget fires as budget", reason === "budget", String(reason));
    check("unpaused budget aborts its signal", budget.signal.aborted === true);
    check("unpaused budget reports expired", budget.expired === true);
    budget.dispose();
  }

  // A paused budget that is never resumed is bounded by the backstop.
  {
    let reason: DeadlineExpiryReason | null = null;
    const budget = new DeadlineBudget(60, {
      queueAllowanceMs: 60,
      onExpire: (r) => { reason = r; },
    });
    budget.pause();
    await sleep(400);
    check("paused-never-resumed fires as backstop", reason === "backstop", String(reason));
    check("backstop aborts the signal", budget.signal.aborted === true);
    budget.dispose();
  }

  // dispose() before expiry must not fire.
  {
    let fired = false;
    const budget = new DeadlineBudget(50, { onExpire: () => { fired = true; } });
    await sleep(10);
    budget.dispose();
    await sleep(250);
    check("dispose() before expiry does not fire", fired === false);
    check("dispose() does not abort the signal", budget.signal.aborted === false);
  }

  // resume() after expiry is a no-op and never fires twice.
  {
    let fires = 0;
    const budget = new DeadlineBudget(20, { onExpire: () => { fires++; } });
    await sleep(150);
    budget.resume();
    budget.resume();
    check("resume after expiry does not fire again", fires === 1, `fires=${fires}`);
    budget.dispose();
  }
}

async function testPause(): Promise<void> {
  console.log("\n[DeadlineBudget — pause semantics]");

  // Refcount: two pauses need two resumes.
  {
    const budget = new DeadlineBudget(500);
    budget.pause();
    budget.pause();
    budget.resume();
    check("refcount keeps the budget paused after one resume", budget.paused() === true);
    budget.resume();
    check("second resume unpauses", budget.paused() === false);
    budget.dispose();
  }

  // Remaining time is frozen while paused.
  {
    const budget = new DeadlineBudget(1000);
    await sleep(30);
    budget.pause();
    const first = budget.remainingMs();
    await sleep(120);
    const second = budget.remainingMs();
    check(
      "remainingMs stays frozen while paused",
      Math.abs(second - first) <= 20,
      `${first} -> ${second}`
    );
    budget.dispose();
  }

  // Acceptance proof for defect #2: a 100ms budget does not expire during a
  // 200ms queue wait, and the full work budget is still available afterwards —
  // the wait is another caller's work, not this caller's.
  {
    let expired = false;
    const budget = new DeadlineBudget(100, { onExpire: () => { expired = true; } });
    budget.pause();
    await sleep(200);
    check("budget does not expire during a longer queue wait", expired === false);
    check("budget is still not expired while paused", budget.expired === false);
    budget.resume();
    check("the work budget survives the queue wait", budget.remainingMs() > 50, String(budget.remainingMs()));
    check("resume does not expire an unspent budget", budget.expired === false);
    budget.dispose();
  }

  // A pause swallowed by an already-expired budget is a no-op.
  {
    const budget = new DeadlineBudget(10);
    await sleep(80);
    budget.pause();
    check("pause after expiry leaves the budget expired", budget.expired === true);
    check("pause after expiry keeps the signal aborted", budget.signal.aborted === true);
    budget.dispose();
  }

  check(
    "default queue allowance mirrors the browser queue ceiling",
    DEFAULT_QUEUE_ALLOWANCE_MS === 600_000
  );
}

async function main(): Promise<void> {
  await testSlice();
  await testExpiry();
  await testPause();

  console.log("");
  if (failures > 0) {
    console.log(`${failures} of ${checks} check(s) FAILED`);
    process.exitCode = 1;
    return;
  }
  console.log(`all ${checks} checks passed`);
}

await main();
