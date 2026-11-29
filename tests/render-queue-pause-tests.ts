/**
 * RenderQueue pause-hook regression tests (issue #2, defect #2).
 * Run with: npx tsx tests/render-queue-pause-tests.ts
 *
 * No network, no browser. The queue is exported and testable directly
 * (docs/architecture.md §3.2). The contract under test: the wait hooks bracket
 * ONLY the time a caller actually spends waiting for the slot, close exactly
 * once on every outcome (grant, timeout, abort), and never fire for an
 * immediately-granted acquire.
 */

import { RenderQueue, type QueueWaitHooks } from "../src/browshManager.js";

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

function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function recorder(events: string[]): QueueWaitHooks {
  return {
    onQueueWaitStart: () => events.push("start"),
    onQueueWaitEnd: () => events.push("end"),
  };
}

function count(events: string[], value: string): number {
  return events.filter((e) => e === value).length;
}

async function testHooks(): Promise<void> {
  console.log("\n[RenderQueue — wait hooks]");

  // A free slot is granted without a wait, so neither hook fires.
  {
    const q = new RenderQueue(5_000);
    const events: string[] = [];
    const out = await q.acquire(undefined, recorder(events));
    check("free slot is granted", out.granted === true);
    check("free slot fires no wait hooks", events.length === 0, JSON.stringify(events));
    q.release();
  }

  // A queued acquire is bracketed exactly once, and the close precedes the grant.
  {
    const q = new RenderQueue(5_000);
    const events: string[] = [];
    await q.acquire();
    const pending = q.acquire(undefined, recorder(events));
    await tick();
    check("second waiter starts exactly one pause", count(events, "start") === 1, JSON.stringify(events));
    q.release();
    const out = await pending;
    events.push("resolved");
    check("queued acquire is granted", out.granted === true);
    check("second waiter ends exactly one pause", count(events, "end") === 1, JSON.stringify(events));
    check(
      "pause closes before the grant resolves",
      events.indexOf("end") >= 0 && events.indexOf("end") < events.indexOf("resolved"),
      JSON.stringify(events)
    );
    q.release();
  }

  // A queue-timeout still closes the pause exactly once.
  {
    const q = new RenderQueue(20);
    const events: string[] = [];
    await q.acquire();
    const out = await q.acquire(undefined, recorder(events));
    check(
      "queue timeout is reported",
      out.granted === false && out.reason === "queue-timeout",
      JSON.stringify(out)
    );
    check("queue timeout starts one pause", count(events, "start") === 1, JSON.stringify(events));
    check("queue timeout ends one pause", count(events, "end") === 1, JSON.stringify(events));
    q.release();
  }

  // An aborted waiter still closes the pause exactly once.
  {
    const q = new RenderQueue(60_000);
    const events: string[] = [];
    await q.acquire();
    const controller = new AbortController();
    const pending = q.acquire(controller.signal, recorder(events));
    await tick();
    controller.abort();
    const out = await pending;
    check(
      "aborted waiter is reported as aborted",
      out.granted === false && out.reason === "aborted",
      JSON.stringify(out)
    );
    check("abort starts one pause", count(events, "start") === 1, JSON.stringify(events));
    check("abort ends one pause", count(events, "end") === 1, JSON.stringify(events));
    q.release();
  }

  // Hooks absent: identical behaviour, no events anywhere.
  {
    const q = new RenderQueue(5_000);
    await q.acquire();
    const pending = q.acquire();
    await tick();
    q.release();
    const out = await pending;
    check("hooks-absent acquire is granted normally", out.granted === true);
    check("hooks-absent queue holds no waiter after hand-off", q.pending === 0 && q.isBusy === true);
    q.release();
    check("hooks-absent slot frees", q.isBusy === false);
  }
}

async function main(): Promise<void> {
  await testHooks();

  console.log("");
  if (failures > 0) {
    console.log(`${failures} of ${checks} check(s) FAILED`);
    process.exitCode = 1;
    return;
  }
  console.log(`all ${checks} checks passed`);
}

await main();
