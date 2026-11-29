// Sibling Docs: src/README.md | Decisions: src/DECISIONS.md

/**
 * Wall-clock allowance granted on top of a work budget to cover time a caller
 * spends paused waiting for the render queue. It mirrors
 * `BROWSH_QUEUE_TIMEOUT_MS` (600 s): the queue refuses to make a waiter wait
 * longer than that, so this backstop can never be the thing that fires first
 * during normal operation — it exists only to guarantee termination.
 */
export const DEFAULT_QUEUE_ALLOWANCE_MS = 600_000;

/** Upper bound for the post-expiry cheap search fallback. */
export const CHEAP_FALLBACK_MAX_MS = 2_000;

/**
 * Lower bound, so a tiny budget still buys one usable request. The schema
 * minimum for `deadline_ms` is 500 ms, and half of 500 is 250, so this floor
 * never violates the "at most half the budget" contract for a legal budget.
 */
export const CHEAP_FALLBACK_MIN_MS = 250;

/**
 * How long the cheap search fallback may spend AFTER the search budget has
 * already expired: half the budget, clamped to [250 ms, 2000 ms].
 *
 * The cap is derived from the original budget, not from the remaining time,
 * because the fallback runs by design at the moment the remaining time is
 * zero. It is a single total cap across every request the fallback makes, so
 * two GETs cost two halves of one cap, never two caps.
 */
export function cheapFallbackSliceMs(budgetMs: number): number {
  if (!Number.isFinite(budgetMs) || budgetMs <= 0) return CHEAP_FALLBACK_MIN_MS;
  const half = Math.floor(budgetMs / 2);
  return Math.max(CHEAP_FALLBACK_MIN_MS, Math.min(CHEAP_FALLBACK_MAX_MS, half));
}

export type DeadlineExpiryReason = "budget" | "backstop";

export interface DeadlineBudgetOptions {
  /** Extra wall clock allowed for paused time. Defaults to DEFAULT_QUEUE_ALLOWANCE_MS. */
  queueAllowanceMs?: number;
  /** Called exactly once, before the signal aborts. */
  onExpire?: (reason: DeadlineExpiryReason) => void;
}

/**
 * A work budget that can be paused.
 *
 * The problem it solves: a search arms one timer, then its render waits behind
 * a single browser slot. That wait is another caller's work, not this
 * caller's, so charging it to this budget makes parallel searches fail on each
 * other. Pausing the budget for the duration of the queue wait measures only
 * the time this caller was actually runnable.
 *
 * Three invariants hold and are asserted in `tests/deadline-budget-tests.ts`:
 * 1. `remainingMs()` never increases while running and never decreases while
 *    paused (beyond millisecond rounding).
 * 2. Pause is refcounted: nested pauses need the same number of resumes.
 * 3. A never-paused budget is bounded by `budgetMs`; a paused budget is bounded
 *    by `budgetMs + queueAllowanceMs` via the backstop, so a lost `resume()`
 *    cannot hang the caller.
 *
 * `dispose()` clears timers but never aborts the signal, because a call that
 * finished successfully must not look cancelled.
 *
 * Both timers are deliberately NOT `unref()`ed. An unreferenced timer can be
 * starved of the event loop, which turns the budget — and the backstop that
 * makes a lost `resume()` safe — into a no-op. That was a recorded decision in
 * this project before this class existed, and the deadline contract depends on
 * it; `dispose()` clears both timers on every exit path, so keeping them
 * referenced costs nothing.
 */
export class DeadlineBudget {
  private readonly budgetMs: number;
  private readonly allowanceMs: number;
  private readonly onExpire?: (reason: DeadlineExpiryReason) => void;
  private readonly controller = new AbortController();
  private consumedMs = 0;
  private runningSince: number | null;
  private pauseDepth = 0;
  private fired = false;
  private budgetTimer: ReturnType<typeof setTimeout> | null = null;
  private backstopTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(budgetMs: number, options: DeadlineBudgetOptions = {}) {
    this.budgetMs = Math.max(0, budgetMs);
    this.allowanceMs = Math.max(0, options.queueAllowanceMs ?? DEFAULT_QUEUE_ALLOWANCE_MS);
    this.onExpire = options.onExpire;
    this.runningSince = Date.now();
    this.armBudgetTimer(this.budgetMs);
    this.backstopTimer = setTimeout(() => this.fire("backstop"), this.budgetMs + this.allowanceMs);
  }

  /** Aborted exactly once, at expiry, with the reason as the abort cause. */
  get signal(): AbortSignal {
    return this.controller.signal;
  }

  get expired(): boolean {
    return this.fired;
  }

  paused(): boolean {
    return this.pauseDepth > 0;
  }

  /** Budget left in milliseconds, floored at zero. */
  remainingMs(): number {
    if (this.fired) return 0;
    const running = this.runningSince === null ? 0 : Date.now() - this.runningSince;
    return Math.max(0, this.budgetMs - this.consumedMs - running);
  }

  /** Stop charging the budget. Idempotent under refcounting; a no-op once expired. */
  pause(): void {
    if (this.fired) return;
    this.pauseDepth += 1;
    if (this.pauseDepth > 1) return;
    if (this.runningSince !== null) {
      this.consumedMs += Date.now() - this.runningSince;
      this.runningSince = null;
    }
    this.clearBudgetTimer();
  }

  /** Resume charging. Fires expiry immediately when the remaining budget is spent. */
  resume(): void {
    if (this.fired) return;
    if (this.pauseDepth === 0) return;
    this.pauseDepth -= 1;
    if (this.pauseDepth > 0) return;
    this.runningSince = Date.now();
    const remaining = this.remainingMs();
    if (remaining <= 0) {
      this.fire("budget");
      return;
    }
    this.armBudgetTimer(remaining);
  }

  /** Release timers. Never aborts: a completed call must not look cancelled. */
  dispose(): void {
    this.clearBudgetTimer();
    if (this.backstopTimer !== null) {
      clearTimeout(this.backstopTimer);
      this.backstopTimer = null;
    }
    this.runningSince = null;
    this.pauseDepth = 0;
  }

  private armBudgetTimer(ms: number): void {
    this.clearBudgetTimer();
    this.budgetTimer = setTimeout(() => this.fire("budget"), ms);
  }

  private clearBudgetTimer(): void {
    if (this.budgetTimer !== null) {
      clearTimeout(this.budgetTimer);
      this.budgetTimer = null;
    }
  }

  private fire(reason: DeadlineExpiryReason): void {
    if (this.fired) return;
    this.fired = true;
    this.clearBudgetTimer();
    if (this.backstopTimer !== null) {
      clearTimeout(this.backstopTimer);
      this.backstopTimer = null;
    }
    try {
      this.onExpire?.(reason);
    } finally {
      this.controller.abort(new Error(`deadline.${reason}`));
    }
  }
}
